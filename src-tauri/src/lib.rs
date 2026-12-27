mod db;
mod diagnostics;
mod files;
mod library;
mod media;
mod migration_zip;
mod mpv_ffi;
mod player;
mod scraper;
mod watcher;

use std::{
    collections::{HashMap, HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::UNIX_EPOCH,
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::{
    db::{
        AppConfig, Database, MediaRoot, Playlist, SeriesCatalogItem, VideoBookmark, VideoItem,
        VideoMetadata, VideoReview, VirtualFolder, WatchSession,
    },
    diagnostics::LogEntry,
    player::{MpvPlayer, NativeViewHandle, PlayerEvent, PlayerStatus},
    scraper::{ScrapeItemLog, ScrapeProgress, ScraperHealthInfo},
    watcher::LibraryWatcher,
};

struct WallSlot {
    view: NativeViewHandle,
    player: MpvPlayer,
}

struct AppState {
    db: Mutex<Database>,
    config: Mutex<AppConfig>,
    players: Mutex<HashMap<String, MpvPlayer>>,
    window_views: Mutex<HashMap<String, NativeViewHandle>>,
    window_wids: Mutex<HashMap<String, i64>>,
    wall_slots: Mutex<HashMap<String, WallSlot>>,
    pending_open: Mutex<Option<String>>,
    scrub_cache: Mutex<HashMap<String, String>>,
    watcher: Mutex<Option<LibraryWatcher>>,
    pop_counter: AtomicU64,
    probe_running: AtomicBool,
    scrape_running: AtomicBool,
    scrape_cancel: Arc<AtomicBool>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScreenshotItem {
    path: String,
    filename: String,
    file_size: u64,
    modified_at: i64,
    video_path: Option<String>,
    video_title: Option<String>,
    video_time: Option<f64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct WallStatusPayload {
    slot_id: String,
    status: PlayerStatus,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct EnvironmentInfo {
    version: String,
    libmpv_path: Option<String>,
    ffmpeg_path: Option<String>,
    ffprobe_path: Option<String>,
    app_data_dir: String,
    thumbs_dir: String,
    default_screenshot_dir: String,
    scraper_sidecar_path: Option<String>,
    scraper_project_dir: Option<String>,
    scraper_python_path: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DiagnosticLogsPayload {
    entries: Vec<LogEntry>,
    log_file: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CacheStats {
    file_count: usize,
    total_bytes: u64,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LibrarySnapshot {
    roots: Vec<MediaRoot>,
    videos: Vec<VideoItem>,
    playlists: Vec<Playlist>,
    virtual_folders: Vec<VirtualFolder>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScanProgress {
    scanning: bool,
    root_name: String,
    done_roots: usize,
    total_roots: usize,
    found_videos: usize,
    added: usize,
    removed: usize,
}

fn thumbs_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("thumbs")
}

fn covers_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("covers")
}

fn actors_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("actors")
}

fn previews_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("previews")
}

fn scraper_cache_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("scraper_cache")
}

fn app_data_root(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
}

fn default_screenshot_dir(app: &AppHandle) -> PathBuf {
    // Store screenshots inside app_data_dir so they travel cleanly in migration backups
    app_data_root(app).join("screenshots")
}

/// Copy any legacy screenshots from `~/Pictures/weakPlayer/` into portable `app_data_dir/screenshots/`
/// (non-destructive: leaves originals untouched while binding weakPlayer to the portable copy).
fn migrate_legacy_screenshots(app: &AppHandle, db: &mut Database, cfg: &AppConfig) {
    if cfg.screenshot_dir.is_some() {
        return;
    }
    let Some(legacy_dir) = app.path().picture_dir().ok().map(|d| d.join("weakPlayer")) else {
        return;
    };
    if !legacy_dir.is_dir() {
        return;
    }
    let portable_dir = default_screenshot_dir(app);
    let _ = std::fs::create_dir_all(&portable_dir);
    if let Ok(entries) = std::fs::read_dir(&legacy_dir) {
        for entry in entries.flatten() {
            let src = entry.path();
            if !src.is_file() {
                continue;
            }
            if let Some(name) = src.file_name() {
                let dst = portable_dir.join(name);
                if !dst.exists() {
                    let _ = std::fs::copy(&src, &dst);
                }
            }
        }
    }
    let _ = db.relocate_portable_paths(&app_data_root(app));
}

fn build_snapshot(db: &Database) -> Result<LibrarySnapshot, String> {
    Ok(LibrarySnapshot {
        roots: db.list_roots()?,
        videos: db.list_videos()?,
        playlists: db.list_playlists()?,
        virtual_folders: db.list_virtual_folders()?,
    })
}

fn refresh_sleep_lock(app: &AppHandle) {
    let state = app.state::<AppState>();
    let any_player_playing = state
        .players
        .lock()
        .map(|ps| ps.values().any(|p| { let st = p.status(); st.path.is_some() && !st.paused }))
        .unwrap_or(false);
    let any_wall_playing = state
        .wall_slots
        .lock()
        .map(|ws| ws.values().any(|s| { let st = s.player.status(); st.path.is_some() && !st.paused }))
        .unwrap_or(false);
    player::set_sleep_prevented(any_player_playing || any_wall_playing);
}

fn sync_media_watcher(app: &AppHandle) {
    let state = app.state::<AppState>();
    let roots: Vec<MediaRoot> = state
        .db
        .lock()
        .ok()
        .and_then(|db| db.list_roots().ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|r| !db::is_virtual_root_path(&r.path))
        .collect();
    if let Ok(mut guard) = state.watcher.lock() {
        if let Some(ref mut w) = *guard {
            w.sync_roots(&roots);
        }
    };
}

fn resolve_video_display_title(app: &AppHandle, path: &str) -> (String, String) {
    if let Ok(db) = app.state::<AppState>().db.lock() {
        if let Ok(Some(v)) = db.get_video(path) {
            let title = v.custom_title.unwrap_or(v.title);
            let sub = if v.rel_dir.is_empty() {
                v.ext
            } else {
                v.rel_dir
            };
            return (title, sub);
        }
    }
    let title = Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "weakPlayer".into());
    (title, "weakPlayer".into())
}

fn queue_external_open(app: &AppHandle, raw_path: String) {
    let p = Path::new(&raw_path);
    if !p.is_file() || !library::is_video(p) {
        return;
    }
    {
        let state = app.state::<AppState>();
        if let Ok(mut slot) = state.pending_open.lock() {
            *slot = Some(raw_path.clone());
        };
    }
    let _ = app.emit_to("main", "open-external-file", raw_path);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn ensure_player(app: &AppHandle, label: &str) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut players = state.players.lock().unwrap();
    if players.contains_key(label) {
        return Ok(());
    }
    let config = state.config.lock().unwrap().clone();
    let lib_path = mpv_ffi::find_libmpv(config.libmpv_path.as_deref()).ok_or("LIBMPV_NOT_FOUND")?;
    let view = state
        .window_views
        .lock()
        .unwrap()
        .get(label)
        .copied()
        .unwrap_or_default();
    let wid = state.window_wids.lock().unwrap().get(label).copied();
    let ss_dir = config
        .screenshot_dir
        .clone()
        .unwrap_or_else(|| default_screenshot_dir(app).to_string_lossy().into_owned());
    let _ = std::fs::create_dir_all(&ss_dir);

    let handle = app.clone();
    let target_label = label.to_string();
    let last_paused = std::sync::Arc::new(Mutex::new(None::<bool>));
    let last_meta_path = std::sync::Arc::new(Mutex::new(None::<String>));
    let engine = MpvPlayer::start(lib_path, &config, Some(ss_dir), view, wid, move |ev| match ev {
        PlayerEvent::Status(st) => {
            let mut prev_p = last_paused.lock().unwrap();
            let pause_changed = *prev_p != Some(st.paused);
            if pause_changed {
                *prev_p = Some(st.paused);
            }
            drop(prev_p);
            if pause_changed {
                refresh_sleep_lock(&handle);
            }
            if target_label == "main" {
                if let Some(ref vp) = st.path {
                    let mut prev_m = last_meta_path.lock().unwrap();
                    let meta_changed = prev_m.as_deref() != Some(vp.as_str()) && st.duration > 0.0;
                    if meta_changed {
                        *prev_m = Some(vp.clone());
                    }
                    drop(prev_m);
                    if meta_changed {
                        let (title, sub) = resolve_video_display_title(&handle, vp);
                        media::set_metadata(&handle, &title, &sub, st.duration);
                    }
                    if pause_changed || meta_changed {
                        media::set_playback(&handle, st.paused, st.time_pos);
                    }
                } else {
                    let mut prev_m = last_meta_path.lock().unwrap();
                    if prev_m.take().is_some() {
                        drop(prev_m);
                        media::set_stopped(&handle);
                    }
                }
            }
            let _ = handle.emit_to(&target_label, "player-status", st);
        }
        PlayerEvent::Ended => {
            refresh_sleep_lock(&handle);
            let _ = handle.emit_to(&target_label, "player-ended", ());
        }
        PlayerEvent::Error(msg) => {
            refresh_sleep_lock(&handle);
            let _ = handle.emit_to(&target_label, "player-error", msg);
        }
    })?;
    players.insert(label.to_string(), engine);
    Ok(())
}

fn with_player<T>(
    app: &AppHandle,
    label: &str,
    f: impl FnOnce(&MpvPlayer) -> Result<T, String>,
) -> Result<T, String> {
    ensure_player(app, label)?;
    let state = app.state::<AppState>();
    let players = state.players.lock().unwrap();
    let p = players.get(label).ok_or("播放器未就绪")?;
    f(p)
}

fn persist_window_progress(app: &AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let snapshot = {
        let players = state.players.lock().unwrap();
        players.get(label).map(|p| p.status())
    };
    if let Some(st) = snapshot {
        if let Some(path) = st.path {
            if let Ok(db) = state.db.lock() {
                if st.time_pos > 0.5 || st.duration > 0.0 {
                    let _ = db.update_playback_progress(&path, st.time_pos, st.duration);
                }
                let _ = db.update_track_prefs(
                    &path,
                    Some(&st.sid),
                    Some(&st.secondary_sid),
                    Some(&st.aid),
                    Some(st.sub_delay),
                );
            }
        }
    }
}

fn persist_all_progress(app: &AppHandle) {
    let labels: Vec<String> = app
        .state::<AppState>()
        .players
        .lock()
        .unwrap()
        .keys()
        .cloned()
        .collect();
    for l in labels {
        persist_window_progress(app, &l);
    }
}

fn release_wall_slot(slot: WallSlot) {
    let view = slot.view;
    drop(slot.player);
    #[cfg(target_os = "macos")]
    player::release_macos_view(view);
    #[cfg(not(target_os = "macos"))]
    let _ = view;
}

fn kick_probe_worker(app: AppHandle) {
    let state = app.state::<AppState>();
    if state.probe_running.swap(true, Ordering::SeqCst) {
        return;
    }

    tauri::async_runtime::spawn_blocking(move || {
        let workers = std::thread::available_parallelism()
            .map(|n| n.get().clamp(2, 4))
            .unwrap_or(3);

        loop {
            let (pending, ffmpeg_cfg) = {
                let state = app.state::<AppState>();
                let cfg = state.config.lock().unwrap().clone();
                let list = state
                    .db
                    .lock()
                    .ok()
                    .and_then(|db| db.list_videos().ok())
                    .unwrap_or_default();
                let targets: Vec<(String, i64, f64)> = list
                    .into_iter()
                    .filter(|v| !v.probed)
                    .map(|v| (v.path, v.modified_at, v.duration))
                    .collect();
                (targets, cfg.ffmpeg_path)
            };

            if pending.is_empty() {
                break;
            }

            let ffmpeg = Arc::new(library::find_binary("ffmpeg", ffmpeg_cfg.as_deref()));
            let ffprobe = Arc::new(library::find_ffprobe_for(ffmpeg_cfg.as_deref()));
            if ffmpeg.is_none() && ffprobe.is_none() {
                diagnostics::push("warn", "probe", "未找到 ffmpeg / ffprobe，已跳过元数据与封面生成");
                break;
            }
            let tdir = Arc::new(thumbs_dir(&app));
            let queue = Arc::new(Mutex::new(VecDeque::from(pending)));
            let thread_count = workers.min(queue.lock().unwrap().len().max(1));

            let mut handles = Vec::with_capacity(thread_count);
            for _ in 0..thread_count {
                let q = queue.clone();
                let app_h = app.clone();
                let ff = ffmpeg.clone();
                let fp = ffprobe.clone();
                let td = tdir.clone();
                handles.push(std::thread::spawn(move || {
                    while let Some((path_str, mtime, existing_dur)) = {
                        let mut guard = q.lock().unwrap();
                        guard.pop_front()
                    } {
                        let vpath = PathBuf::from(&path_str);
                        if !vpath.is_file() {
                            continue;
                        }
                        let probe_opt = fp
                            .as_deref()
                            .and_then(|bin| library::probe_video(bin, &vpath));
                        let broken = fp.is_some() && probe_opt.is_none();
                        if broken {
                            diagnostics::push("warn", "probe", format!("视频探测失败或文件损坏：{path_str}"));
                        }
                        let probe = probe_opt.unwrap_or_default();
                        let dur = if probe.duration > 0.0 { probe.duration } else { existing_dur };
                        let thumb = if broken {
                            None
                        } else {
                            ff.as_deref()
                                .and_then(|bin| library::generate_thumbnail(bin, &vpath, &td, mtime, dur))
                                .map(|p| p.to_string_lossy().into_owned())
                        };

                        let updated = {
                            let state = app_h.state::<AppState>();
                            let db = state.db.lock().unwrap();
                            let _ = db.update_media_probe(
                                &path_str,
                                dur,
                                probe.width,
                                probe.height,
                                &probe.video_codec,
                                &probe.audio_codec,
                                probe.fps,
                                thumb.as_deref(),
                                broken,
                            );
                            db.get_video(&path_str).ok().flatten()
                        };
                        if let Some(video) = updated {
                            let _ = app_h.emit("video-updated", video);
                        }
                    }
                }));
            }
            for h in handles {
                let _ = h.join();
            }
        }
        app.state::<AppState>().probe_running.store(false, Ordering::SeqCst);
    });
}

// ---------- Environment, Cache & Config ----------

#[tauri::command]
fn get_env_info(app: AppHandle, state: State<AppState>) -> EnvironmentInfo {
    let cfg = state.config.lock().unwrap().clone();
    let sidecar = scraper::find_bundled_sidecar();
    let proj = scraper::find_scraper_project_dir(cfg.scraper_project_dir.as_deref());
    let py = scraper::find_scraper_python(cfg.scraper_python_path.as_deref(), proj.as_deref());
    EnvironmentInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        libmpv_path: mpv_ffi::find_libmpv(cfg.libmpv_path.as_deref())
            .map(|p| p.to_string_lossy().into_owned()),
        ffmpeg_path: library::find_binary("ffmpeg", cfg.ffmpeg_path.as_deref())
            .map(|p| p.to_string_lossy().into_owned()),
        ffprobe_path: library::find_ffprobe_for(cfg.ffmpeg_path.as_deref())
            .map(|p| p.to_string_lossy().into_owned()),
        app_data_dir: app_data_root(&app).to_string_lossy().into_owned(),
        thumbs_dir: thumbs_dir(&app).to_string_lossy().into_owned(),
        default_screenshot_dir: default_screenshot_dir(&app).to_string_lossy().into_owned(),
        scraper_sidecar_path: sidecar.map(|p| p.to_string_lossy().into_owned()),
        scraper_project_dir: proj.map(|p| p.to_string_lossy().into_owned()),
        scraper_python_path: py.map(|p| p.to_string_lossy().into_owned()),
    }
}

#[tauri::command]
fn get_cache_stats(app: AppHandle) -> CacheStats {
    let (file_count, total_bytes) = library::dir_cache_stats(&thumbs_dir(&app));
    CacheStats {
        file_count,
        total_bytes,
    }
}

#[tauri::command]
fn clear_thumb_cache(app: AppHandle, state: State<AppState>, rebuild: bool) -> Result<CacheStats, String> {
    let dir = thumbs_dir(&app);
    if dir.is_dir() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    let _ = std::fs::create_dir_all(&dir);
    state.db.lock().unwrap().reset_all_thumbnails()?;
    if rebuild {
        kick_probe_worker(app.clone());
    }
    Ok(get_cache_stats(app))
}

#[tauri::command]
fn get_config(state: State<AppState>) -> AppConfig {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn save_config(state: State<AppState>, config: AppConfig) -> Result<AppConfig, String> {
    {
        let mut cfg_slot = state.config.lock().unwrap();
        *cfg_slot = config.clone();
    }
    state.db.lock().unwrap().save_config(&config)?;
    for p in state.players.lock().unwrap().values() {
        p.apply_config(&config);
    }
    Ok(config)
}

// ---------- Library Commands ----------

#[tauri::command]
fn get_library(state: State<AppState>) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    build_snapshot(&db)
}

async fn scan_single_root(
    app: &AppHandle,
    root_id: i64,
    root_path: &str,
    excluded: Vec<String>,
) -> Result<(usize, usize, usize), String> {
    let p = PathBuf::from(root_path);
    if !p.is_dir() {
        return Ok((0, 0, 0));
    }
    let scanned = tauri::async_runtime::spawn_blocking(move || library::scan_root_dir(&p, &excluded))
        .await
        .map_err(|e| e.to_string())??;
    let found = scanned.len();
    let state = app.state::<AppState>();
    let mut db = state.db.lock().unwrap();
    let existing: HashSet<String> = db.root_fingerprints(root_id)?.into_keys().collect();
    let removed = library::compute_removed(&existing, &scanned);
    let (added, removed_count) = db.sync_root_videos(root_id, &scanned, &removed)?;
    Ok((found, added, removed_count))
}

#[tauri::command]
async fn add_media_root(app: AppHandle, path: String, name: Option<String>) -> Result<LibrarySnapshot, String> {
    let (root, excluded) = {
        let state = app.state::<AppState>();
        let db = state.db.lock().unwrap();
        let r = db.add_root(&path, name.as_deref())?;
        let ex = state.config.lock().unwrap().excluded_folders.clone();
        (r, ex)
    };
    let _ = app.emit(
        "scan-progress",
        ScanProgress {
            scanning: true,
            root_name: root.name.clone(),
            done_roots: 0,
            total_roots: 1,
            found_videos: 0,
            added: 0,
            removed: 0,
        },
    );
    let (found, added, removed) = scan_single_root(&app, root.id, &root.path, excluded).await?;
    let _ = app.emit(
        "scan-progress",
        ScanProgress {
            scanning: false,
            root_name: root.name,
            done_roots: 1,
            total_roots: 1,
            found_videos: found,
            added,
            removed,
        },
    );
    kick_probe_worker(app.clone());
    sync_media_watcher(&app);
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    build_snapshot(&db)
}

#[tauri::command]
fn remove_media_root(app: AppHandle, state: State<AppState>, root_id: i64) -> Result<LibrarySnapshot, String> {
    let snap = {
        let db = state.db.lock().unwrap();
        db.remove_root(root_id)?;
        build_snapshot(&db)?
    };
    sync_media_watcher(&app);
    Ok(snap)
}

#[tauri::command]
fn set_media_root_enabled(
    app: AppHandle,
    state: State<AppState>,
    root_id: i64,
    enabled: bool,
) -> Result<LibrarySnapshot, String> {
    let snap = {
        let db = state.db.lock().unwrap();
        db.set_root_enabled(root_id, enabled)?;
        build_snapshot(&db)?
    };
    sync_media_watcher(&app);
    Ok(snap)
}

#[tauri::command]
fn create_virtual_root(
    state: State<AppState>,
    name: String,
) -> Result<(LibrarySnapshot, MediaRoot), String> {
    let db = state.db.lock().unwrap();
    let created = db.create_virtual_root(&name)?;
    let snap = build_snapshot(&db)?;
    Ok((snap, created))
}

#[tauri::command]
fn rename_media_root(
    state: State<AppState>,
    root_id: i64,
    name: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.rename_root(root_id, &name)?;
    build_snapshot(&db)
}

#[tauri::command]
fn set_media_root_group(
    state: State<AppState>,
    root_id: i64,
    group_label: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.set_root_group_label(root_id, &group_label)?;
    build_snapshot(&db)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RelocateRootResult {
    snapshot: LibrarySnapshot,
    migrated_videos: usize,
}

#[tauri::command]
fn relocate_media_root(
    app: AppHandle,
    state: State<AppState>,
    root_id: i64,
    new_path: String,
) -> Result<RelocateRootResult, String> {
    let (snapshot, migrated_videos) = {
        let mut db = state.db.lock().unwrap();
        let migrated = db.relocate_root(root_id, &new_path)?;
        let snap = build_snapshot(&db)?;
        (snap, migrated)
    };
    sync_media_watcher(&app);
    let _ = app.emit("diary-updated", ());
    let _ = app.emit("library-changed", snapshot.clone());
    Ok(RelocateRootResult {
        snapshot,
        migrated_videos,
    })
}

#[tauri::command]
async fn scan_library(app: AppHandle, root_id: Option<i64>) -> Result<LibrarySnapshot, String> {
    let (targets, excluded) = {
        let state = app.state::<AppState>();
        let db = state.db.lock().unwrap();
        let roots: Vec<MediaRoot> = db
            .list_roots()?
            .into_iter()
            .filter(|r| {
                r.enabled
                    && !db::is_virtual_root_path(&r.path)
                    && root_id.is_none_or(|id| r.id == id)
            })
            .collect();
        let ex = state.config.lock().unwrap().excluded_folders.clone();
        (roots, ex)
    };

    let total_roots = targets.len();
    let mut total_found = 0usize;
    let mut total_added = 0usize;
    let mut total_removed = 0usize;

    for (idx, root) in targets.into_iter().enumerate() {
        let _ = app.emit(
            "scan-progress",
            ScanProgress {
                scanning: true,
                root_name: root.name.clone(),
                done_roots: idx,
                total_roots,
                found_videos: total_found,
                added: total_added,
                removed: total_removed,
            },
        );
        if let Ok((f, a, r)) = scan_single_root(&app, root.id, &root.path, excluded.clone()).await {
            total_found += f;
            total_added += a;
            total_removed += r;
        }
    }

    let _ = app.emit(
        "scan-progress",
        ScanProgress {
            scanning: false,
            root_name: String::new(),
            done_roots: total_roots,
            total_roots,
            found_videos: total_found,
            added: total_added,
            removed: total_removed,
        },
    );

    kick_probe_worker(app.clone());
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    build_snapshot(&db)
}

// ---------- Video Details, History & Batch ----------

#[tauri::command]
fn toggle_favorite(state: State<AppState>, path: String, favorite: bool) -> Result<(), String> {
    state.db.lock().unwrap().set_favorite(&path, favorite)
}

#[tauri::command]
fn toggle_watch_later(state: State<AppState>, path: String, watch_later: bool) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.set_watch_later(&path, watch_later)?;
    build_snapshot(&db)
}

#[tauri::command]
fn clear_watch_later_completed(state: State<AppState>) -> Result<(LibrarySnapshot, usize), String> {
    let db = state.db.lock().unwrap();
    let removed = db.clear_watch_later_completed()?;
    let snap = build_snapshot(&db)?;
    Ok((snap, removed))
}

#[tauri::command]
fn create_virtual_folder(
    state: State<AppState>,
    root_id: i64,
    rel_dir: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.create_virtual_folder(root_id, &rel_dir)?;
    build_snapshot(&db)
}

#[tauri::command]
fn delete_virtual_folder(
    state: State<AppState>,
    root_id: i64,
    rel_dir: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.delete_virtual_folder(root_id, &rel_dir)?;
    build_snapshot(&db)
}

#[tauri::command]
fn move_videos_virtual(
    state: State<AppState>,
    paths: Vec<String>,
    target_root_id: i64,
    target_rel_dir: String,
) -> Result<(LibrarySnapshot, usize), String> {
    let db = state.db.lock().unwrap();
    let moved = db.move_videos_virtual(&paths, target_root_id, &target_rel_dir)?;
    let snap = build_snapshot(&db)?;
    Ok((snap, moved))
}

#[tauri::command]
fn move_folder_virtual(
    state: State<AppState>,
    src_root_id: i64,
    src_rel_dir: String,
    dst_root_id: i64,
    dst_rel_dir: String,
) -> Result<(LibrarySnapshot, usize), String> {
    let mut db = state.db.lock().unwrap();
    let moved = db.move_folder_virtual(src_root_id, &src_rel_dir, dst_root_id, &dst_rel_dir)?;
    let snap = build_snapshot(&db)?;
    Ok((snap, moved))
}

#[tauri::command]
fn reset_videos_virtual(
    state: State<AppState>,
    paths: Vec<String>,
) -> Result<(LibrarySnapshot, usize), String> {
    let db = state.db.lock().unwrap();
    let count = db.reset_videos_virtual(&paths)?;
    let snap = build_snapshot(&db)?;
    Ok((snap, count))
}

#[tauri::command]
fn set_video_completed(state: State<AppState>, path: String, completed: bool) -> Result<(), String> {
    state.db.lock().unwrap().set_completed(&path, completed)
}

#[tauri::command]
fn set_custom_title(state: State<AppState>, path: String, custom_title: Option<String>) -> Result<(), String> {
    state.db.lock().unwrap().set_custom_title(&path, custom_title.as_deref())
}

#[tauri::command]
fn set_manual_progress(state: State<AppState>, path: String, position: f64) -> Result<(), String> {
    state.db.lock().unwrap().set_manual_progress(&path, position)
}

#[tauri::command]
fn save_progress(state: State<AppState>, path: String, position: f64, duration: f64) -> Result<(), String> {
    state
        .db
        .lock()
        .unwrap()
        .update_playback_progress(&path, position, duration)
}

#[tauri::command]
fn clear_history(state: State<AppState>) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.clear_history()?;
    build_snapshot(&db)
}

#[tauri::command]
fn remove_video_index(state: State<AppState>, path: String) -> Result<(), String> {
    state.db.lock().unwrap().delete_video(&path)
}

#[tauri::command]
fn batch_update_videos(
    state: State<AppState>,
    paths: Vec<String>,
    action: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    for path in &paths {
        match action.as_str() {
            "favorite" => db.set_favorite(path, true)?,
            "unfavorite" => db.set_favorite(path, false)?,
            "watch_later" => db.set_watch_later(path, true)?,
            "unwatch_later" => db.set_watch_later(path, false)?,
            "completed" => db.set_completed(path, true)?,
            "uncompleted" => db.set_completed(path, false)?,
            "remove_index" => db.delete_video(path)?,
            "trash" => {
                files::move_to_trash(Path::new(path))?;
                db.delete_video(path)?;
            }
            "delete_permanent" => {
                files::delete_permanently(Path::new(path))?;
                db.delete_video(path)?;
            }
            _ => return Err("未知批量操作".into()),
        }
    }
    build_snapshot(&db)
}

#[tauri::command]
fn regenerate_thumbnail(app: AppHandle, state: State<AppState>, path: String) -> Result<(), String> {
    state.db.lock().unwrap().reset_probe(&path)?;
    kick_probe_worker(app);
    Ok(())
}

#[tauri::command]
fn reveal_file(path: String) -> Result<(), String> {
    files::reveal(Path::new(&path))
}

#[tauri::command]
fn trash_video(app: AppHandle, path: String) -> Result<LibrarySnapshot, String> {
    {
        let state = app.state::<AppState>();
        let players = state.players.lock().unwrap();
        for p in players.values() {
            if p.status().path.as_deref() == Some(path.as_str()) {
                let _ = p.stop();
            }
        }
    }
    if let Err(err) = files::move_to_trash(Path::new(&path)) {
        diagnostics::push("warn", "files", format!("删除文件失败 {path}: {err}"));
        return Err(err);
    }
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    db.delete_video(&path)?;
    build_snapshot(&db)
}

#[tauri::command]
fn delete_video_permanently(app: AppHandle, path: String) -> Result<LibrarySnapshot, String> {
    {
        let state = app.state::<AppState>();
        let players = state.players.lock().unwrap();
        for p in players.values() {
            if p.status().path.as_deref() == Some(path.as_str()) {
                let _ = p.stop();
            }
        }
    }
    if let Err(err) = files::delete_permanently(Path::new(&path)) {
        diagnostics::push("warn", "files", format!("永久删除文件失败 {path}: {err}"));
        return Err(err);
    }
    let state = app.state::<AppState>();
    let db = state.db.lock().unwrap();
    db.delete_video(&path)?;
    build_snapshot(&db)
}

// ---------- Playlists ----------

#[tauri::command]
fn create_playlist(state: State<AppState>, name: String) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.create_playlist(&name)?;
    build_snapshot(&db)
}

