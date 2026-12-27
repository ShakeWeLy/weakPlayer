//! Bridge to the external Python `jav_scraper` (`weakJavaMetadata`) CLI engine.
//!
//! Executes `python -m jav_scraper` using `std::process::Command` (matching weakPlayer's
//! existing `ffmpeg`/`ffprobe` subprocess pattern), supporting:
//! - Automatic discovery of `weakJavaMetadata` and its `.venv/bin/python`
//! - Fast health check (`--check`)
//! - Single-video scrape with HD cover, vertical poster, and actor headshot downloads
//! - Streaming batch JSONL scrape (`--batch-stdin`) sharing a single async connection pool

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

use serde::{Deserialize, Serialize};

use crate::db::{now_ts, AppConfig, SeriesCatalogItem, VideoMetadata};

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScraperHealthInfo {
    pub ok: bool,
    pub version: String,
    pub sites: Vec<String>,
    pub python: String,
    #[serde(alias = "project_dir")]
    pub project_dir: String,
}

#[derive(Deserialize, Debug)]
struct RawMovieData {
    #[serde(default)]
    number: String,
    title: Option<String>,
    origin_title: Option<String>,
    cover: Option<String>,
    plot: Option<String>,
    #[serde(default)]
    actors: Vec<String>,
    #[serde(default)]
    actors_photo: HashMap<String, String>,
    director: Option<String>,
    studio: Option<String>,
    publisher: Option<String>,
    series: Option<String>,
    #[serde(default)]
    genres: Vec<String>,
    runtime: Option<i64>,
    release_date: Option<String>,
    score: Option<f64>,
    #[serde(default)]
    preview_pics: Vec<String>,
    preview_video: Option<String>,
    magnet: Option<String>,
    source: Option<String>,
    #[serde(default)]
    uncensored: bool,
    url: Option<String>,
    #[serde(default)]
    field_sources: HashMap<String, String>,
}

#[derive(Deserialize, Debug)]
struct RawEnvelope {
    #[serde(default)]
    id: Option<String>,
    ok: bool,
    data: Option<RawMovieData>,
    local_cover: Option<String>,
    local_poster: Option<String>,
    #[serde(default)]
    local_actors_photo: HashMap<String, String>,
    #[serde(default)]
    local_preview_pics: Vec<String>,
    error: Option<String>,
    error_type: Option<String>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeItemLog {
    pub video_path: String,
    pub label: String,
    /// "saved" | "missed" | "failed"
    pub status: String,
    pub number: Option<String>,
    pub detail: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScrapeProgress {
    pub running: bool,
    pub finished: bool,
    pub cancelled: bool,
    pub mode: String, // "missing" | "update"
    pub total: usize,
    pub done: usize,
    pub saved: usize,
    pub missed: usize,
    pub failed: usize,
    pub current_label: String,
    pub logs: Vec<ScrapeItemLog>,
}

pub struct BatchItemOutcome {
    pub video_path: String,
    pub metadata: Option<VideoMetadata>,
    pub error: Option<String>,
    pub error_type: Option<String>,
}

/// Auto-locate the `scraper` (or legacy sibling `weakJavaMetadata`) folder containing `jav_scraper/__init__.py`.
pub fn find_scraper_project_dir(configured: Option<&str>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(p) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        candidates.push(PathBuf::from(p));
    }
    if let Ok(env_dir) = std::env::var("WEAK_JAV_METADATA_DIR") {
        if !env_dir.trim().is_empty() {
            candidates.push(PathBuf::from(env_dir));
        }
    }
    // Embedded `scraper/` inside weakPlayer repo (preferred) and legacy sibling `weakJavaMetadata`
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("scraper"));
        candidates.push(cwd.join("weakJavaMetadata"));
        if let Some(parent) = cwd.parent() {
            candidates.push(parent.join("scraper"));
            candidates.push(parent.join("weakJavaMetadata"));
            if let Some(grand) = parent.parent() {
                candidates.push(grand.join("scraper"));
                candidates.push(grand.join("weakJavaMetadata"));
            }
        }
    }
    // Relative to executable path (handles `target/debug`, `.app/Contents/MacOS`, Windows install dir)
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..6 {
            if let Some(dir) = cur {
                candidates.push(dir.join("scraper"));
                candidates.push(dir.join("weakJavaMetadata"));
                cur = dir.parent();
            }
        }
    }
    // Known home workspace fallback
    if let Ok(home) = std::env::var("HOME") {
        candidates.push(PathBuf::from(&home).join("weakPython/weakJavaMetadata"));
    }

    let valid: Vec<PathBuf> = candidates
        .into_iter()
        .filter(|dir| dir.join("jav_scraper").join("__init__.py").is_file())
        .collect();

    // Prefer a candidate that already has a local `.venv` installed; otherwise return the first valid dir.
    if let Some(with_venv) = valid.iter().find(|dir| {
        [".venv/bin/python", ".venv/bin/python3", ".venv/Scripts/python.exe"]
            .iter()
            .any(|rel| dir.join(rel).is_file())
    }) {
        return Some(with_venv.clone());
    }
    valid.into_iter().next()
}

