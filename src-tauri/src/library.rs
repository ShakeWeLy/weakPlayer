//! Multi-root video scanner (with excluded folders), sibling subtitle discovery,
//! `ffprobe` metadata extraction, `ffmpeg` thumbnail generation, and cache inspection.

use std::{
    collections::{hash_map::DefaultHasher, HashMap, HashSet},
    fs::File,
    hash::{Hash, Hasher},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::UNIX_EPOCH,
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde_json::Value;
use sha2::{Digest, Sha256};
use walkdir::WalkDir;

use crate::db::ScannedFile;

pub const VIDEO_EXTS: &[&str] = &[
    "mp4", "mkv", "ts", "m2ts", "mts", "avi", "mov", "flv", "webm", "wmv", "mpg", "mpeg", "vob",
    "m4v", "rmvb", "rm", "3gp", "ogv", "f4v", "asf", "divx", "mxf",
];

pub const SUBTITLE_EXTS: &[&str] = &["srt", "ass", "ssa", "vtt", "sub", "sup", "idx", "lrc"];

pub fn is_video(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| VIDEO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

pub fn is_subtitle(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| SUBTITLE_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Fast partial content fingerprint: SHA-256 of (file_size + first 64KB + last 64KB).
/// Survives file moves and renames across folders in <0.2ms even for multi-GB 4K videos.
pub fn compute_content_hash(path: &Path, file_size: i64) -> String {
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let mut hasher = Sha256::new();
    hasher.update(file_size.to_le_bytes());

    let mut buf = [0u8; 65536];
    if let Ok(n) = file.read(&mut buf) {
        hasher.update(&buf[..n]);
    }
    if file_size > 65536 {
        let tail_start = (file_size as u64).saturating_sub(65536);
        if file.seek(SeekFrom::Start(tail_start)).is_ok() {
            if let Ok(n) = file.read(&mut buf) {
                hasher.update(&buf[..n]);
            }
        }
    }
    let digest = hasher.finalize();
    // 16 bytes (32 hex chars) is compact and collision-free for personal media libraries
    digest[..16].iter().map(|b| format!("{b:02x}")).collect()
}

/// Generates an on-demand lightweight JPEG data URL frame for progress bar hover preview.
pub fn generate_scrub_preview(ffmpeg: &Path, video_path: &Path, timestamp: f64) -> Option<String> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(["-v", "error", "-ss", &format!("{:.2}", timestamp.max(0.0)), "-i"])
        .arg(video_path)
        .args([
            "-frames:v",
            "1",
            "-vf",
            "scale='min(240,iw)':-2",
            "-q:v",
            "6",
            "-f",
            "image2pipe",
            "-vcodec",
            "mjpeg",
            "-",
        ])
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() || out.stdout.is_empty() {
        return None;
    }
    Some(format!("data:image/jpeg;base64,{}", BASE64.encode(&out.stdout)))
}

/// Scans a single media root recursively, skipping hidden and excluded folders.
pub fn scan_root_dir(root: &Path, excluded_folders: &[String]) -> Result<Vec<ScannedFile>, String> {
    if !root.is_dir() {
        return Err(format!("目录不可访问：{}", root.display()));
    }

    let excluded_set: HashSet<String> = excluded_folders
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut video_entries: Vec<PathBuf> = Vec::new();
    let mut subtitles_by_dir: HashMap<PathBuf, Vec<String>> = HashMap::new();

    for entry in WalkDir::new(root)
        .follow_links(true)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            if name.starts_with('.') {
                return false;
            }
            if e.file_type().is_dir() && excluded_set.contains(&name.to_lowercase()) {
                return false;
            }
            true
        })
        .filter_map(Result::ok)
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let p = entry.path();
        if is_video(p) {
            video_entries.push(p.to_path_buf());
        } else if is_subtitle(p) {
            if let (Some(parent), Some(stem)) = (p.parent(), p.file_stem()) {
                subtitles_by_dir
                    .entry(parent.to_path_buf())
                    .or_default()
                    .push(stem.to_string_lossy().to_lowercase());
            }
        }
    }

    let mut scanned = Vec::with_capacity(video_entries.len());
    for path in video_entries {
        let meta = match std::fs::metadata(&path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        let file_size = meta.len() as i64;
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        let filename = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let title = path
            .file_stem()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| filename.clone());
        let ext = path
            .extension()
            .map(|e| e.to_string_lossy().to_uppercase())
            .unwrap_or_default();

        let rel_dir = path
            .parent()
            .and_then(|p| p.strip_prefix(root).ok())
            .map(|p| {
                p.components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_default();

        let stem_lower = title.to_lowercase();
        let subtitle_count = path
            .parent()
            .and_then(|dir| subtitles_by_dir.get(dir))
            .map(|stems| {
                stems
                    .iter()
                    .filter(|s| *s == &stem_lower || s.starts_with(&format!("{stem_lower}.")))
                    .count() as i64
            })
            .unwrap_or(0);

        let content_hash = compute_content_hash(&path, file_size);

        scanned.push(ScannedFile {
            path: path.to_string_lossy().into_owned(),
            rel_dir,
            filename,
            title,
            ext,
            file_size,
            modified_at,
            subtitle_count,
            content_hash,
        });
    }

    Ok(scanned)
}

pub fn compute_removed(existing: &HashSet<String>, scanned: &[ScannedFile]) -> Vec<String> {
    let present: HashSet<&str> = scanned.iter().map(|s| s.path.as_str()).collect();
    existing
        .iter()
        .filter(|p| !present.contains(p.as_str()))
        .cloned()
        .collect()
}

pub fn dir_cache_stats(dir: &Path) -> (usize, u64) {
    let mut count = 0usize;
    let mut bytes = 0u64;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            if let Ok(m) = entry.metadata() {
                if m.is_file() {
                    count += 1;
                    bytes += m.len();
                }
            }
        }
    }
    (count, bytes)
}