#[tauri::command]
fn rename_playlist(state: State<AppState>, id: i64, name: String) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.rename_playlist(id, &name)?;
    build_snapshot(&db)
}

#[tauri::command]
fn delete_playlist(state: State<AppState>, id: i64) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.delete_playlist(id)?;
    build_snapshot(&db)
}

#[tauri::command]
fn add_to_playlist(
    state: State<AppState>,
    playlist_id: i64,
    paths: Vec<String>,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.add_to_playlist(playlist_id, &paths)?;
    build_snapshot(&db)
}

#[tauri::command]
fn remove_from_playlist(
    state: State<AppState>,
    playlist_id: i64,
    video_path: String,
) -> Result<LibrarySnapshot, String> {
    let db = state.db.lock().unwrap();
    db.remove_from_playlist(playlist_id, &video_path)?;
    build_snapshot(&db)
}

#[tauri::command]
fn reorder_playlist(
    state: State<AppState>,
    playlist_id: i64,
    ordered_paths: Vec<String>,
) -> Result<LibrarySnapshot, String> {
    let mut db = state.db.lock().unwrap();
    db.reorder_playlist(playlist_id, &ordered_paths)?;
    build_snapshot(&db)
}

// ---------- Watch Diary & Reviews ----------

#[tauri::command]
fn list_watch_sessions(state: State<AppState>) -> Result<Vec<WatchSession>, String> {
    state.db.lock().unwrap().list_watch_sessions()
}