/// Auto-locate a Python interpreter capable of running `jav_scraper`.
pub fn find_scraper_python(configured: Option<&str>, project_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Some(pb);
        }
    }
    if let Some(proj) = project_dir {
        for rel in [".venv/bin/python", ".venv/bin/python3", ".venv/Scripts/python.exe"] {
            let p = proj.join(rel);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    crate::library::find_binary("python3", None)
        .or_else(|| crate::library::find_binary("python", None))
}

/// Locate a bundled standalone `jav-scraper` sidecar binary (e.g. inside
/// `weakPlayer.app/Contents/Resources/bin/jav-scraper`) so packaged `.dmg` builds
/// work with zero local Python installation required.
pub fn find_bundled_sidecar() -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        "jav-scraper.exe"
    } else {
        "jav-scraper"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // macOS bundle: Contents/MacOS/weakplayer -> Contents/Resources/bin/jav-scraper
            candidates.push(dir.join("../Resources/bin").join(exe_name));
            candidates.push(dir.join(exe_name));
            candidates.push(dir.join("bin").join(exe_name));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn build_base_command(config: &AppConfig) -> Result<Command, String> {
    // Prefer bundled zero-dependency sidecar binary unless user explicitly configured a custom Python or project dir
    let user_forced_python = config
        .scraper_python_path
        .as_deref()
        .map(str::trim)
        .is_some_and(|s| !s.is_empty())
        || config
            .scraper_project_dir
            .as_deref()
            .map(str::trim)
            .is_some_and(|s| !s.is_empty());

    if !user_forced_python {
        if let Some(sidecar) = find_bundled_sidecar() {
            let mut cmd = Command::new(&sidecar);
            cmd.env("PYTHONUTF8", "1");
            cmd.env("PYTHONIOENCODING", "utf-8");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000);
            }
            return Ok(cmd);
        }
    }

    let project_dir = find_scraper_project_dir(config.scraper_project_dir.as_deref()).ok_or_else(
        || {
            "未找到内置刮削器或 jav_scraper 项目目录，请在「设置 → 影院刮削」中指定目录"
                .to_string()
        },
    )?;
    let python = find_scraper_python(config.scraper_python_path.as_deref(), Some(&project_dir))
        .ok_or_else(|| {
            "未找到可用的 Python 解释器，请在「设置 → 影院刮削」中指定 .venv/bin/python"
                .to_string()
        })?;

    let mut cmd = Command::new(&python);
    cmd.current_dir(&project_dir);
    cmd.env("PYTHONPATH", &project_dir);
    cmd.env("PYTHONUTF8", "1");
    cmd.env("PYTHONIOENCODING", "utf-8");
    cmd.args(["-m", "jav_scraper"]);

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    Ok(cmd)
}