pub fn find_binary(name: &str, configured: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = configured.map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let exe = if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    };

    let mut dirs: Vec<PathBuf> = Vec::new();

    // Prioritize bundled binaries inside the app package for zero-dependency portability (#25)
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(dir) = exe_path.parent() {
            dirs.push(dir.join("../Resources/bin"));
            dirs.push(dir.join("../Resources"));
            dirs.push(dir.join("../Frameworks"));
            dirs.push(dir.join("bin"));
            dirs.push(dir.to_path_buf());
        }
    }

    if let Some(path_var) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path_var));
    }

    if let Some(conda) = std::env::var_os("CONDA_PREFIX") {
        let p = PathBuf::from(conda);
        dirs.push(p.join("bin"));
        dirs.push(p.join("Library/bin"));
    }

    if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        for conda in ["miniforge3", "miniconda3", "anaconda3"] {
            for env_name in ["weakplayer", "weakmusic", "base"] {
                let env = if env_name == "base" {
                    PathBuf::from(&home).join(conda)
                } else {
                    PathBuf::from(&home).join(conda).join("envs").join(env_name)
                };
                dirs.push(env.join("bin"));
                dirs.push(env.join("Library/bin"));
            }
        }
    }

    dirs.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
    dirs.into_iter().map(|d| d.join(&exe)).find(|p| p.is_file())
}

pub fn find_ffprobe_for(ffmpeg_configured: Option<&str>) -> Option<PathBuf> {
    if let Some(ff) = ffmpeg_configured.map(PathBuf::from) {
        let sibling = ff.with_file_name(if cfg!(windows) { "ffprobe.exe" } else { "ffprobe" });
        if sibling.is_file() {
            return Some(sibling);
        }
    }
    find_binary("ffprobe", None)
}

#[derive(Default, Debug)]
pub struct ProbeResult {
    pub duration: f64,
    pub width: i64,
    pub height: i64,
    pub video_codec: String,
    pub audio_codec: String,
    pub fps: f64,
}