#[tauri::command]
fn start_watch_session(
    state: State<AppState>,
    video_path: String,
    video_title: String,
    category: String,
    watch_date: String,
    start_pos: f64,
    video_duration: f64,
) -> Result<WatchSession, String> {
    state.db.lock().unwrap().start_watch_session(
        &video_path,
        &video_title,
        &category,
        &watch_date,
        start_pos,
        video_duration,
    )
}

#[tauri::command]
fn update_watch_session(
    state: State<AppState>,
    session_id: i64,
    watched_seconds: f64,
    end_pos: f64,
    video_duration: f64,
    completed: bool,
) -> Result<(), String> {
    state.db.lock().unwrap().update_watch_session(
        session_id,
        watched_seconds,
        end_pos,
        video_duration,
        completed,
    )
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn add_manual_watch_session(
    state: State<AppState>,
    video_path: String,
    video_title: String,
    category: String,
    watch_date: String,
    started_at: i64,
    ended_at: i64,
    watched_seconds: f64,
    video_duration: f64,
    completed: bool,
    is_rewatch: bool,
    session_rating: Option<f64>,
    note: String,
) -> Result<WatchSession, String> {
    state.db.lock().unwrap().add_manual_watch_session(
        &video_path,
        &video_title,
        &category,
        &watch_date,
        started_at,
        ended_at,
        watched_seconds,
        video_duration,
        completed,
        is_rewatch,
        session_rating,
        &note,
    )
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn edit_watch_session(
    state: State<AppState>,
    id: i64,
    watch_date: String,
    watched_seconds: f64,
    completed: bool,
    is_rewatch: bool,
    session_rating: Option<f64>,
    note: String,
) -> Result<(), String> {
    state.db.lock().unwrap().edit_watch_session(
        id,
        &watch_date,
        watched_seconds,
        completed,
        is_rewatch,
        session_rating,
        &note,
    )
}

#[tauri::command]
fn delete_watch_session(state: State<AppState>, id: i64) -> Result<(), String> {
    state.db.lock().unwrap().delete_watch_session(id)
}

#[tauri::command]
fn list_reviews(state: State<AppState>) -> Result<Vec<VideoReview>, String> {
    state.db.lock().unwrap().list_reviews()
}

#[tauri::command]
fn save_review(state: State<AppState>, review: VideoReview) -> Result<VideoReview, String> {
    state.db.lock().unwrap().upsert_review(&review)
}

#[tauri::command]
fn delete_review(state: State<AppState>, video_path: String) -> Result<(), String> {
    state.db.lock().unwrap().delete_review(&video_path)
}

// ---------- Cinema Metadata Scraping Commands ----------

fn persist_scraped_metadata(
    app: &AppHandle,
    cfg: &AppConfig,
    meta: &VideoMetadata,
    overwrite: bool,
) -> Result<VideoMetadata, String> {
    let state = app.state::<AppState>();
    let (saved, updated_video) = {
        let db = state.db.lock().unwrap();
        let saved = db.upsert_metadata_with_mode(meta, overwrite)?;
        let mut video_changed = false;
        if cfg.scraper_apply_cover {
            if let Some(ref cover) = saved.cover_path {
                if Path::new(cover).is_file() {
                    let _ = db.set_video_thumb(&saved.video_path, Some(cover));
                    video_changed = true;
                }
            }
        }
        if cfg.scraper_apply_title {
            if let Some(ref scraped_title) = saved.title {
                if !scraped_title.trim().is_empty() {
                    let existing_custom = db
                        .get_video(&saved.video_path)
                        .ok()
                        .flatten()
                        .and_then(|v| v.custom_title);
                    if existing_custom.is_none() {
                        let display = if !saved.number.is_empty()
                            && !scraped_title
                                .to_uppercase()
                                .starts_with(&saved.number.to_uppercase())
                        {
                            format!("{} {}", saved.number, scraped_title)
                        } else {
                            scraped_title.clone()
                        };
                        let _ = db.set_custom_title(&saved.video_path, Some(&display));
                        video_changed = true;
                    }
                }
            }
        }
        let updated_v = if video_changed {
            db.get_video(&saved.video_path).ok().flatten()
        } else {
            None
        };
        (saved, updated_v)
    };

    let _ = app.emit("metadata-updated", saved.clone());
    if let Some(v) = updated_video {
        let _ = app.emit("video-updated", v);
    }
    Ok(saved)
}

#[tauri::command]
async fn check_scraper_env(state: State<'_, AppState>) -> Result<ScraperHealthInfo, String> {
    let cfg = state.config.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || scraper::check_scraper(&cfg))
        .await
        .map_err(|e| format!("检测任务异常：{e}"))?
}

#[tauri::command]
fn list_video_metadata(state: State<AppState>) -> Result<Vec<VideoMetadata>, String> {
    state.db.lock().unwrap().list_metadata()
}

#[tauri::command]
fn get_video_metadata(
    state: State<AppState>,
    video_path: String,
) -> Result<Option<VideoMetadata>, String> {
    state.db.lock().unwrap().get_metadata(&video_path)
}

#[tauri::command]
async fn scrape_video_metadata(
    app: AppHandle,
    state: State<'_, AppState>,
    video_path: String,
    manual_number: Option<String>,
    force_refresh: Option<bool>,
) -> Result<VideoMetadata, String> {
    let cfg = state.config.lock().unwrap().clone();
    let query = manual_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            Path::new(&video_path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| video_path.clone())
        });

    let cdir = covers_dir(&app);
    let adir = actors_dir(&app);
    let pdir = previews_dir(&app);
    let cache_dir = scraper_cache_dir(&app);
    let vp = video_path.clone();
    let force = force_refresh.unwrap_or(false);
    let cfg_for_job = cfg.clone();

    let meta = tauri::async_runtime::spawn_blocking(move || {
        scraper::scrape_single(&cfg_for_job, &vp, &query, &cdir, &adir, &pdir, &cache_dir, force)
    })
    .await
    .map_err(|e| format!("刮削任务异常：{e}"))??;

    diagnostics::push(
        "info",
        "scraper",
        format!(
            "已刮削 {} ({}) 来源：{}",
            meta.number,
            Path::new(&video_path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            meta.source.as_deref().unwrap_or("-")
        ),
    );
    persist_scraped_metadata(&app, &cfg, &meta, false)
}