fn apply_common_args(
    cmd: &mut Command,
    config: &AppConfig,
    covers_dir: &Path,
    actors_dir: &Path,
    previews_dir: &Path,
    cache_dir: &Path,
    force_refresh: bool,
) {
    let _ = std::fs::create_dir_all(covers_dir);
    let _ = std::fs::create_dir_all(actors_dir);
    let _ = std::fs::create_dir_all(previews_dir);
    let _ = std::fs::create_dir_all(cache_dir);

    if let Some(ref proxy) = config.scraper_proxy {
        let trimmed = proxy.trim();
        if !trimmed.is_empty() {
            cmd.args(["--proxy", trimmed]);
        }
    }
    if !config.scraper_sites.is_empty() {
        let joined = config.scraper_sites.join(",");
        if !joined.trim().is_empty() {
            cmd.args(["--sites", &joined]);
        }
    }
    if let Some(ref cookie) = config.scraper_javdb_cookie {
        let trimmed = cookie.trim();
        if !trimmed.is_empty() {
            cmd.args(["--javdb-cookie", trimmed]);
        }
    }

    cmd.args(["--timeout", "15"]);
    cmd.args(["--cache-dir", &cache_dir.to_string_lossy()]);
    if force_refresh {
        cmd.arg("--no-cache");
    }
    cmd.args(["--download-cover", &covers_dir.to_string_lossy()]);
    cmd.args(["--download-poster", &covers_dir.to_string_lossy()]);
    cmd.args(["--download-actors", &actors_dir.to_string_lossy()]);
    cmd.args(["--download-previews", &previews_dir.to_string_lossy()]);
    cmd.args(["--max-previews", "12"]);
}

fn envelope_to_metadata(video_path: &str, env: RawEnvelope) -> Result<VideoMetadata, String> {
    if !env.ok {
        let etype = env.error_type.unwrap_or_else(|| "ScrapeError".into());
        let msg = env.error.unwrap_or_else(|| "刮削失败".into());
        return Err(format!("[{etype}] {msg}"));
    }
    let data = env.data.ok_or_else(|| "刮削返回空数据".to_string())?;

    // Merge actor photos: prefer local cached paths, keep remote URLs as fallback
    let mut merged_photos = data.actors_photo;
    for (actor, local_path) in env.local_actors_photo {
        if !local_path.is_empty() {
            merged_photos.insert(actor, local_path);
        }
    }

    let merged_previews = if !env.local_preview_pics.is_empty() {
        env.local_preview_pics
    } else {
        data.preview_pics
    };

    Ok(VideoMetadata {
        video_path: video_path.to_string(),
        number: data.number,
        title: data.title,
        origin_title: data.origin_title,
        cover_path: env.local_cover,
        poster_path: env.local_poster,
        cover_url: data.cover,
        plot: data.plot,
        actors: data.actors,
        actors_photo: merged_photos,
        director: data.director,
        studio: data.studio,
        publisher: data.publisher,
        series: data.series,
        genres: data.genres,
        runtime: data.runtime,
        release_date: data.release_date,
        score: data.score,
        preview_pics: merged_previews,
        preview_video: data.preview_video,
        magnet: data.magnet,
        source: data.source,
        uncensored: data.uncensored,
        url: data.url,
        field_sources: data.field_sources,
        scraped_at: now_ts(),
    })
}

/// Fast environment check (`python -m jav_scraper --check` or bundled sidecar `--check`).
pub fn check_scraper(config: &AppConfig) -> Result<ScraperHealthInfo, String> {
    let mut cmd = build_base_command(config)?;
    cmd.arg("--check");
    let out = cmd
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("无法启动 Python 刮削器：{e}"))?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("刮削器检测失败：{}", stderr.trim()));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str::<ScraperHealthInfo>(stdout.trim())
        .map_err(|e| format!("解析刮削器版本信息失败：{e}"))
}

/// Scrape a single video synchronously (call inside `spawn_blocking`).
#[allow(clippy::too_many_arguments)]
pub fn scrape_single(
    config: &AppConfig,
    video_path: &str,
    query_input: &str,
    covers_dir: &Path,
    actors_dir: &Path,
    previews_dir: &Path,
    cache_dir: &Path,
    force_refresh: bool,
) -> Result<VideoMetadata, String> {
    let mut cmd = build_base_command(config)?;
    apply_common_args(
        &mut cmd,
        config,
        covers_dir,
        actors_dir,
        previews_dir,
        cache_dir,
        force_refresh,
    );
    cmd.arg("--json-envelope");
    cmd.arg(query_input);

    let out = cmd
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("无法运行刮削进程：{e}"))?;

    let stdout = String::from_utf8_lossy(&out.stdout);
    let trimmed = stdout.trim();
    if let Ok(env) = serde_json::from_str::<RawEnvelope>(trimmed) {
        return envelope_to_metadata(video_path, env);
    }

    let stderr = String::from_utf8_lossy(&out.stderr);
    Err(format!(
        "刮削执行异常：{}",
        if !stderr.trim().is_empty() {
            stderr.trim().to_string()
        } else {
            trimmed.to_string()
        }
    ))
}