pub fn probe_video(ffprobe: &Path, video_path: &Path) -> Option<ProbeResult> {
    let mut cmd = Command::new(ffprobe);
    cmd.args([
        "-v",
        "quiet",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
    ])
    .arg(video_path)
    .stdin(Stdio::null())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let val: Value = serde_json::from_slice(&output.stdout).ok()?;
    let mut res = ProbeResult::default();

    if let Some(dur) = val
        .get("format")
        .and_then(|f| f.get("duration"))
        .and_then(Value::as_str)
        .and_then(|s| s.parse::<f64>().ok())
    {
        res.duration = dur;
    }

    if let Some(streams) = val.get("streams").and_then(Value::as_array) {
        for s in streams {
            let kind = s.get("codec_type").and_then(Value::as_str).unwrap_or("");
            if kind == "video" && res.width == 0 {
                res.width = s.get("width").and_then(Value::as_i64).unwrap_or(0);
                res.height = s.get("height").and_then(Value::as_i64).unwrap_or(0);
                res.video_codec = s
                    .get("codec_name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_uppercase();
                if let Some(rate) = s.get("avg_frame_rate").and_then(Value::as_str) {
                    res.fps = parse_fraction(rate);
                }
                if res.duration <= 0.0 {
                    if let Some(d) = s
                        .get("duration")
                        .and_then(Value::as_str)
                        .and_then(|x| x.parse::<f64>().ok())
                    {
                        res.duration = d;
                    }
                }
            } else if kind == "audio" && res.audio_codec.is_empty() {
                res.audio_codec = s
                    .get("codec_name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_uppercase();
            }
        }
    }
    Some(res)
}

fn parse_fraction(raw: &str) -> f64 {
    if let Some((num, den)) = raw.split_once('/') {
        let n = num.parse::<f64>().unwrap_or(0.0);
        let d = den.parse::<f64>().unwrap_or(1.0);
        if d > 0.0 {
            return (n / d * 100.0).round() / 100.0;
        }
    }
    raw.parse::<f64>().unwrap_or(0.0)
}

pub fn generate_thumbnail(
    ffmpeg: &Path,
    video_path: &Path,
    thumb_dir: &Path,
    modified_at: i64,
    duration: f64,
) -> Option<PathBuf> {
    let _ = std::fs::create_dir_all(thumb_dir);
    let mut hasher = DefaultHasher::new();
    video_path.to_string_lossy().hash(&mut hasher);
    modified_at.hash(&mut hasher);
    let out = thumb_dir.join(format!("{:016x}.jpg", hasher.finish()));
    if out.is_file() {
        return Some(out);
    }

    let seek_secs = if duration > 8.0 {
        (duration * 0.15).clamp(1.0, 180.0)
    } else if duration > 1.0 {
        duration * 0.3
    } else {
        0.0
    };

    let run = |seek: f64| -> bool {
        let mut cmd = Command::new(ffmpeg);
        cmd.args(["-y", "-v", "error"]);
        if seek > 0.0 {
            cmd.args(["-ss", &format!("{:.2}", seek)]);
        }
        cmd.arg("-i")
            .arg(video_path)
            .args([
                "-frames:v",
                "1",
                "-vf",
                "scale='min(480,iw)':-2",
                "-q:v",
                "4",
            ])
            .arg(&out)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        cmd.status().is_ok_and(|s| s.success()) && out.is_file()
    };

    if run(seek_secs) || (seek_secs > 0.0 && run(0.0)) {
        Some(out)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_and_probes_sample_data() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../data");
        if !root.is_dir() {
            return;
        }
        let scanned = scan_root_dir(&root, &[]).expect("scan_root_dir failed");
        assert!(scanned.len() >= 2, "expected at least 2 videos in data/");
        assert!(scanned.iter().any(|f| f.rel_dir.is_empty()));
        assert!(scanned.iter().any(|f| f.rel_dir == "class1"));

        // Verify excluded folder filter works
        let excluded = scan_root_dir(&root, &["class1".into()]).expect("excluded scan failed");
        assert!(!excluded.iter().any(|f| f.rel_dir == "class1"));

        if let Some(ffprobe) = find_ffprobe_for(None) {
            let p = probe_video(&ffprobe, Path::new(&scanned[0].path)).expect("ffprobe failed");
            assert!(p.duration > 0.0, "expected positive duration");
            assert!(p.width > 0 && p.height > 0, "expected positive dimensions");
            if let Some(ffmpeg) = find_binary("ffmpeg", None) {
                let tmp = std::env::temp_dir().join("weakplayer-test-thumbs");
                let thumb = generate_thumbnail(
                    &ffmpeg,
                    Path::new(&scanned[0].path),
                    &tmp,
                    scanned[0].modified_at,
                    p.duration,
                );
                assert!(thumb.as_ref().is_some_and(|t| t.is_file()));
                let _ = std::fs::remove_dir_all(&tmp);
            }
        }
    }
}