#[tauri::command]
async fn scrape_videos_batch(
    app: AppHandle,
    state: State<'_, AppState>,
    video_paths: Vec<String>,
    mode: Option<String>,
    force_refresh: Option<bool>,
) -> Result<ScrapeProgress, String> {
    if state.scrape_running.swap(true, Ordering::SeqCst) {
        return Err("批量元数据任务正在进行中，请先停止当前任务".into());
    }
    state.scrape_cancel.store(false, Ordering::SeqCst);

    let cfg = state.config.lock().unwrap().clone();
    // 4 supported modes:
    // - "missing":       only videos with no metadata row (uses cache)
    // - "incomplete":    missing OR existing row lacking cover/plot/actors (bypasses cache, additive merge)
    // - "merge_refresh": all selected videos (bypasses cache, additive merge — never drops existing fields)
    // - "overwrite":     all selected videos (bypasses cache, full overwrite)
    let resolved_mode = match mode.as_deref() {
        Some("missing") => "missing",
        Some("incomplete") => "incomplete",
        Some("merge_refresh") | Some("update") => "merge_refresh",
        Some("overwrite") => "overwrite",
        _ => {
            if force_refresh.unwrap_or(false) {
                "merge_refresh"
            } else {
                "missing"
            }
        }
    }
    .to_string();

    let bypass_cache = resolved_mode != "missing";
    let overwrite_db = resolved_mode == "overwrite";

    const PREVIEW_DURATION_SECS: f64 = 600.0;

    let jobs: Vec<(String, String)> = {
        let db = state.db.lock().unwrap();
        let existing_map: HashMap<String, VideoMetadata> = db
            .list_metadata()
            .unwrap_or_default()
            .into_iter()
            .map(|m| (m.video_path.clone(), m))
            .collect();
        let duration_map: HashMap<String, f64> = db
            .list_videos()
            .unwrap_or_default()
            .into_iter()
            .map(|v| (v.path, v.duration))
            .collect();
        video_paths
            .into_iter()
            // Skip short preview clips (< 10 minutes once probed) from batch metadata scraping
            .filter(|p| {
                let dur = duration_map.get(p).copied().unwrap_or(0.0);
                !(dur > 0.0 && dur < PREVIEW_DURATION_SECS)
            })
            .filter(|p| match resolved_mode.as_str() {
                "missing" => !existing_map.contains_key(p),
                "incomplete" => existing_map
                    .get(p)
                    .map(db::is_metadata_incomplete)
                    .unwrap_or(true),
                _ => true,
            })
            .map(|p| {
                // Reuse previously saved number (e.g. manually bound numbers) when supplementing or refreshing
                let q = if resolved_mode != "missing" {
                    existing_map
                        .get(&p)
                        .map(|m| m.number.as_str())
                        .filter(|num| !num.trim().is_empty())
                        .map(str::to_string)
                } else {
                    None
                }
                .unwrap_or_else(|| {
                    Path::new(&p)
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_else(|| p.clone())
                });
                (p, q)
            })
            .collect()
    };

    let total = jobs.len();
    if total == 0 {
        state.scrape_running.store(false, Ordering::SeqCst);
        let msg = match resolved_mode.as_str() {
            "missing" => "当前列表所有视频均已具备元数据",
            "incomplete" => "当前列表所有视频元数据均已完整（封面/剧情/演员齐全）",
            _ => "当前列表没有可刷新的视频",
        };
        let empty = ScrapeProgress {
            running: false,
            finished: true,
            cancelled: false,
            mode: resolved_mode,
            total: 0,
            done: 0,
            saved: 0,
            missed: 0,
            failed: 0,
            current_label: msg.into(),
            logs: Vec::new(),
        };
        let _ = app.emit("scrape-progress", empty.clone());
        return Ok(empty);
    }

    let _ = app.emit(
        "scrape-progress",
        ScrapeProgress {
            running: true,
            finished: false,
            cancelled: false,
            mode: resolved_mode.clone(),
            total,
            done: 0,
            saved: 0,
            missed: 0,
            failed: 0,
            current_label: format!("正在启动刮削引擎（共 {total} 部）…"),
            logs: Vec::new(),
        },
    );

    let app_h = app.clone();
    let cdir = covers_dir(&app);
    let adir = actors_dir(&app);
    let pdir = previews_dir(&app);
    let cache_dir = scraper_cache_dir(&app);
    let cancel_flag = state.scrape_cancel.clone();
    let mode_for_job = resolved_mode.clone();

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<ScrapeProgress, String> {
        let mut done = 0usize;
        let mut saved = 0usize;
        let mut missed = 0usize;
        let mut failed = 0usize;
        let mut errors_in_a_row = 0usize;
        let mut circuit_broken = false;
        let mut logs: Vec<ScrapeItemLog> = Vec::with_capacity(total.min(200));

        let was_cancelled = scraper::scrape_batch_streaming(
            &cfg,
            &jobs,
            &cdir,
            &adir,
            &pdir,
            &cache_dir,
            bypass_cache,
            &cancel_flag,
            |item| {
                done += 1;
                let short_name = Path::new(&item.video_path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| item.video_path.clone());

                match item.metadata {
                    Some(meta) => {
                        errors_in_a_row = 0;
                        let number = meta.number.clone();
                        let src = meta.source.clone().unwrap_or_default();
                        if persist_scraped_metadata(&app_h, &cfg, &meta, overwrite_db).is_ok() {
                            saved += 1;
                            if logs.len() < 200 {
                                logs.push(ScrapeItemLog {
                                    video_path: item.video_path.clone(),
                                    label: short_name.clone(),
                                    status: "saved".into(),
                                    number: Some(number),
                                    detail: if src.is_empty() {
                                        "已保存".into()
                                    } else {
                                        format!("来源：{src}")
                                    },
                                });
                            }
                        } else {
                            failed += 1;
                            if logs.len() < 200 {
                                logs.push(ScrapeItemLog {
                                    video_path: item.video_path.clone(),
                                    label: short_name.clone(),
                                    status: "failed".into(),
                                    number: Some(number),
                                    detail: "写入本地数据库失败".into(),
                                });
                            }
                        }
                    }
                    None => {
                        let etype = item.error_type.as_deref().unwrap_or("");
                        let is_miss = etype == "InvalidNumberError"
                            || etype == "MovieNotFound"
                            || etype == "ParseError";
                        let detail = item.error.unwrap_or_else(|| "未匹配".into());
                        if is_miss {
                            missed += 1;
                            errors_in_a_row = 0;
                        } else {
                            failed += 1;
                            if etype == "NetworkError" || etype == "TimeoutError" {
                                errors_in_a_row += 1;
                            }
                        }
                        diagnostics::push(
                            "warn",
                            "scraper",
                            format!("批量刮削跳过 {short_name}: {detail}"),
                        );
                        if logs.len() < 200 {
                            logs.push(ScrapeItemLog {
                                video_path: item.video_path.clone(),
                                label: short_name.clone(),
                                status: if is_miss { "missed" } else { "failed" }.into(),
                                number: None,
                                detail,
                            });
                        }
                    }
                }

                if errors_in_a_row >= 15 {
                    circuit_broken = true;
                }

                let _ = app_h.emit(
                    "scrape-progress",
                    ScrapeProgress {
                        running: !circuit_broken && done < total,
                        finished: false,
                        cancelled: false,
                        mode: mode_for_job.clone(),
                        total,
                        done,
                        saved,
                        missed,
                        failed,
                        current_label: short_name,
                        logs: logs.clone(),
                    },
                );

                !circuit_broken
            },
        )?;

        let cancelled = was_cancelled || cancel_flag.load(Ordering::SeqCst);
        let mode_label = match mode_for_job.as_str() {
            "missing" => "下载缺失元数据",
            "incomplete" => "补全残缺内容",
            "merge_refresh" => "增量刷新全部",
            "overwrite" => "完全重抓覆盖",
            _ => "批量处理",
        };
        let summary_label = if circuit_broken {
            format!(
                "连续多次网络/超时失败已自动停止：处理 {done}/{total}，保存 {saved}，未命中 {missed}，失败 {failed}"
            )
        } else if cancelled {
            format!("已手动停止：处理 {done}/{total}，保存 {saved}，未命中 {missed}，失败 {failed}")
        } else {
            format!("{mode_label}结束：处理 {done}/{total}，保存 {saved}，未命中 {missed}，失败 {failed}")
        };

        let done_payload = ScrapeProgress {
            running: false,
            finished: true,
            cancelled,
            mode: mode_for_job,
            total,
            done,
            saved,
            missed,
            failed,
            current_label: summary_label,
            logs,
        };
        let _ = app_h.emit("scrape-progress", done_payload.clone());
        Ok(done_payload)
    })
    .await
    .map_err(|e| format!("批量刮削任务异常：{e}"));

    state.scrape_running.store(false, Ordering::SeqCst);
    state.scrape_cancel.store(false, Ordering::SeqCst);

    match result {
        Ok(inner) => inner,
        Err(e) => Err(e),
    }
}