/// Scrape multiple videos via a single streaming `--batch-stdin` Python process,
/// with live cancellation support and consecutive-error circuit breaking.
#[allow(clippy::too_many_arguments)]
pub fn scrape_batch_streaming<F>(
    config: &AppConfig,
    jobs: &[(String, String)],
    covers_dir: &Path,
    actors_dir: &Path,
    previews_dir: &Path,
    cache_dir: &Path,
    force_refresh: bool,
    cancel_flag: &Arc<AtomicBool>,
    mut on_item: F,
) -> Result<bool, String>
where
    F: FnMut(BatchItemOutcome) -> bool,
{
    if jobs.is_empty() {
        return Ok(false);
    }

    let mut cmd = build_base_command(config)?;
    apply_common_args(
        &mut cmd,
        config,
        covers_dir,
        actors_dir,
        previews_dir,
        cache_dir,
        force_refresh,
    );
    cmd.arg("--batch-stdin");

    // Never pipe stderr unread (the OS buffer fills after ~20-40 videos and deadlocks); a file keeps it diagnosable.
    let stderr_log = cache_dir.join("batch-stderr.log");
    let stderr_target = std::fs::File::create(&stderr_log)
        .map(Stdio::from)
        .unwrap_or_else(|_| Stdio::null());

    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(stderr_target)
        .spawn()
        .map_err(|e| format!("无法启动批量刮削进程：{e}"))?;

    // Write jobs on a dedicated thread so large batches (hundreds/thousands of videos) never block stdout reading
    if let Some(mut stdin) = child.stdin.take() {
        let jobs_owned: Vec<(String, String)> = jobs.to_vec();
        std::thread::spawn(move || {
            for (video_path, query) in jobs_owned {
                let line = serde_json::json!({
                    "id": video_path,
                    "input": query,
                });
                if writeln!(stdin, "{line}").is_err() {
                    break;
                }
            }
        });
    }

    let mut cancelled = false;
    let mut received = 0usize;
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        let mut buf: Vec<u8> = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf) {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            if cancel_flag.load(Ordering::SeqCst) {
                cancelled = true;
                let _ = child.kill();
                break;
            }
            let line = String::from_utf8_lossy(&buf);
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(env) = serde_json::from_str::<RawEnvelope>(trimmed) {
                received += 1;
                let video_path = env.id.clone().unwrap_or_default();
                let err_type = env.error_type.clone();
                let keep_going = match envelope_to_metadata(&video_path, env) {
                    Ok(meta) => on_item(BatchItemOutcome {
                        video_path,
                        metadata: Some(meta),
                        error: None,
                        error_type: None,
                    }),
                    Err(err) => on_item(BatchItemOutcome {
                        video_path,
                        metadata: None,
                        error: Some(err),
                        error_type: err_type,
                    }),
                };
                if !keep_going || cancel_flag.load(Ordering::SeqCst) {
                    cancelled = true;
                    let _ = child.kill();
                    break;
                }
            }
        }
    }

    let status = child.wait();
    if !cancelled && !status.as_ref().is_ok_and(|s| s.success()) {
        let stderr_text = std::fs::read(&stderr_log)
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_default();
        let tail: Vec<&str> = stderr_text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .collect();
        let tail = tail[tail.len().saturating_sub(8)..].join("\n");
        crate::diagnostics::push(
            "error",
            "scraper",
            format!("批量刮削引擎异常退出（{status:?}），已收到 {received} 条结果：\n{tail}"),
        );
        if received == 0 {
            let reason = tail.lines().last().unwrap_or("未知错误");
            return Err(format!("刮削引擎异常退出：{reason}（详见「设置 → 诊断日志」）"));
        }
    }
    Ok(cancelled)
}

#[derive(Deserialize, Debug)]
struct RawSeriesEntry {
    number: String,
    title: Option<String>,
    cover_url: Option<String>,
    cover_path: Option<String>,
    release_date: Option<String>,
    url: Option<String>,
    source: Option<String>,
}

#[derive(Deserialize, Debug)]
struct RawSeriesEnvelope {
    ok: bool,
    #[serde(default)]
    items: Vec<RawSeriesEntry>,
    error: Option<String>,
}