#[tauri::command]
fn cancel_scrape_batch(state: State<AppState>) {
    state.scrape_cancel.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn delete_video_metadata(
    app: AppHandle,
    state: State<AppState>,
    video_path: String,
    restore_thumb: Option<bool>,
) -> Result<(), String> {
    {
        let db = state.db.lock().unwrap();
        db.delete_metadata(&video_path)?;
        if restore_thumb.unwrap_or(true) {
            let _ = db.set_video_thumb(&video_path, None);
        }
    }
    let _ = app.emit("metadata-deleted", video_path.clone());
    if restore_thumb.unwrap_or(true) {
        let _ = regenerate_thumbnail(app, state, video_path);
    }
    Ok(())
}

// ---------- Screenshots Gallery ----------

fn active_screenshot_dir(app: &AppHandle) -> PathBuf {
    let state = app.state::<AppState>();
    let cfg = state.config.lock().unwrap();
    cfg.screenshot_dir
        .clone()
        .map(PathBuf::from)
        .unwrap_or_else(|| default_screenshot_dir(app))
}

#[tauri::command]
fn list_screenshots(app: AppHandle, state: State<AppState>) -> Vec<ScreenshotItem> {
    let dir = active_screenshot_dir(&app);
    let (records, videos) = {
        let db = state.db.lock().unwrap();
        (
            db.list_screenshot_records().unwrap_or_default(),
            db.list_videos().unwrap_or_default(),
        )
    };
    let mut items = Vec::new();
    let Ok(rd) = std::fs::read_dir(&dir) else {
        return items;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let is_img = p
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp"));
        if !is_img {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let filename = p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let path_str = p.to_string_lossy().into_owned();

        let (video_path, video_title, video_time) = if let Some(rec) = records.get(&path_str) {
            (
                Some(rec.video_path.clone()),
                Some(rec.video_title.clone()),
                Some(rec.video_time),
            )
        } else {
            // Fallback match for legacy screenshots named "<video_stem>-<timestamp>.png"
            let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            let prefix = stem.rsplit_once('-').map(|(a, _)| a).unwrap_or("");
            if !prefix.is_empty() && prefix != "weakplayer" {
                videos
                    .iter()
                    .find(|v| v.title.starts_with(prefix) || v.custom_title.as_deref().is_some_and(|c| c.starts_with(prefix)))
                    .map(|v| {
                        (
                            Some(v.path.clone()),
                            Some(v.custom_title.clone().unwrap_or_else(|| v.title.clone())),
                            None,
                        )
                    })
                    .unwrap_or((None, None, None))
            } else {
                (None, None, None)
            }
        };

        items.push(ScreenshotItem {
            path: path_str,
            filename,
            file_size: meta.len(),
            modified_at,
            video_path,
            video_title,
            video_time,
        });
    }
    items.sort_by(|a, b| b.modified_at.cmp(&a.modified_at).then_with(|| b.filename.cmp(&a.filename)));
    items
}

#[tauri::command]
fn delete_screenshot(state: State<AppState>, path: String) -> Result<(), String> {
    files::move_to_trash(Path::new(&path))?;
    let _ = state.db.lock().unwrap().delete_screenshot_record(&path);
    Ok(())
}

#[tauri::command]
fn link_screenshot_video(
    app: AppHandle,
    state: State<AppState>,
    path: String,
    video_path: String,
    video_title: String,
) -> Result<(), String> {
    state
        .db
        .lock()
        .unwrap()
        .record_screenshot(&path, &video_path, &video_title, 0.0)?;
    let _ = app.emit("screenshot-saved", &path);
    Ok(())
}

#[tauri::command]
fn notify_diary_updated(app: AppHandle) {
    let _ = app.emit("diary-updated", ());
}

// ---------- External File Open (#3), Scrub Preview (#6), Bookmarks (#8) & Backup/Export (#16) ----------

#[tauri::command]
fn take_pending_open(state: State<AppState>) -> Option<String> {
    state.pending_open.lock().unwrap().take()
}

#[tauri::command]
async fn get_scrub_preview(
    app: AppHandle,
    video_path: String,
    timestamp: f64,
) -> Result<Option<String>, String> {
    let bucket = ((timestamp.max(0.0) / 2.0).round() * 2.0) as i64;
    let key = format!("{video_path}@{bucket}");
    {
        let state = app.state::<AppState>();
        let hit = state.scrub_cache.lock().unwrap().get(&key).cloned();
        if let Some(hit) = hit {
            return Ok(Some(hit));
        }
    }
    let ffmpeg_cfg = app.state::<AppState>().config.lock().unwrap().ffmpeg_path.clone();
    let Some(ffmpeg) = library::find_binary("ffmpeg", ffmpeg_cfg.as_deref()) else {
        return Ok(None);
    };
    let vp = PathBuf::from(&video_path);
    if !vp.is_file() {
        return Ok(None);
    }
    let frame = tauri::async_runtime::spawn_blocking(move || {
        library::generate_scrub_preview(&ffmpeg, &vp, bucket as f64)
    })
    .await
    .map_err(|e| e.to_string())?;
    if let Some(ref data_url) = frame {
        let state = app.state::<AppState>();
        let mut cache = state.scrub_cache.lock().unwrap();
        if cache.len() >= 320 {
            cache.clear();
        }
        cache.insert(key, data_url.clone());
    }
    Ok(frame)
}

#[tauri::command]
fn list_bookmarks(state: State<AppState>, video_path: Option<String>) -> Result<Vec<VideoBookmark>, String> {
    state.db.lock().unwrap().list_bookmarks(video_path.as_deref())
}

#[tauri::command]
fn add_bookmark(
    state: State<AppState>,
    video_path: String,
    time_pos: f64,
    label: String,
) -> Result<VideoBookmark, String> {
    state.db.lock().unwrap().add_bookmark(&video_path, time_pos, &label)
}

#[tauri::command]
fn delete_bookmark(state: State<AppState>, id: i64) -> Result<(), String> {
    state.db.lock().unwrap().delete_bookmark(id)
}

#[tauri::command]
fn export_backup_json(state: State<AppState>, target_path: String) -> Result<String, String> {
    let json = state.db.lock().unwrap().export_backup_json()?;
    std::fs::write(&target_path, json).map_err(|e| format!("写入备份失败：{e}"))?;
    Ok(target_path)
}

#[tauri::command]
fn import_backup_json(app: AppHandle, state: State<AppState>, source_path: String) -> Result<String, String> {
    let raw = std::fs::read_to_string(&source_path).map_err(|e| format!("读取备份失败：{e}"))?;
    let app_data = app_data_root(&app);
    let summary = {
        let mut db = state.db.lock().unwrap();
        let s = db.import_backup_json(&raw)?;
        let _ = db.relocate_portable_paths(&app_data);
        s
    };
    let cfg = state.db.lock().unwrap().load_config();
    *state.config.lock().unwrap() = cfg.clone();
    for p in state.players.lock().unwrap().values() {
        p.apply_config(&cfg);
    }
    let _ = app.emit("diary-updated", ());
    Ok(summary)
}

#[tauri::command]
fn open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = app_data_root(&app);
    let _ = std::fs::create_dir_all(&dir);
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开数据目录：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开数据目录：{e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&dir)
            .spawn()
            .map_err(|e| format!("无法打开数据目录：{e}"))?;
        Ok(())
    }
}

/// Incrementally copy files from `src` into `dst`, skipping files that already exist locally
/// with non-zero size (unless the incoming file is strictly newer and differs in size).
/// Returns `(copied, skipped)`.
fn copy_dir_incremental(src: &Path, dst: &Path) -> Result<(usize, usize), String> {
    if !src.is_dir() {
        return Ok((0, 0));
    }
    std::fs::create_dir_all(dst).map_err(|e| format!("无法创建目录 {}：{e}", dst.display()))?;
    let mut copied = 0usize;
    let mut skipped = 0usize;
    for entry in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            let (c, s) = copy_dir_incremental(&from, &to)?;
            copied += c;
            skipped += s;
        } else if from.is_file() {
            if let (Ok(src_meta), Ok(dst_meta)) = (std::fs::metadata(&from), std::fs::metadata(&to)) {
                if dst_meta.is_file() && dst_meta.len() > 0 {
                    let same_size = src_meta.len() == dst_meta.len();
                    let src_newer = match (src_meta.modified(), dst_meta.modified()) {
                        (Ok(sm), Ok(dm)) => sm > dm,
                        _ => false,
                    };
                    if same_size || !src_newer {
                        skipped += 1;
                        continue;
                    }
                }
            }
            std::fs::copy(&from, &to).map_err(|e| format!("复制 {} 失败：{e}", from.display()))?;
            copied += 1;
        }
    }
    Ok((copied, skipped))
}

fn extract_migration_assets(src_zip: &Path, staging: &Path, app_data: &Path) -> Result<(usize, usize), String> {
    migration_zip::extract_zip_archive(src_zip, staging)?;
    let mut copied_total = 0usize;
    let mut skipped_total = 0usize;
    for sub in ["covers", "actors", "previews", "screenshots", "thumbs", "scraper_cache"] {
        let from = staging.join(sub);
        if from.is_dir() {
            let (c, s) = copy_dir_incremental(&from, &app_data.join(sub))?;
            copied_total += c;
            skipped_total += s;
        }
    }
    Ok((copied_total, skipped_total))
}

fn import_migration_db(
    db: &mut Database,
    staging: &Path,
    app_data: &Path,
    copied_assets: usize,
    skipped_assets: usize,
) -> Result<String, String> {
    let imported_db_path = staging.join("weakplayer.db");
    if !imported_db_path.is_file() {
        return Ok(format!(
            "增量导入资源完成：新增/更新 {copied_assets} 个文件，跳过本地已有 {skipped_assets} 个（压缩包中未包含数据库）"
        ));
    }
    let imported = Database::open(&imported_db_path)?;
    let json_dump = imported.export_backup_json()?;
    let imported_shots = imported.list_screenshot_records()?;
    drop(imported);

    let text_summary = db.import_backup_json(&json_dump)?;
    for s in imported_shots.into_values() {
        let _ = db.record_screenshot(&s.path, &s.video_path, &s.video_title, s.video_time);
    }
    let reloc = db.relocate_portable_paths(app_data).unwrap_or(0);
    Ok(format!(
        "增量合并导入成功（新增/更新 {copied_assets} 个资源，跳过本地已有 {skipped_assets} 个，自动重定位 {reloc} 条路径）：{text_summary}"
    ))
}

#[tauri::command]
async fn export_migration_zip(
    app: AppHandle,
    state: State<'_, AppState>,
    target_path: String,
) -> Result<String, String> {
    let app_data = app_data_root(&app);
    // Flush WAL into main weakplayer.db before archiving
    state.db.lock().unwrap().checkpoint_wal();

    let target = PathBuf::from(&target_path);
    if target.exists() {
        let _ = std::fs::remove_file(&target);
    }

    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let items = [
            "weakplayer.db",
            "covers",
            "actors",
            "previews",
            "screenshots",
            "thumbs",
            "scraper_cache",
        ];
        let existing: Vec<&str> = items
            .into_iter()
            .filter(|name| app_data.join(name).exists())
            .collect();
        if existing.is_empty() {
            return Err("数据目录为空，暂无可导出内容".into());
        }

        migration_zip::create_zip_archive(&app_data, &existing, &target)?;
        let bytes = std::fs::metadata(&target).map(|m| m.len()).unwrap_or(0);
        let mb = bytes as f64 / (1024.0 * 1024.0);
        Ok(format!(
            "已导出完整迁移包（{mb:.1} MB，含数据库、封面、演员头像、预览图与截图）"
        ))
    })
    .await
    .map_err(|e| format!("导出任务异常：{e}"))?
}

#[tauri::command]
async fn import_migration_zip(
    app: AppHandle,
    state: State<'_, AppState>,
    source_path: String,
) -> Result<String, String> {
    let app_data = app_data_root(&app);
    let src_zip = PathBuf::from(&source_path);
    if !src_zip.is_file() {
        return Err("迁移压缩包不存在".into());
    }

    let staging = std::env::temp_dir().join(format!("weakplayer-import-{}", db::now_ts()));
    let staging_clone = staging.clone();
    let app_data_clone = app_data.clone();
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        extract_migration_assets(&src_zip, &staging_clone, &app_data_clone)
    })
    .await
    .map_err(|e| format!("解压任务异常：{e}"))?;
    let (copied_assets, skipped_assets) = match extracted {
        Ok(counts) => counts,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(e);
        }
    };

    let result = {
        let mut db = state.db.lock().unwrap();
        import_migration_db(&mut db, &staging, &app_data, copied_assets, skipped_assets)
    };
    let _ = std::fs::remove_dir_all(&staging);
    let summary = result?;

    let cfg = state.db.lock().unwrap().load_config();
    *state.config.lock().unwrap() = cfg.clone();
    for p in state.players.lock().unwrap().values() {
        p.apply_config(&cfg);
    }
    let _ = app.emit("diary-updated", ());
    let _ = app.emit("screenshot-saved", "");
    Ok(summary)
}

#[tauri::command]
fn list_favorite_actors(state: State<AppState>) -> Result<Vec<String>, String> {
    state.db.lock().unwrap().list_favorite_actors()
}

#[tauri::command]
fn toggle_favorite_actor(
    state: State<AppState>,
    name: String,
    favorite: bool,
) -> Result<Vec<String>, String> {
    state.db.lock().unwrap().toggle_favorite_actor(&name, favorite)
}

#[tauri::command]
fn list_favorite_series(state: State<AppState>) -> Result<Vec<String>, String> {
    state.db.lock().unwrap().list_favorite_series()
}

#[tauri::command]
fn toggle_favorite_series(
    state: State<AppState>,
    name: String,
    favorite: bool,
) -> Result<Vec<String>, String> {
    state.db.lock().unwrap().toggle_favorite_series(&name, favorite)
}

#[tauri::command]
fn list_series_catalog(
    state: State<AppState>,
    series_name: Option<String>,
) -> Result<Vec<SeriesCatalogItem>, String> {
    state
        .db
        .lock()
        .unwrap()
        .list_series_catalog(series_name.as_deref())
}

#[tauri::command]
async fn fetch_series_catalog(
    app: AppHandle,
    state: State<'_, AppState>,
    series_name: String,
    seed_numbers: Vec<String>,
) -> Result<Vec<SeriesCatalogItem>, String> {
    let cfg = state.config.lock().unwrap().clone();
    let cdir = covers_dir(&app);
    let sname = series_name.clone();
    let items = tauri::async_runtime::spawn_blocking(move || {
        scraper::fetch_series_catalog(&cfg, &sname, &seed_numbers, &cdir)
    })
    .await
    .map_err(|e| format!("获取系列任务异常：{e}"))??;

    let saved = state
        .db
        .lock()
        .unwrap()
        .upsert_series_catalog_items(&series_name, &items)?;
    diagnostics::push(
        "info",
        "scraper",
        format!("已获取系列「{series_name}」全部作品：共 {} 部", saved.len()),
    );
    Ok(saved)
}

#[tauri::command]
async fn fetch_missing_series_item_detail(
    app: AppHandle,
    state: State<'_, AppState>,
    series_name: String,
    number: String,
) -> Result<SeriesCatalogItem, String> {
    let cfg = state.config.lock().unwrap().clone();
    let cdir = covers_dir(&app);
    let adir = actors_dir(&app);
    let pdir = previews_dir(&app);
    let cache_dir = scraper_cache_dir(&app);
    let num = number.clone();
    let virtual_path = format!("missing://{num}");

    let meta = tauri::async_runtime::spawn_blocking(move || {
        scraper::scrape_single(&cfg, &virtual_path, &num, &cdir, &adir, &pdir, &cache_dir, false)
    })
    .await
    .map_err(|e| format!("获取缺失影片详情异常：{e}"))??;

    state
        .db
        .lock()
        .unwrap()
        .update_series_catalog_item_detail(&series_name, &meta)
}

#[tauri::command]
fn export_diary_csv(state: State<AppState>, target_path: String) -> Result<String, String> {
    let csv = state.db.lock().unwrap().export_diary_csv()?;
    std::fs::write(&target_path, csv).map_err(|e| format!("导出 CSV 失败：{e}"))?;
    Ok(target_path)
}

#[tauri::command]
fn export_reviews_markdown(state: State<AppState>, target_path: String) -> Result<String, String> {
    let md = state.db.lock().unwrap().export_reviews_markdown()?;
    std::fs::write(&target_path, md).map_err(|e| format!("导出 Markdown 失败：{e}"))?;
    Ok(target_path)
}

#[tauri::command]
fn save_base64_file(target_path: String, base64_data: String) -> Result<String, String> {
    let stripped = base64_data
        .split_once(",")
        .map(|(_, b)| b)
        .unwrap_or(&base64_data);
    let bytes = BASE64
        .decode(stripped.trim())
        .map_err(|e| format!("图片编码解析失败：{e}"))?;
    std::fs::write(&target_path, bytes).map_err(|e| format!("保存图片失败：{e}"))?;
    Ok(target_path)
}

// ---------- Built-in Diagnostics Log (#24) ----------

#[tauri::command]
fn get_diagnostic_logs() -> DiagnosticLogsPayload {
    DiagnosticLogsPayload {
        entries: diagnostics::list(),
        log_file: diagnostics::log_file_path(),
    }
}

#[tauri::command]
fn clear_diagnostic_logs() {
    diagnostics::clear();
}

#[tauri::command]
fn export_diagnostic_logs(target_path: String) -> Result<String, String> {
    let text = diagnostics::export_text();
    std::fs::write(&target_path, text).map_err(|e| format!("导出诊断日志失败：{e}"))?;
    Ok(target_path)
}

// ---------- Multi-Window Popout & Monitor Wall ----------

#[tauri::command]
async fn open_player_window(app: AppHandle, path: String, title: String) -> Result<String, String> {
    let state = app.state::<AppState>();
    let id = state.pop_counter.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("pop-{id}");
    let encoded_path = percent_encode(&path);
    let encoded_title = percent_encode(&title);
    let url = format!("index.html?popout=1&path={encoded_path}&title={encoded_title}");

    let win = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))
        .title(format!("{title} — weakPlayer"))
        .inner_size(960.0, 560.0)
        .min_inner_size(480.0, 300.0)
        .transparent(true)
        .build()
        .map_err(|e| format!("无法打开新播放窗口：{e}"))?;

    #[cfg(target_os = "macos")]
    if let Ok(ns_win) = win.ns_window() {
        let view = player::attach_macos_view(ns_win);
        state.window_views.lock().unwrap().insert(label.clone(), view);
    }
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        state
            .window_wids
            .lock()
            .unwrap()
            .insert(label.clone(), hwnd.0 as isize as i64);
    }

    let cleanup_app = app.clone();
    let cleanup_label = label.clone();
    win.on_window_event(move |ev| {
        if let WindowEvent::Destroyed = ev {
            persist_window_progress(&cleanup_app, &cleanup_label);
            let st = cleanup_app.state::<AppState>();
            st.players.lock().unwrap().remove(&cleanup_label);
            st.window_wids.lock().unwrap().remove(&cleanup_label);
            #[cfg(target_os = "macos")]
            if let Some(view) = st.window_views.lock().unwrap().remove(&cleanup_label) {
                player::release_macos_view(view);
            };
        }
    });

    Ok(label)
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn wall_load_slot(
    app: AppHandle,
    slot_id: String,
    path: String,
    muted: bool,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<PlayerStatus, String> {
    let state = app.state::<AppState>();
    let mut slots = state.wall_slots.lock().unwrap();

    if !slots.contains_key(&slot_id) {
        let mut cfg = state.config.lock().unwrap().clone();
        cfg.volume = 100.0;
        let lib_path = mpv_ffi::find_libmpv(cfg.libmpv_path.as_deref()).ok_or("LIBMPV_NOT_FOUND")?;

        let mut view = NativeViewHandle::default();
        #[cfg(target_os = "macos")]
        if let Some(main_win) = app.get_webview_window("main") {
            if let Ok(ns_win) = main_win.ns_window() {
                view = player::attach_macos_slot_view(ns_win);
                player::set_macos_view_frame(view, x, y, w, h);
                player::set_macos_view_visible(view, true);
            }
        }

        let handle = app.clone();
        let sid_clone = slot_id.clone();
        let engine = MpvPlayer::start(lib_path, &cfg, None, view, None, move |ev| {
            if let PlayerEvent::Status(st) = ev {
                let _ = handle.emit_to(
                    "main",
                    "wall-status",
                    WallStatusPayload {
                        slot_id: sid_clone.clone(),
                        status: st,
                    },
                );
            }
        })?;
        let _ = engine.set_loop_file(true);
        slots.insert(slot_id.clone(), WallSlot { view, player: engine });
    }

    let slot = slots.get(&slot_id).ok_or("监控槽位初始化失败")?;
    #[cfg(target_os = "macos")]
    {
        player::set_macos_view_frame(slot.view, x, y, w, h);
        player::set_macos_view_visible(slot.view, true);
    }
    let _ = slot.player.set_muted(muted);
    slot.player.load_file(&path, 0.0, false, Some("no"), Some("no"), None, 0.0, 1.0)?;
    let status = slot.player.status();
    drop(slots);
    if let Ok(Some(updated)) = app.state::<AppState>().db.lock().unwrap().increment_play_count(&path) {
        let _ = app.emit("video-updated", updated);
    }
    refresh_sleep_lock(&app);
    Ok(status)
}

#[tauri::command]
fn wall_set_rect(
    state: State<AppState>,
    slot_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    visible: bool,
) {
    let slots = state.wall_slots.lock().unwrap();
    if let Some(slot) = slots.get(&slot_id) {
        #[cfg(target_os = "macos")]
        {
            player::set_macos_view_frame(slot.view, x, y, w, h);
            player::set_macos_view_visible(slot.view, visible);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (x, y, w, h, visible);
    }
}

#[tauri::command]
fn wall_toggle_pause(app: AppHandle, state: State<AppState>, slot_id: String) -> Result<bool, String> {
    let res = {
        let slots = state.wall_slots.lock().unwrap();
        let slot = slots.get(&slot_id).ok_or("槽位不存在")?;
        slot.player.toggle_pause()?
    };
    refresh_sleep_lock(&app);
    Ok(res)
}

#[tauri::command]
fn wall_set_paused_all(app: AppHandle, state: State<AppState>, paused: bool) -> Result<(), String> {
    {
        let slots = state.wall_slots.lock().unwrap();
        for slot in slots.values() {
            let _ = slot.player.set_paused(paused);
        }
    }
    refresh_sleep_lock(&app);
    Ok(())
}

#[tauri::command]
fn wall_set_muted(state: State<AppState>, slot_id: String, muted: bool) -> Result<(), String> {
    let slots = state.wall_slots.lock().unwrap();
    let slot = slots.get(&slot_id).ok_or("槽位不存在")?;
    slot.player.set_muted(muted)
}

#[tauri::command]
fn wall_solo_audio(state: State<AppState>, slot_id: String) -> Result<(), String> {
    let slots = state.wall_slots.lock().unwrap();
    for (id, slot) in slots.iter() {
        let _ = slot.player.set_muted(id != &slot_id);
    }
    Ok(())
}

#[tauri::command]
fn wall_mute_all(state: State<AppState>, muted: bool) -> Result<(), String> {
    let slots = state.wall_slots.lock().unwrap();
    for slot in slots.values() {
        let _ = slot.player.set_muted(muted);
    }
    Ok(())
}

#[tauri::command]
fn wall_seek(state: State<AppState>, slot_id: String, position: f64) -> Result<(), String> {
    let slots = state.wall_slots.lock().unwrap();
    let slot = slots.get(&slot_id).ok_or("槽位不存在")?;
    slot.player.seek(position)
}

#[tauri::command]
fn wall_close_slot(app: AppHandle, state: State<AppState>, slot_id: String) {
    let removed = state.wall_slots.lock().unwrap().remove(&slot_id);
    if let Some(slot) = removed {
        release_wall_slot(slot);
    }
    refresh_sleep_lock(&app);
}

#[tauri::command]
fn wall_close_all(app: AppHandle, state: State<AppState>) {
    let drained: Vec<WallSlot> = state
        .wall_slots
        .lock()
        .unwrap()
        .drain()
        .map(|(_, v)| v)
        .collect();
    for slot in drained {
        release_wall_slot(slot);
    }
    refresh_sleep_lock(&app);
}

#[tauri::command]
fn wall_screenshot(app: AppHandle, slot_id: String) -> Result<String, String> {
    let dir = active_screenshot_dir(&app);
    let _ = std::fs::create_dir_all(&dir);
    let ts = db::now_ts();

    let (v_path, v_time) = {
        let state = app.state::<AppState>();
        let slots = state.wall_slots.lock().unwrap();
        let slot = slots.get(&slot_id).ok_or("监控槽位未在播放")?;
        let st = slot.player.status();
        (st.path, st.time_pos)
    };

    let v_title = v_path
        .as_deref()
        .map(|vp| resolve_video_display_title(&app, vp).0)
        .unwrap_or_else(|| "wall".into());

    let prefix: String = v_title
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(36)
        .collect();
    let safe_prefix = if prefix.trim().is_empty() {
        "wall".to_string()
    } else {
        prefix
    };

    let target = dir.join(format!("{safe_prefix}-{ts}.png"));
    let target_str = target.to_string_lossy().into_owned();
    {
        let state = app.state::<AppState>();
        let slots = state.wall_slots.lock().unwrap();
        let slot = slots.get(&slot_id).ok_or("监控槽位未在播放")?;
        slot.player.screenshot(&target_str)?;
    }

    if let Some(vp) = v_path {
        if let Ok(db) = app.state::<AppState>().db.lock() {
            let _ = db.record_screenshot(&target_str, &vp, &v_title, v_time);
        }
    }
    let _ = app.emit("screenshot-saved", &target_str);
    Ok(target_str)
}

// ---------- Player Commands (window-scoped for multi-window support!) ----------

#[tauri::command]
fn player_set_visible(window: WebviewWindow, state: State<AppState>, visible: bool) {
    #[cfg(target_os = "macos")]
    {
        if let Some(&handle) = state.window_views.lock().unwrap().get(window.label()) {
            player::set_macos_view_visible(handle, visible);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, state, visible);
    }
}

#[tauri::command]
fn player_load(
    app: AppHandle,
    window: WebviewWindow,
    path: String,
    start: f64,
    paused: bool,
) -> Result<PlayerStatus, String> {
    let label = window.label().to_string();
    persist_window_progress(&app, &label);
    #[cfg(target_os = "macos")]
    {
        if let Some(&view) = app.state::<AppState>().window_views.lock().unwrap().get(&label) {
            player::set_macos_view_visible(view, true);
        }
    }
    let (prefs, default_speed) = {
        let state = app.state::<AppState>();
        let v = state.db.lock().unwrap().get_video(&path).ok().flatten();
        let speed = state.config.lock().unwrap().default_speed;
        (v, speed)
    };
    let st = with_player(&app, &label, |p| {
        p.load_file(
            &path,
            start,
            paused,
            prefs.as_ref().and_then(|v| v.preferred_sid.as_deref()),
            prefs.as_ref().and_then(|v| v.preferred_secondary_sid.as_deref()),
            prefs.as_ref().and_then(|v| v.preferred_aid.as_deref()),
            prefs.as_ref().map(|v| v.preferred_sub_delay).unwrap_or(0.0),
            default_speed,
        )?;
        Ok(p.status())
    })?;
    if let Ok(Some(updated)) = app.state::<AppState>().db.lock().unwrap().increment_play_count(&path) {
        let _ = app.emit("video-updated", updated);
    }
    refresh_sleep_lock(&app);
    if label == "main" {
        let (title, sub) = resolve_video_display_title(&app, &path);
        media::set_metadata(&app, &title, &sub, st.duration);
        media::set_playback(&app, paused, start);
    }
    Ok(st)
}

#[tauri::command]
fn player_stop(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let label = window.label().to_string();
    persist_window_progress(&app, &label);
    #[cfg(target_os = "macos")]
    {
        if let Some(&view) = app.state::<AppState>().window_views.lock().unwrap().get(&label) {
            player::set_macos_view_visible(view, false);
        }
    }
    {
        let state = app.state::<AppState>();
        let players = state.players.lock().unwrap();
        if let Some(p) = players.get(&label) {
            p.stop()?;
        }
    }
    refresh_sleep_lock(&app);
    if label == "main" {
        media::set_stopped(&app);
    }
    Ok(())
}

#[tauri::command]
fn player_set_paused(app: AppHandle, window: WebviewWindow, paused: bool) -> Result<bool, String> {
    let label = window.label().to_string();
    if paused {
        persist_window_progress(&app, &label);
    }
    let res = with_player(&app, &label, |p| p.set_paused(paused))?;
    refresh_sleep_lock(&app);
    Ok(res)
}

#[tauri::command]
fn player_toggle_pause(app: AppHandle, window: WebviewWindow) -> Result<bool, String> {
    let label = window.label().to_string();
    let next = with_player(&app, &label, |p| p.toggle_pause())?;
    if next {
        persist_window_progress(&app, &label);
    }
    refresh_sleep_lock(&app);
    Ok(next)
}

#[tauri::command]
fn player_seek(app: AppHandle, window: WebviewWindow, position: f64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.seek(position))
}

#[tauri::command]
fn player_seek_relative(app: AppHandle, window: WebviewWindow, delta: f64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.seek_relative(delta))
}