/// Fetch all works belonging to a series by resolving its series page via seed local numbers.
pub fn fetch_series_catalog(
    config: &AppConfig,
    series_name: &str,
    seed_numbers: &[String],
    covers_dir: &Path,
) -> Result<Vec<SeriesCatalogItem>, String> {
    let _ = std::fs::create_dir_all(covers_dir);
    let mut cmd = build_base_command(config)?;
    if let Some(ref proxy) = config.scraper_proxy {
        let trimmed = proxy.trim();
        if !trimmed.is_empty() {
            cmd.args(["--proxy", trimmed]);
        }
    }
    if let Some(ref cookie) = config.scraper_javdb_cookie {
        let trimmed = cookie.trim();
        if !trimmed.is_empty() {
            cmd.args(["--javdb-cookie", trimmed]);
        }
    }
    cmd.args(["--timeout", "18"]);
    cmd.args(["--download-cover", &covers_dir.to_string_lossy()]);
    cmd.args(["--fetch-series", series_name]);
    let joined_seeds = seed_numbers
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .take(6)
        .collect::<Vec<_>>()
        .join(",");
    cmd.args(["--seed-numbers", &joined_seeds]);

    let out = cmd
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("无法启动系列抓取进程：{e}"))?;

    let stdout = String::from_utf8_lossy(&out.stdout);
    let trimmed = stdout.trim();
    let env: RawSeriesEnvelope = serde_json::from_str(trimmed).map_err(|_| {
        let stderr = String::from_utf8_lossy(&out.stderr);
        format!(
            "解析系列抓取结果失败：{}",
            if !stderr.trim().is_empty() {
                stderr.trim().to_string()
            } else {
                trimmed.to_string()
            }
        )
    })?;

    if !env.ok {
        return Err(env.error.unwrap_or_else(|| "未能获取该系列的作品列表".into()));
    }

    let ts = now_ts();
    Ok(env
        .items
        .into_iter()
        .map(|it| SeriesCatalogItem {
            series_name: series_name.to_string(),
            number: it.number.to_uppercase(),
            title: it.title,
            cover_path: it.cover_path,
            cover_url: it.cover_url,
            release_date: it.release_date,
            actors: Vec::new(),
            studio: None,
            plot: None,
            genres: Vec::new(),
            preview_pics: Vec::new(),
            preview_video: None,
            magnet: None,
            url: it.url,
            source: it.source,
            detail_loaded: false,
            fetched_at: ts,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_and_checks_weak_java_metadata_bridge() {
        let cfg = AppConfig::default();
        let proj = find_scraper_project_dir(cfg.scraper_project_dir.as_deref())
            .expect("should auto-discover sibling weakJavaMetadata directory");
        let py = find_scraper_python(cfg.scraper_python_path.as_deref(), Some(&proj))
            .expect("should auto-discover .venv python");
        assert!(proj.join("jav_scraper/__init__.py").is_file());
        assert!(py.is_file());

        let health = check_scraper(&cfg).expect("python -m jav_scraper --check should succeed");
        assert!(health.ok);
        assert!(health.sites.contains(&"javbus".to_string()));
        assert!(health.sites.contains(&"jav321".to_string()));
        assert!(health.sites.contains(&"fanza".to_string()));
    }

    #[test]
    fn batch_skips_many_unnumbered_files_without_deadlock() {
        let cfg = AppConfig::default();
        let tmp = std::env::temp_dir().join(format!("wp-batch-test-{}", now_ts()));
        let covers = tmp.join("covers");
        let actors = tmp.join("actors");
        let previews = tmp.join("previews");
        let cache = tmp.join("cache");
        let jobs: Vec<(String, String)> = (0..60)
            .map(|i| (format!("/tmp/no_number_{i}.mp4"), format!("随机无番号文件_{i}.mp4")))
            .collect();
        let cancel = Arc::new(AtomicBool::new(false));
        let mut seen = 0usize;
        let cancelled = scrape_batch_streaming(
            &cfg,
            &jobs,
            &covers,
            &actors,
            &previews,
            &cache,
            false,
            &cancel,
            |item| {
                seen += 1;
                assert!(item.metadata.is_none());
                assert_eq!(item.error_type.as_deref(), Some("InvalidNumberError"));
                true
            },
        )
        .expect("batch streaming should complete cleanly");
        assert!(!cancelled);
        assert_eq!(seen, 60);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