#[tauri::command]
fn player_frame_step(app: AppHandle, window: WebviewWindow, forward: bool) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.frame_step(forward))
}

#[tauri::command]
fn player_set_volume(app: AppHandle, window: WebviewWindow, volume: f64) -> Result<(), String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.volume = volume.clamp(0.0, 150.0);
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| p.set_volume(volume))
}

#[tauri::command]
fn player_set_muted(app: AppHandle, window: WebviewWindow, muted: bool) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_muted(muted))
}

#[tauri::command]
fn player_set_speed(app: AppHandle, window: WebviewWindow, speed: f64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_speed(speed))
}

#[tauri::command]
fn player_set_sid(app: AppHandle, window: WebviewWindow, sid: String) -> Result<(), String> {
    let label = window.label().to_string();
    let res = with_player(&app, &label, |p| p.set_sid(&sid));
    if res.is_ok() {
        persist_window_progress(&app, &label);
    }
    res
}

#[tauri::command]
fn player_set_secondary_sid(app: AppHandle, window: WebviewWindow, sid: String) -> Result<(), String> {
    let label = window.label().to_string();
    let res = with_player(&app, &label, |p| p.set_secondary_sid(&sid));
    if res.is_ok() {
        persist_window_progress(&app, &label);
    }
    res
}

#[tauri::command]
fn player_add_subtitle(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.add_subtitle(&path))
}

#[tauri::command]
fn player_remove_subtitle(app: AppHandle, window: WebviewWindow, sid: i64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.remove_subtitle(sid))
}

#[tauri::command]
fn player_set_sub_delay(app: AppHandle, window: WebviewWindow, seconds: f64) -> Result<(), String> {
    let label = window.label().to_string();
    let res = with_player(&app, &label, |p| p.set_sub_delay(seconds));
    if res.is_ok() {
        persist_window_progress(&app, &label);
    }
    res
}

#[tauri::command]
fn player_set_sub_scale(app: AppHandle, window: WebviewWindow, scale: f64) -> Result<(), String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.sub_scale = scale.clamp(0.3, 3.0);
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| p.set_sub_scale(scale))
}

#[tauri::command]
fn player_set_sub_pos(app: AppHandle, window: WebviewWindow, pos: i64) -> Result<(), String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.sub_pos = pos.clamp(0, 100);
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| p.set_sub_pos(pos))
}

#[tauri::command]
fn player_set_sub_style(
    app: AppHandle,
    window: WebviewWindow,
    font: Option<String>,
    color: Option<String>,
    border_size: Option<f64>,
    back_alpha: Option<f64>,
) -> Result<PlayerStatus, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        if let Some(ref f) = font {
            cfg.sub_font = f.trim().to_string();
        }
        if let Some(ref c) = color {
            cfg.sub_color = c.clone();
        }
        if let Some(b) = border_size {
            cfg.sub_border_size = b.clamp(0.0, 6.0);
        }
        if let Some(a) = back_alpha {
            cfg.sub_back_alpha = a.clamp(0.0, 1.0);
        }
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| {
        p.set_sub_style(font.as_deref(), color.as_deref(), border_size, back_alpha)?;
        Ok(p.status())
    })
}

#[tauri::command]
fn player_set_sub_codepage(
    app: AppHandle,
    window: WebviewWindow,
    codepage: String,
) -> Result<PlayerStatus, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.sub_codepage = codepage.clone();
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| {
        p.set_sub_codepage(&codepage)?;
        Ok(p.status())
    })
}

#[tauri::command]
fn player_set_sub_ass_override(
    app: AppHandle,
    window: WebviewWindow,
    force: bool,
) -> Result<PlayerStatus, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.sub_ass_override = force;
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    with_player(&app, window.label(), |p| {
        p.set_sub_ass_override(force)?;
        Ok(p.status())
    })
}

#[tauri::command]
fn player_step_chapter(app: AppHandle, window: WebviewWindow, delta: i64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.step_chapter(delta))
}

#[tauri::command]
fn player_set_aid(app: AppHandle, window: WebviewWindow, aid: String) -> Result<(), String> {
    let label = window.label().to_string();
    let res = with_player(&app, &label, |p| p.set_aid(&aid));
    if res.is_ok() {
        persist_window_progress(&app, &label);
    }
    res
}

#[tauri::command]
fn player_add_audio(app: AppHandle, window: WebviewWindow, path: String) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.add_audio(&path))
}

#[tauri::command]
fn player_set_audio_delay(app: AppHandle, window: WebviewWindow, seconds: f64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_audio_delay(seconds))
}

#[tauri::command]
fn player_set_aspect(app: AppHandle, window: WebviewWindow, aspect: String) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_aspect(&aspect))
}

#[tauri::command]
fn player_set_fill_mode(
    app: AppHandle,
    window: WebviewWindow,
    mode: String,
) -> Result<PlayerStatus, String> {
    with_player(&app, window.label(), |p| {
        p.set_fill_mode(&mode)?;
        Ok(p.status())
    })
}

#[tauri::command]
fn player_set_flip(
    app: AppHandle,
    window: WebviewWindow,
    hflip: bool,
    vflip: bool,
) -> Result<PlayerStatus, String> {
    with_player(&app, window.label(), |p| {
        p.set_flip(hflip, vflip)?;
        Ok(p.status())
    })
}

#[tauri::command]
fn player_set_rotate(app: AppHandle, window: WebviewWindow, degrees: i64) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_rotate(degrees))
}

#[tauri::command]
fn player_set_video_eq(
    app: AppHandle,
    window: WebviewWindow,
    prop: String,
    value: i64,
) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_video_eq(&prop, value))
}

#[tauri::command]
fn player_set_ab_loop(
    app: AppHandle,
    window: WebviewWindow,
    point: String,
    value: Option<f64>,
) -> Result<(), String> {
    with_player(&app, window.label(), |p| p.set_ab_loop(&point, value))
}

#[tauri::command]
fn player_set_hwdec(app: AppHandle, window: WebviewWindow, enabled: bool) -> Result<(), String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.lock().unwrap();
        cfg.hwdec = enabled;
        let copy = cfg.clone();
        drop(cfg);
        let _ = state.db.lock().unwrap().save_config(&copy);
    }
    let state = app.state::<AppState>();
    let players = state.players.lock().unwrap();
    if let Some(p) = players.get(window.label()) {
        p.set_hwdec(enabled)?;
    }
    Ok(())
}

#[tauri::command]
fn player_screenshot(app: AppHandle, window: WebviewWindow) -> Result<String, String> {
    let dir = active_screenshot_dir(&app);
    let _ = std::fs::create_dir_all(&dir);
    let ts = db::now_ts();
    let label = window.label().to_string();
    let (v_path, v_time) = {
        let state = app.state::<AppState>();
        let players = state.players.lock().unwrap();
        players
            .get(&label)
            .map(|p| {
                let st = p.status();
                (st.path, st.time_pos)
            })
            .unwrap_or((None, 0.0))
    };

    let v_title = v_path
        .as_deref()
        .and_then(|vp| {
            app.state::<AppState>()
                .db
                .lock()
                .ok()
                .and_then(|db| db.get_video(vp).ok().flatten())
                .map(|v| v.custom_title.unwrap_or(v.title))
        })
        .or_else(|| {
            v_path
                .as_deref()
                .and_then(|vp| Path::new(vp).file_stem().map(|s| s.to_string_lossy().into_owned()))
        })
        .unwrap_or_else(|| "weakplayer".into());

    let prefix: String = v_title
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(36)
        .collect();
    let safe_prefix = if prefix.trim().is_empty() {
        "weakplayer".to_string()
    } else {
        prefix
    };

    let target = dir.join(format!("{safe_prefix}-{ts}.png"));
    let target_str = target.to_string_lossy().into_owned();
    with_player(&app, &label, |p| p.screenshot(&target_str))?;

    if let Some(vp) = v_path {
        if let Ok(db) = app.state::<AppState>().db.lock() {
            let _ = db.record_screenshot(&target_str, &vp, &v_title, v_time);
        }
    }
    let _ = app.emit("screenshot-saved", &target_str);
    Ok(target_str)
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            diagnostics::init(app_data.join("weakplayer.log"));
            let db_path = app_data.join("weakplayer.db");
            let mut database = Database::open(&db_path).expect("无法初始化数据库");
            let config = database.load_config();
            // Auto-relocate cached covers/actors/thumbs/screenshots when moved across Macs/usernames
            if let Ok(reloc) = database.relocate_portable_paths(&app_data) {
                if reloc > 0 {
                    diagnostics::push(
                        "info",
                        "migration",
                        format!("启动时已自动重定位 {reloc} 条本地资源路径"),
                    );
                }
            }
            migrate_legacy_screenshots(app.handle(), &mut database, &config);
            diagnostics::push(
                "info",
                "engine",
                format!(
                    "libmpv={} | ffmpeg={} | ffprobe={}",
                    mpv_ffi::find_libmpv(config.libmpv_path.as_deref())
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "未找到".into()),
                    library::find_binary("ffmpeg", config.ffmpeg_path.as_deref())
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "未找到".into()),
                    library::find_ffprobe_for(config.ffmpeg_path.as_deref())
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "未找到".into()),
                ),
            );

            let mut window_views = HashMap::new();
            let mut window_wids = HashMap::new();

            if let Some(window) = app.get_webview_window("main") {
                #[cfg(target_os = "macos")]
                if let Ok(ns_win) = window.ns_window() {
                    window_views.insert("main".to_string(), player::attach_macos_view(ns_win));
                }
                #[cfg(target_os = "windows")]
                if let Ok(hwnd) = window.hwnd() {
                    window_wids.insert("main".to_string(), hwnd.0 as isize as i64);
                }
                let _ = &mut window_wids;
            }

            // Check CLI args for an initial video file (#3)
            let initial_open = std::env::args()
                .skip(1)
                .find(|a| !a.starts_with('-') && {
                    let p = Path::new(a);
                    p.is_file() && library::is_video(p)
                });

            let initial_roots = database.list_roots().unwrap_or_default();
            let watch_app = app.handle().clone();
            let mut lib_watcher = LibraryWatcher::start(move || {
                let h = watch_app.clone();
                tauri::async_runtime::spawn(async move {
                    let (roots, excluded) = {
                        let st = h.state::<AppState>();
                        let rs = st
                            .db
                            .lock()
                            .ok()
                            .and_then(|db| db.list_roots().ok())
                            .unwrap_or_default()
                            .into_iter()
                            .filter(|r| r.enabled)
                            .collect::<Vec<_>>();
                        let ex = st.config.lock().unwrap().excluded_folders.clone();
                        (rs, ex)
                    };
                    let mut changed = false;
                    for r in roots {
                        if let Ok((_, added, removed)) =
                            scan_single_root(&h, r.id, &r.path, excluded.clone()).await
                        {
                            if added > 0 || removed > 0 {
                                changed = true;
                            }
                        }
                    }
                    if changed {
                        kick_probe_worker(h.clone());
                        if let Ok(snap) = build_snapshot(&h.state::<AppState>().db.lock().unwrap()) {
                            let _ = h.emit_to("main", "library-changed", snap);
                        }
                    }
                });
            })
            .ok();
            if let Some(ref mut w) = lib_watcher {
                w.sync_roots(&initial_roots);
            }

            app.manage(AppState {
                db: Mutex::new(database),
                config: Mutex::new(config),
                players: Mutex::new(HashMap::new()),
                window_views: Mutex::new(window_views),
                window_wids: Mutex::new(window_wids),
                wall_slots: Mutex::new(HashMap::new()),
                pending_open: Mutex::new(initial_open),
                scrub_cache: Mutex::new(HashMap::new()),
                watcher: Mutex::new(lib_watcher),
                pop_counter: AtomicU64::new(0),
                probe_running: AtomicBool::new(false),
                scrape_running: AtomicBool::new(false),
                scrape_cancel: Arc::new(AtomicBool::new(false)),
            });

            media::init(app);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_env_info,
            get_cache_stats,
            clear_thumb_cache,
            get_config,
            save_config,
            get_library,
            add_media_root,
            remove_media_root,
            set_media_root_enabled,
            create_virtual_root,
            rename_media_root,
            set_media_root_group,
            relocate_media_root,
            scan_library,
            toggle_favorite,
            toggle_watch_later,
            clear_watch_later_completed,
            create_virtual_folder,
            delete_virtual_folder,
            move_videos_virtual,
            move_folder_virtual,
            reset_videos_virtual,
            set_video_completed,
            set_custom_title,
            set_manual_progress,
            save_progress,
            clear_history,
            remove_video_index,
            batch_update_videos,
            regenerate_thumbnail,
            reveal_file,
            trash_video,
            delete_video_permanently,
            create_playlist,
            rename_playlist,
            delete_playlist,
            add_to_playlist,
            remove_from_playlist,
            reorder_playlist,
            list_watch_sessions,
            start_watch_session,
            update_watch_session,
            add_manual_watch_session,
            edit_watch_session,
            delete_watch_session,
            list_reviews,
            save_review,
            delete_review,
            check_scraper_env,
            list_video_metadata,
            get_video_metadata,
            scrape_video_metadata,
            scrape_videos_batch,
            cancel_scrape_batch,
            delete_video_metadata,
            list_screenshots,
            delete_screenshot,
            link_screenshot_video,
            notify_diary_updated,
            take_pending_open,
            get_scrub_preview,
            list_bookmarks,
            add_bookmark,
            delete_bookmark,
            export_backup_json,
            import_backup_json,
            open_data_dir,
            export_migration_zip,
            import_migration_zip,
            list_favorite_actors,
            toggle_favorite_actor,
            list_favorite_series,
            toggle_favorite_series,
            list_series_catalog,
            fetch_series_catalog,
            fetch_missing_series_item_detail,
            export_diary_csv,
            export_reviews_markdown,
            save_base64_file,
            get_diagnostic_logs,
            clear_diagnostic_logs,
            export_diagnostic_logs,
            open_player_window,
            wall_load_slot,
            wall_set_rect,
            wall_toggle_pause,
            wall_set_paused_all,
            wall_set_muted,
            wall_solo_audio,
            wall_mute_all,
            wall_seek,
            wall_close_slot,
            wall_close_all,
            wall_screenshot,
            player_set_visible,
            player_load,
            player_stop,
            player_set_paused,
            player_toggle_pause,
            player_seek,
            player_seek_relative,
            player_frame_step,
            player_set_volume,
            player_set_muted,
            player_set_speed,
            player_set_sid,
            player_set_secondary_sid,
            player_add_subtitle,
            player_remove_subtitle,
            player_set_sub_delay,
            player_set_sub_scale,
            player_set_sub_pos,
            player_set_sub_style,
            player_set_sub_codepage,
            player_set_sub_ass_override,
            player_step_chapter,
            player_set_aid,
            player_add_audio,
            player_set_audio_delay,
            player_set_aspect,
            player_set_fill_mode,
            player_set_flip,
            player_set_rotate,
            player_set_video_eq,
            player_set_ab_loop,
            player_set_hwdec,
            player_screenshot,
        ])
        .build(tauri::generate_context!())
        .expect("启动 weakPlayer 失败")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let RunEvent::Opened { urls } = &event {
                for url in urls {
                    if let Ok(path) = url.to_file_path() {
                        queue_external_open(app, path.to_string_lossy().into_owned());
                        break;
                    }
                }
            }
            if let RunEvent::Exit = event {
                player::set_sleep_prevented(false);
                media::set_stopped(app);
                persist_all_progress(app);
                let state = app.state::<AppState>();
                if let Ok(mut w) = state.watcher.try_lock() {
                    *w = None;
                }
                if let Ok(mut slots) = state.wall_slots.try_lock() {
                    let drained: Vec<WallSlot> = slots.drain().map(|(_, v)| v).collect();
                    drop(slots);
                    for s in drained {
                        release_wall_slot(s);
                    }
                }
                if let Ok(mut players) = state.players.try_lock() {
                    players.clear();
                };
                #[cfg(target_os = "macos")]
                if let Ok(mut views) = state.window_views.try_lock() {
                    for (_, h) in views.drain() {
                        player::release_macos_view(h);
                    }
                };
            }
        });
}

#[cfg(test)]
mod migration_import_tests {
    use super::*;

    #[test]
    fn imports_mac_migration_zip_end_to_end() {
        let Some(zip) = std::env::var_os("WEAKPLAYER_MIGRATION_ZIP") else {
            return;
        };
        let zip = Path::new(&zip);
        let root = std::env::temp_dir().join("weakplayer-import-e2e");
        let _ = std::fs::remove_dir_all(&root);
        let staging = root.join("staging");
        let app_data = root.join("app_data");
        std::fs::create_dir_all(&app_data).unwrap();

        let (copied, skipped) = extract_migration_assets(zip, &staging, &app_data).expect("extract");
        let mut db = Database::open(&app_data.join("weakplayer.db")).expect("open live db");
        let summary = import_migration_db(&mut db, &staging, &app_data, copied, skipped).expect("import");
        println!("{summary}");

        assert!(!db.list_videos().unwrap().is_empty());
        let metas = db.list_metadata().unwrap();
        let local_covers = metas
            .iter()
            .filter_map(|m| m.cover_path.as_deref())
            .filter(|p| Path::new(p).starts_with(&app_data) && Path::new(p).is_file())
            .count();
        println!("covers relocated to this machine: {local_covers}");
        assert!(local_covers > 0);

        drop(db);
        let _ = std::fs::remove_dir_all(&root);
    }
}
