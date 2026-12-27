//! SQLite persistence for media roots, video index, custom playlists, playback history,
//! per-video track preferences, favorites, and application settings.

use std::{
    collections::HashMap,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

pub const WATCH_LATER_PLAYLIST: &str = "稍后再看";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VirtualFolder {
    pub root_id: i64,
    pub rel_dir: String,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SeriesCatalogItem {
    pub series_name: String,
    pub number: String,
    pub title: Option<String>,
    pub cover_path: Option<String>,
    pub cover_url: Option<String>,
    pub release_date: Option<String>,
    #[serde(default)]
    pub actors: Vec<String>,
    pub studio: Option<String>,
    pub plot: Option<String>,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub preview_pics: Vec<String>,
    pub preview_video: Option<String>,
    pub magnet: Option<String>,
    pub url: Option<String>,
    pub source: Option<String>,
    #[serde(default)]
    pub detail_loaded: bool,
    #[serde(default)]
    pub fetched_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MediaRoot {
    pub id: i64,
    pub name: String,
    pub path: String,
    pub enabled: bool,
    pub available: bool,
    pub created_at: i64,
    #[serde(default)]
    pub group_label: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VideoItem {
    pub path: String,
    pub root_id: i64,
    pub rel_dir: String,
    pub filename: String,
    pub title: String,
    pub custom_title: Option<String>,
    pub ext: String,
    pub file_size: i64,
    pub modified_at: i64,
    pub duration: f64,
    pub width: i64,
    pub height: i64,
    pub video_codec: String,
    pub audio_codec: String,
    pub fps: f64,
    pub thumb_path: Option<String>,
    pub probed: bool,
    pub broken: bool,
    pub position: f64,
    pub completed: bool,
    pub last_played_at: Option<i64>,
    pub play_count: i64,
    pub favorite: bool,
    #[serde(default)]
    pub watch_later: bool,
    pub subtitle_count: i64,
    pub added_at: i64,
    pub preferred_sid: Option<String>,
    pub preferred_secondary_sid: Option<String>,
    pub preferred_aid: Option<String>,
    pub preferred_sub_delay: f64,
    #[serde(default)]
    pub virtual_root_id: Option<i64>,
    #[serde(default)]
    pub virtual_dir: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    pub item_paths: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WatchSession {
    pub id: i64,
    pub video_path: String,
    pub video_title: String,
    pub category: String,
    /// Local calendar date "YYYY-MM-DD"
    pub watch_date: String,
    pub started_at: i64,
    pub ended_at: i64,
    /// Real active playback duration in seconds (excludes pauses / app idle time)
    pub watched_seconds: f64,
    pub start_pos: f64,
    pub end_pos: f64,
    pub video_duration: f64,
    pub completed: bool,
    pub is_rewatch: bool,
    pub is_manual: bool,
    pub session_rating: Option<f64>,
    pub note: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct VideoBookmark {
    pub id: i64,
    pub video_path: String,
    pub time_pos: f64,
    pub label: String,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VideoReview {
    pub video_path: String,
    /// 0.5 ..= 5.0 in 0.5 steps
    pub rating: Option<f64>,
    pub short_review: String,
    pub full_review: String,
    pub favorite_scenes: String,
    pub quotes: String,
    pub feelings: String,
    /// Some(true) = recommended, Some(false) = not recommended, None = unset
    pub recommended: Option<bool>,
    /// Comma-separated tags
    pub tags: String,
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct VideoMetadata {
    pub video_path: String,
    pub number: String,
    pub title: Option<String>,
    pub origin_title: Option<String>,
    pub cover_path: Option<String>,
    pub poster_path: Option<String>,
    pub cover_url: Option<String>,
    pub plot: Option<String>,
    pub actors: Vec<String>,
    pub actors_photo: HashMap<String, String>,
    pub director: Option<String>,
    pub studio: Option<String>,
    pub publisher: Option<String>,
    pub series: Option<String>,
    pub genres: Vec<String>,
    pub runtime: Option<i64>,
    pub release_date: Option<String>,
    pub score: Option<f64>,
    pub preview_pics: Vec<String>,
    pub preview_video: Option<String>,
    pub magnet: Option<String>,
    pub source: Option<String>,
    pub uncensored: bool,
    pub url: Option<String>,
    pub field_sources: HashMap<String, String>,
    pub scraped_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotRecord {
    pub path: String,
    pub video_path: String,
    pub video_title: String,
    pub video_time: f64,
    pub created_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct AppConfig {
    pub volume: f64,
    pub default_speed: f64,
    pub hwdec: bool,
    pub seek_step: f64,
    /// "order" | "loop-list" | "loop-one" | "shuffle"
    pub play_mode: String,
    /// "next" | "stop" | "loop"
    pub end_action: String,
    pub auto_next: bool,
    pub auto_resume: bool,
    pub auto_load_subs: bool,
    pub default_sub_lang: String,
    pub default_audio_lang: String,
    pub default_aspect: String,
    pub sub_font: String,
    pub sub_scale: f64,
    pub sub_color: String,
    pub sub_border_size: f64,
    pub sub_back_alpha: f64,
    pub sub_pos: i64,
    pub sub_codepage: String,
    pub sub_ass_override: bool,
    pub include_subfolders: bool,
    pub view_mode: String, // "grid" | "list"
    pub theme: String,     // "system" | "light" | "dark"
    pub excluded_folders: Vec<String>,
    pub libmpv_path: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub screenshot_dir: Option<String>,
    pub scraper_python_path: Option<String>,
    pub scraper_project_dir: Option<String>,
    pub scraper_proxy: Option<String>,
    pub scraper_sites: Vec<String>,
    pub scraper_javdb_cookie: Option<String>,
    pub scraper_apply_title: bool,
    pub scraper_apply_cover: bool,
    pub hover_preview: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            volume: 100.0,
            default_speed: 1.0,
            hwdec: true,
            seek_step: 10.0,
            play_mode: "order".into(),
            end_action: "next".into(),
            auto_next: true,
            auto_resume: true,
            auto_load_subs: true,
            default_sub_lang: "zh,chi,zho,chs,cht,sc,tc,en,eng".into(),
            default_audio_lang: "zh,chi,zho,jpn,ja,en,eng".into(),
            default_aspect: "-1".into(),
            sub_font: "".into(),
            sub_scale: 1.0,
            sub_color: "#FFFFFF".into(),
            sub_border_size: 2.2,
            sub_back_alpha: 0.0,
            sub_pos: 100,
            sub_codepage: "auto".into(),
            sub_ass_override: false,
            include_subfolders: true,
            view_mode: "grid".into(),
            theme: "system".into(),
            excluded_folders: vec!["@eaDir".into(), ".Trash".into(), "node_modules".into()],
            libmpv_path: None,
            ffmpeg_path: None,
            screenshot_dir: None,
            scraper_python_path: None,
            scraper_project_dir: None,
            scraper_proxy: None,
            scraper_sites: Vec::new(),
            scraper_javdb_cookie: None,
            scraper_apply_title: true,
            scraper_apply_cover: true,
            hover_preview: true,
        }
    }
}

pub struct Database {
    conn: Connection,
}

pub fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn is_bare_drive(path: &str) -> bool {
    let b = path.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

/// Trim trailing separators from a media root, except that a Windows drive root keeps
/// its backslash: bare `H:` is drive-relative (resolves against that drive's current
/// directory), so joining it yields `H:file` instead of `H:\file`.
pub fn normalize_root_path(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed.trim_end_matches(['/', '\\']);
    if stripped.is_empty() {
        return trimmed.chars().next().map(String::from).unwrap_or_default();
    }
    if is_bare_drive(stripped) {
        return format!("{stripped}\\");
    }
    stripped.to_string()
}

fn join_root(root: &str, sep: &str, rel: &str) -> String {
    if root.ends_with(['/', '\\']) {
        format!("{root}{rel}")
    } else {
        format!("{root}{sep}{rel}")
    }
}

/// Rewrite drive-relative paths (`H:foo\bar.mp4`) produced by scanning a bare `H:` root
/// into absolute `H:\foo\bar.mp4`, so videos re-link to metadata, reviews and history.
fn repair_drive_relative_paths(conn: &mut Connection) -> rusqlite::Result<()> {
    const DRIVE_RELATIVE: &str = "GLOB '[A-Za-z]:[^\\/]*'";
    let tx = conn.transaction()?;
    tx.execute(
        "UPDATE OR IGNORE media_roots SET path = path || '\\' WHERE path GLOB '[A-Za-z]:'",
        [],
    )?;
    for (table, col) in [
        ("videos", "path"),
        ("video_metadata", "video_path"),
        ("video_reviews", "video_path"),
        ("playlist_items", "video_path"),
        ("watch_sessions", "video_path"),
        ("bookmarks", "video_path"),
        ("screenshots", "video_path"),
    ] {
        tx.execute(
            &format!(
                "UPDATE OR IGNORE {table} SET {col} = substr({col}, 1, 2) || '\\' || substr({col}, 3) \
                 WHERE {col} {DRIVE_RELATIVE}"
            ),
            [],
        )?;
        // Rows still drive-relative collided with an existing absolute row (the original record); drop the duplicate.
        tx.execute(&format!("DELETE FROM {table} WHERE {col} {DRIVE_RELATIVE}"), [])?;
    }
    tx.commit()
}

pub fn is_virtual_root_path(path: &str) -> bool {
    path.starts_with("virtual://")
}

fn now_nanos() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("无法创建数据目录：{e}"))?;
        }
        let conn = Connection::open(path).map_err(|e| format!("无法打开数据库：{e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS media_roots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                enabled INTEGER NOT NULL DEFAULT 1,
                created_at INTEGER NOT NULL,
                group_label TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS videos (
                path TEXT PRIMARY KEY,
                root_id INTEGER NOT NULL REFERENCES media_roots(id) ON DELETE CASCADE,
                rel_dir TEXT NOT NULL,
                filename TEXT NOT NULL,
                title TEXT NOT NULL,
                custom_title TEXT,
                ext TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                modified_at INTEGER NOT NULL DEFAULT 0,
                duration REAL NOT NULL DEFAULT 0,
                width INTEGER NOT NULL DEFAULT 0,
                height INTEGER NOT NULL DEFAULT 0,
                video_codec TEXT NOT NULL DEFAULT '',
                audio_codec TEXT NOT NULL DEFAULT '',
                fps REAL NOT NULL DEFAULT 0,
                thumb_path TEXT,
                probed INTEGER NOT NULL DEFAULT 0,
                broken INTEGER NOT NULL DEFAULT 0,
                position REAL NOT NULL DEFAULT 0,
                completed INTEGER NOT NULL DEFAULT 0,
                last_played_at INTEGER,
                play_count INTEGER NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0,
                watch_later INTEGER NOT NULL DEFAULT 0,
                subtitle_count INTEGER NOT NULL DEFAULT 0,
                added_at INTEGER NOT NULL,
                preferred_sid TEXT,
                preferred_secondary_sid TEXT,
                preferred_aid TEXT,
                preferred_sub_delay REAL NOT NULL DEFAULT 0,
                content_hash TEXT NOT NULL DEFAULT '',
                virtual_root_id INTEGER,
                virtual_dir TEXT
            );

            CREATE TABLE IF NOT EXISTS virtual_folders (
                root_id INTEGER NOT NULL,
                rel_dir TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                PRIMARY KEY (root_id, rel_dir)
            );

            CREATE TABLE IF NOT EXISTS playlists (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS playlist_items (
                playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
                video_path TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (playlist_id, video_path)
            );

            CREATE TABLE IF NOT EXISTS watch_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_path TEXT NOT NULL,
                video_title TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                watch_date TEXT NOT NULL,
                started_at INTEGER NOT NULL,
                ended_at INTEGER NOT NULL,
                watched_seconds REAL NOT NULL DEFAULT 0,
                start_pos REAL NOT NULL DEFAULT 0,
                end_pos REAL NOT NULL DEFAULT 0,
                video_duration REAL NOT NULL DEFAULT 0,
                completed INTEGER NOT NULL DEFAULT 0,
                is_rewatch INTEGER NOT NULL DEFAULT 0,
                is_manual INTEGER NOT NULL DEFAULT 0,
                session_rating REAL,
                note TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS bookmarks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_path TEXT NOT NULL,
                time_pos REAL NOT NULL,
                label TEXT NOT NULL DEFAULT '',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS video_reviews (
                video_path TEXT PRIMARY KEY,
                rating REAL,
                short_review TEXT NOT NULL DEFAULT '',
                full_review TEXT NOT NULL DEFAULT '',
                favorite_scenes TEXT NOT NULL DEFAULT '',
                quotes TEXT NOT NULL DEFAULT '',
                feelings TEXT NOT NULL DEFAULT '',
                recommended INTEGER,
                tags TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS screenshots (
                path TEXT PRIMARY KEY,
                video_path TEXT NOT NULL,
                video_title TEXT NOT NULL,
                video_time REAL NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS video_metadata (
                video_path TEXT PRIMARY KEY,
                number TEXT NOT NULL DEFAULT '',
                title TEXT,
                origin_title TEXT,
                cover_path TEXT,
                poster_path TEXT,
                cover_url TEXT,
                plot TEXT,
                actors_json TEXT NOT NULL DEFAULT '[]',
                actors_photo_json TEXT NOT NULL DEFAULT '{}',
                director TEXT,
                studio TEXT,
                publisher TEXT,
                series TEXT,
                genres_json TEXT NOT NULL DEFAULT '[]',
                runtime INTEGER,
                release_date TEXT,
                score REAL,
                preview_pics_json TEXT NOT NULL DEFAULT '[]',
                preview_video TEXT,
                magnet TEXT,
                source TEXT,
                uncensored INTEGER NOT NULL DEFAULT 0,
                url TEXT,
                field_sources_json TEXT NOT NULL DEFAULT '{}',
                scraped_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS favorite_actors (
                name TEXT PRIMARY KEY,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS favorite_series (
                name TEXT PRIMARY KEY,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS series_catalog_items (
                series_name TEXT NOT NULL,
                number TEXT NOT NULL,
                title TEXT,
                cover_path TEXT,
                cover_url TEXT,
                release_date TEXT,
                actors_json TEXT NOT NULL DEFAULT '[]',
                studio TEXT,
                plot TEXT,
                genres_json TEXT NOT NULL DEFAULT '[]',
                preview_pics_json TEXT NOT NULL DEFAULT '[]',
                preview_video TEXT,
                magnet TEXT,
                url TEXT,
                source TEXT,
                detail_loaded INTEGER NOT NULL DEFAULT 0,
                fetched_at INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (series_name, number)
            );

            CREATE TABLE IF NOT EXISTS kv_config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            ",
        )
        .map_err(|e| format!("初始化数据库失败：{e}"))?;

        // Safe additive migrations for existing DBs created by earlier builds (MUST run before indexes!)
        let migrations = [
            "ALTER TABLE videos ADD COLUMN custom_title TEXT",
            "ALTER TABLE videos ADD COLUMN broken INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE videos ADD COLUMN preferred_sid TEXT",
            "ALTER TABLE videos ADD COLUMN preferred_secondary_sid TEXT",
            "ALTER TABLE videos ADD COLUMN preferred_aid TEXT",
            "ALTER TABLE videos ADD COLUMN preferred_sub_delay REAL NOT NULL DEFAULT 0",
            "ALTER TABLE videos ADD COLUMN content_hash TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE videos ADD COLUMN watch_later INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE videos ADD COLUMN virtual_root_id INTEGER",
            "ALTER TABLE videos ADD COLUMN virtual_dir TEXT",
            "ALTER TABLE watch_sessions ADD COLUMN session_rating REAL",
            "ALTER TABLE media_roots ADD COLUMN group_label TEXT NOT NULL DEFAULT ''",
        ];
        for sql in migrations {
            let _ = conn.execute(sql, []);
        }
        // Add play_count column and one-time backfill from existing watch_sessions history
        if conn
            .execute("ALTER TABLE videos ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0", [])
            .is_ok()
        {
            let _ = conn.execute(
                "UPDATE videos SET play_count = COALESCE((
                    SELECT COUNT(*) FROM watch_sessions WHERE watch_sessions.video_path = videos.path
                 ), 0)",
                [],
            );
        }

        conn.execute_batch(
            "
            CREATE INDEX IF NOT EXISTS idx_videos_root ON videos(root_id);
            CREATE INDEX IF NOT EXISTS idx_videos_last_played ON videos(last_played_at);
            CREATE INDEX IF NOT EXISTS idx_playlist_items_order ON playlist_items(playlist_id, sort_order);
            CREATE INDEX IF NOT EXISTS idx_watch_sessions_date ON watch_sessions(watch_date DESC, started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_watch_sessions_video ON watch_sessions(video_path);
            CREATE INDEX IF NOT EXISTS idx_screenshots_video ON screenshots(video_path);
            CREATE INDEX IF NOT EXISTS idx_bookmarks_video ON bookmarks(video_path, time_pos);
            CREATE INDEX IF NOT EXISTS idx_videos_hash ON videos(content_hash);
            CREATE INDEX IF NOT EXISTS idx_video_metadata_number ON video_metadata(number);
            CREATE INDEX IF NOT EXISTS idx_series_catalog_name ON series_catalog_items(series_name);
            ",
        )
        .map_err(|e| format!("初始化数据库索引失败：{e}"))?;

        let mut conn = conn;
        repair_drive_relative_paths(&mut conn).map_err(|e| format!("修复盘符根目录路径失败：{e}"))?;

        let db = Self { conn };
        let _ = db.ensure_watch_later_playlist();
        Ok(db)
    }

    pub fn ensure_watch_later_playlist(&self) -> Result<i64, String> {
        let existing: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM playlists WHERE name = ?1 LIMIT 1",
                params![WATCH_LATER_PLAYLIST],
                |r| r.get(0),
            )
            .ok();
        let pid = if let Some(id) = existing {
            id
        } else {
            self.conn
                .execute(
                    "INSERT INTO playlists (name, created_at) VALUES (?1, ?2)",
                    params![WATCH_LATER_PLAYLIST, now_ts()],
                )
                .map_err(|e| e.to_string())?;
            self.conn.last_insert_rowid()
        };
        // One-way sync any videos.watch_later = 1 into the pinned Watch Later playlist
        let mut stmt = self
            .conn
            .prepare("SELECT path FROM videos WHERE watch_later = 1")
            .map_err(|e| e.to_string())?;
        let flagged: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        if !flagged.is_empty() {
            let _ = self.add_to_playlist(pid, &flagged);
        }
        Ok(pid)
    }

    pub fn load_config(&self) -> AppConfig {
        self.conn
            .query_row("SELECT value FROM kv_config WHERE key = 'app'", [], |r| {
                r.get::<_, String>(0)
            })
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save_config(&self, config: &AppConfig) -> Result<(), String> {
        let json = serde_json::to_string(config).map_err(|e| e.to_string())?;
        self.conn
            .execute(
                "INSERT INTO kv_config (key, value) VALUES ('app', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![json],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_roots(&self) -> Result<Vec<MediaRoot>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, path, enabled, created_at, COALESCE(group_label, '') FROM media_roots ORDER BY created_at ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                let path: String = r.get(2)?;
                let available = is_virtual_root_path(&path) || Path::new(&path).is_dir();
                Ok(MediaRoot {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    available,
                    path,
                    enabled: r.get::<_, i64>(3)? != 0,
                    created_at: r.get(4)?,
                    group_label: r.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// Create a top-level virtual directory category in `目录分类` (not backed by any disk path).
    pub fn create_virtual_root(&self, name: &str) -> Result<MediaRoot, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("虚拟目录名称不能为空".into());
        }
        let ts = now_ts();
        let vpath = format!("virtual://{}", now_nanos());
        self.conn
            .execute(
                "INSERT INTO media_roots (name, path, enabled, created_at, group_label) VALUES (?1, ?2, 1, ?3, '')",
                params![trimmed, vpath, ts],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(MediaRoot {
            id,
            name: trimmed.to_string(),
            path: vpath,
            enabled: true,
            available: true,
            created_at: ts,
            group_label: String::new(),
        })
    }

    pub fn set_root_group_label(&self, root_id: i64, group_label: &str) -> Result<(), String> {
        let trimmed = group_label.trim();
        self.conn
            .execute(
                "UPDATE media_roots SET group_label = ?1 WHERE id = ?2",
                params![trimmed, root_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_root(&self, path: &str, name: Option<&str>) -> Result<MediaRoot, String> {
        let normalized = normalize_root_path(path);
        let path = normalized.as_str();
        let canonical = Path::new(path);
        if !canonical.is_dir() {
            return Err(format!("目录不存在：{path}"));
        }
        let default_name = canonical
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| path.to_string());
        let label = name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&default_name);
        let ts = now_ts();
        self.conn
            .execute(
                "INSERT INTO media_roots (name, path, enabled, created_at) VALUES (?1, ?2, 1, ?3)
                 ON CONFLICT(path) DO UPDATE SET name = excluded.name, enabled = 1",
                params![label, path, ts],
            )
            .map_err(|e| e.to_string())?;
        self.conn
            .query_row(
                "SELECT id, name, path, enabled, created_at, COALESCE(group_label, '') FROM media_roots WHERE path = ?1",
                params![path],
                |r| {
                    Ok(MediaRoot {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        path: r.get(2)?,
                        enabled: r.get::<_, i64>(3)? != 0,
                        available: true,
                        created_at: r.get(4)?,
                        group_label: r.get(5)?,
                    })
                },
            )
            .map_err(|e| e.to_string())
    }

    /// Relocate an entire media root to a new path (e.g. moving an external drive or
    /// migrating across macOS `/Volumes/music` <-> Windows `E:\`), atomically re-binding
    /// all videos, metadata, reviews, watch sessions, bookmarks, playlists, and screenshots.
    pub fn relocate_root(&mut self, root_id: i64, new_root_path: &str) -> Result<usize, String> {
        let new_normalized = normalize_root_path(new_root_path);
        let new_trimmed = new_normalized.as_str();
        if new_trimmed.is_empty() {
            return Err("目标目录路径不能为空".into());
        }
        let old_path: String = self
            .conn
            .query_row(
                "SELECT path FROM media_roots WHERE id = ?1",
                params![root_id],
                |r| r.get(0),
            )
            .map_err(|_| "未找到要重定位的媒体根目录".to_string())?;

        let old_norm = old_path.trim().trim_end_matches(['/', '\\']).replace('\\', "/");
        let is_windows_target =
            new_trimmed.contains('\\') || (new_trimmed.len() >= 2 && new_trimmed.as_bytes()[1] == b':');
        let target_sep = if is_windows_target { "\\" } else { "/" };

        let remap_path = |raw: &str| -> Option<String> {
            let norm = raw.replace('\\', "/");
            if norm == old_norm {
                return Some(new_trimmed.to_string());
            }
            let prefix = format!("{old_norm}/");
            let rel = norm.strip_prefix(&prefix)?;
            let rel_converted = if is_windows_target {
                rel.replace('/', "\\")
            } else {
                rel.to_string()
            };
            Some(join_root(new_trimmed, target_sep, &rel_converted))
        };

        // Collect all videos belonging to this root (including rel_dir & filename for symlink/case-safe fallback)
        let mut stmt = self
            .conn
            .prepare("SELECT path, rel_dir, filename FROM videos WHERE root_id = ?1")
            .map_err(|e| e.to_string())?;
        let old_videos: Vec<(String, String, String)> = stmt
            .query_map(params![root_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        drop(stmt);

        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE media_roots SET path = ?1 WHERE id = ?2",
            params![new_trimmed, root_id],
        )
        .map_err(|e| format!("更新根目录路径失败（可能与已有目录重复）：{e}"))?;

        let mut migrated = 0usize;
        for (old_vp, rel_dir, filename) in old_videos {
            let new_vp = remap_path(&old_vp).unwrap_or_else(|| {
                let rel_clean = rel_dir.trim_matches(['/', '\\']);
                if rel_clean.is_empty() {
                    join_root(new_trimmed, target_sep, &filename)
                } else {
                    let rel_conv = if is_windows_target {
                        rel_clean.replace('/', "\\")
                    } else {
                        rel_clean.replace('\\', "/")
                    };
                    join_root(new_trimmed, target_sep, &format!("{rel_conv}{target_sep}{filename}"))
                }
            });
            if new_vp == old_vp {
                continue;
            }
            tx.execute(
                "UPDATE OR IGNORE videos SET path = ?1 WHERE path = ?2",
                params![new_vp, old_vp],
            )
            .map_err(|e| e.to_string())?;
            let _ = tx.execute(
                "UPDATE OR IGNORE video_metadata SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            let _ = tx.execute(
                "UPDATE OR IGNORE video_reviews SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            let _ = tx.execute(
                "UPDATE watch_sessions SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            let _ = tx.execute(
                "UPDATE bookmarks SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            let _ = tx.execute(
                "UPDATE OR IGNORE playlist_items SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            let _ = tx.execute(
                "UPDATE screenshots SET video_path = ?1 WHERE video_path = ?2",
                params![new_vp, old_vp],
            );
            migrated += 1;
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(migrated)
    }

    pub fn remove_root(&self, root_id: i64) -> Result<(), String> {
        // Restore any videos virtually mapped into this root back to their physical disk location first
        // so deleting a virtual top-level folder never loses or deletes any real videos.
        let _ = self.conn.execute(
            "UPDATE videos SET virtual_root_id = NULL, virtual_dir = NULL WHERE virtual_root_id = ?1",
            params![root_id],
        );
        let _ = self
            .conn
            .execute("DELETE FROM virtual_folders WHERE root_id = ?1", params![root_id]);
        self.conn
            .execute("DELETE FROM media_roots WHERE id = ?1", params![root_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_root_enabled(&self, root_id: i64, enabled: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE media_roots SET enabled = ?1 WHERE id = ?2",
                params![if enabled { 1 } else { 0 }, root_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn rename_root(&self, root_id: i64, name: &str) -> Result<(), String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("名称不能为空".into());
        }
        self.conn
            .execute(
                "UPDATE media_roots SET name = ?1 WHERE id = ?2",
                params![trimmed, root_id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_videos(&self) -> Result<Vec<VideoItem>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT v.path, v.root_id, v.rel_dir, v.filename, v.title, v.custom_title, v.ext,
                        v.file_size, v.modified_at, v.duration, v.width, v.height,
                        v.video_codec, v.audio_codec, v.fps, v.thumb_path, v.probed, v.broken,
                        v.position, v.completed, v.last_played_at, v.play_count, v.favorite,
                        v.subtitle_count, v.added_at,
                        v.preferred_sid, v.preferred_secondary_sid, v.preferred_aid, v.preferred_sub_delay,
                        v.watch_later, v.virtual_root_id, v.virtual_dir
                 FROM videos v
                 JOIN media_roots r ON r.id = v.root_id
                 WHERE r.enabled = 1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], map_video_row).map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_video(&self, path: &str) -> Result<Option<VideoItem>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT path, root_id, rel_dir, filename, title, custom_title, ext,
                        file_size, modified_at, duration, width, height,
                        video_codec, audio_codec, fps, thumb_path, probed, broken,
                        position, completed, last_played_at, play_count, favorite,
                        subtitle_count, added_at,
                        preferred_sid, preferred_secondary_sid, preferred_aid, preferred_sub_delay,
                        watch_later, virtual_root_id, virtual_dir
                 FROM videos WHERE path = ?1",
            )
            .map_err(|e| e.to_string())?;
        match stmt.query_row(params![path], map_video_row) {
            Ok(v) => Ok(Some(v)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn root_fingerprints(&self, root_id: i64) -> Result<HashMap<String, (i64, i64, bool, Option<String>)>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, file_size, modified_at, probed, thumb_path FROM videos WHERE root_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![root_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    (
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, i64>(3)? != 0,
                        r.get::<_, Option<String>>(4)?,
                    ),
                ))
            })
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for row in rows {
            let (k, v) = row.map_err(|e| e.to_string())?;
            map.insert(k, v);
        }
        Ok(map)
    }

    pub fn sync_root_videos(
        &mut self,
        root_id: i64,
        scanned: &[ScannedFile],
        removed_paths: &[String],
    ) -> Result<(usize, usize), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        let ts = now_ts();
        let mut added_count = 0usize;

        // Build map of removed paths -> content_hash so moved/renamed files keep ALL user data (#2)!
        let mut removed_by_hash: HashMap<String, String> = HashMap::new();
        {
            let mut h_stmt = tx
                .prepare("SELECT content_hash FROM videos WHERE path = ?1")
                .map_err(|e| e.to_string())?;
            for old_path in removed_paths {
                if let Ok(h) = h_stmt.query_row(params![old_path], |r| r.get::<_, String>(0)) {
                    if !h.is_empty() {
                        removed_by_hash.entry(h).or_insert_with(|| old_path.clone());
                    }
                }
            }
        }

        let mut migrated_old_paths: std::collections::HashSet<String> = std::collections::HashSet::new();

        {
            let mut exists_stmt = tx
                .prepare("SELECT 1 FROM videos WHERE path = ?1")
                .map_err(|e| e.to_string())?;
            let mut upsert = tx
                .prepare(
                    "INSERT INTO videos (
                        path, root_id, rel_dir, filename, title, ext,
                        file_size, modified_at, subtitle_count, added_at, content_hash
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                     ON CONFLICT(path) DO UPDATE SET
                        root_id = excluded.root_id,
                        rel_dir = excluded.rel_dir,
                        filename = excluded.filename,
                        title = excluded.title,
                        ext = excluded.ext,
                        file_size = excluded.file_size,
                        modified_at = excluded.modified_at,
                        subtitle_count = excluded.subtitle_count,
                        content_hash = CASE WHEN excluded.content_hash != '' THEN excluded.content_hash ELSE videos.content_hash END,
                        probed = CASE
                            WHEN videos.file_size != excluded.file_size OR videos.modified_at != excluded.modified_at
                            THEN 0 ELSE videos.probed END",
                )
                .map_err(|e| e.to_string())?;

            for f in scanned {
                let existed = exists_stmt.exists(params![f.path]).unwrap_or(false);
                if !existed {
                    if let Some(old_path) = (!f.content_hash.is_empty())
                        .then(|| removed_by_hash.remove(&f.content_hash))
                        .flatten()
                    {
                        // Migrate the moved/renamed video row in-place to the new path!
                        tx.execute(
                            "UPDATE videos
                             SET path = ?1, root_id = ?2, rel_dir = ?3, filename = ?4, title = ?5,
                                 ext = ?6, file_size = ?7, modified_at = ?8, subtitle_count = ?9,
                                 content_hash = ?10
                             WHERE path = ?11",
                            params![
                                f.path,
                                root_id,
                                f.rel_dir,
                                f.filename,
                                f.title,
                                f.ext,
                                f.file_size,
                                f.modified_at,
                                f.subtitle_count,
                                f.content_hash,
                                old_path
                            ],
                        )
                        .map_err(|e| e.to_string())?;
                        // Re-bind all dependent user records to the new path
                        let _ = tx.execute(
                            "UPDATE OR IGNORE playlist_items SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        let _ = tx.execute(
                            "UPDATE watch_sessions SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        let _ = tx.execute(
                            "UPDATE OR IGNORE video_reviews SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        let _ = tx.execute(
                            "UPDATE screenshots SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        let _ = tx.execute(
                            "UPDATE bookmarks SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        let _ = tx.execute(
                            "UPDATE OR IGNORE video_metadata SET video_path = ?1 WHERE video_path = ?2",
                            params![f.path, old_path],
                        );
                        migrated_old_paths.insert(old_path);
                        continue;
                    }
                    added_count += 1;
                }
                upsert
                    .execute(params![
                        f.path,
                        root_id,
                        f.rel_dir,
                        f.filename,
                        f.title,
                        f.ext,
                        f.file_size,
                        f.modified_at,
                        f.subtitle_count,
                        ts,
                        f.content_hash
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }
        let mut truly_removed = 0usize;
        {
            let mut del = tx
                .prepare("DELETE FROM videos WHERE path = ?1")
                .map_err(|e| e.to_string())?;
            for path in removed_paths {
                if migrated_old_paths.contains(path) {
                    continue;
                }
                del.execute(params![path]).map_err(|e| e.to_string())?;
                truly_removed += 1;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok((added_count, truly_removed))
    }

    pub fn update_media_probe(
        &self,
        path: &str,
        duration: f64,
        width: i64,
        height: i64,
        video_codec: &str,
        audio_codec: &str,
        fps: f64,
        thumb_path: Option<&str>,
        broken: bool,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos
                 SET duration = CASE WHEN ?2 > 0 THEN ?2 ELSE duration END,
                     width = CASE WHEN ?3 > 0 THEN ?3 ELSE width END,
                     height = CASE WHEN ?4 > 0 THEN ?4 ELSE height END,
                     video_codec = CASE WHEN ?5 != '' THEN ?5 ELSE video_codec END,
                     audio_codec = CASE WHEN ?6 != '' THEN ?6 ELSE audio_codec END,
                     fps = CASE WHEN ?7 > 0 THEN ?7 ELSE fps END,
                     thumb_path = COALESCE(?8, thumb_path),
                     broken = ?9,
                     probed = 1
                 WHERE path = ?1",
                params![
                    path,
                    duration,
                    width,
                    height,
                    video_codec,
                    audio_codec,
                    fps,
                    thumb_path,
                    if broken { 1 } else { 0 }
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_playback_progress(&self, path: &str, position: f64, duration: f64) -> Result<(), String> {
        let completed = duration > 10.0 && (position / duration) >= 0.92;
        let ts = now_ts();
        self.conn
            .execute(
                "UPDATE videos
                 SET position = ?2,
                     duration = CASE WHEN ?3 > 0 THEN ?3 ELSE duration END,
                     completed = CASE WHEN ?4 = 1 THEN 1 ELSE completed END,
                     last_played_at = ?5
                 WHERE path = ?1",
                params![path, position.max(0.0), duration, if completed { 1 } else { 0 }, ts],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_manual_progress(&self, path: &str, position: f64) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos
                 SET position = ?2,
                     completed = CASE WHEN duration > 10 AND (?2 / duration) >= 0.95 THEN 1 ELSE 0 END,
                     last_played_at = COALESCE(last_played_at, ?3)
                 WHERE path = ?1",
                params![path, position.max(0.0), now_ts()],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_track_prefs(
        &self,
        path: &str,
        sid: Option<&str>,
        secondary_sid: Option<&str>,
        aid: Option<&str>,
        sub_delay: Option<f64>,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos
                 SET preferred_sid = COALESCE(?2, preferred_sid),
                     preferred_secondary_sid = COALESCE(?3, preferred_secondary_sid),
                     preferred_aid = COALESCE(?4, preferred_aid),
                     preferred_sub_delay = COALESCE(?5, preferred_sub_delay)
                 WHERE path = ?1",
                params![path, sid, secondary_sid, aid, sub_delay],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_custom_title(&self, path: &str, custom_title: Option<&str>) -> Result<(), String> {
        let cleaned = custom_title.map(str::trim).filter(|s| !s.is_empty());
        self.conn
            .execute(
                "UPDATE videos SET custom_title = ?2 WHERE path = ?1",
                params![path, cleaned],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn increment_play_count(&self, path: &str) -> Result<Option<VideoItem>, String> {
        self.conn
            .execute(
                "UPDATE videos SET play_count = play_count + 1, last_played_at = ?2 WHERE path = ?1",
                params![path, now_ts()],
            )
            .map_err(|e| e.to_string())?;
        self.get_video(path)
    }

    pub fn set_favorite(&self, path: &str, favorite: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos SET favorite = ?2 WHERE path = ?1",
                params![path, if favorite { 1 } else { 0 }],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_watch_later(&self, path: &str, watch_later: bool) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos SET watch_later = ?2 WHERE path = ?1",
                params![path, if watch_later { 1 } else { 0 }],
            )
            .map_err(|e| e.to_string())?;
        if let Ok(pid) = self.ensure_watch_later_playlist() {
            if watch_later {
                let _ = self.add_to_playlist(pid, &[path.to_string()]);
            } else {
                let _ = self.remove_from_playlist(pid, path);
            }
        }
        Ok(())
    }

    pub fn clear_watch_later_completed(&self) -> Result<usize, String> {
        let pid = self.ensure_watch_later_playlist()?;
        let mut stmt = self
            .conn
            .prepare(
                "SELECT pi.video_path
                 FROM playlist_items pi
                 JOIN videos v ON v.path = pi.video_path
                 WHERE pi.playlist_id = ?1 AND v.completed = 1",
            )
            .map_err(|e| e.to_string())?;
        let done_paths: Vec<String> = stmt
            .query_map(params![pid], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        for p in &done_paths {
            let _ = self.remove_from_playlist(pid, p);
            let _ = self
                .conn
                .execute("UPDATE videos SET watch_later = 0 WHERE path = ?1", params![p]);
        }
        Ok(done_paths.len())
    }

    // ---------- Virtual Folder Mapping (no disk modifications) ----------

    pub fn list_virtual_folders(&self) -> Result<Vec<VirtualFolder>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT vf.root_id, vf.rel_dir, vf.created_at
                 FROM virtual_folders vf
                 JOIN media_roots r ON r.id = vf.root_id
                 WHERE r.enabled = 1
                 ORDER BY vf.rel_dir ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(VirtualFolder {
                    root_id: r.get(0)?,
                    rel_dir: r.get(1)?,
                    created_at: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn create_virtual_folder(&self, root_id: i64, rel_dir: &str) -> Result<(), String> {
        let clean = normalize_virtual_dir(rel_dir);
        if clean.is_empty() {
            return Err("虚拟目录名称不能为空".into());
        }
        self.conn
            .execute(
                "INSERT OR IGNORE INTO virtual_folders (root_id, rel_dir, created_at) VALUES (?1, ?2, ?3)",
                params![root_id, clean, now_ts()],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_virtual_folder(&self, root_id: i64, rel_dir: &str) -> Result<(), String> {
        let clean = normalize_virtual_dir(rel_dir);
        if clean.is_empty() {
            return Ok(());
        }
        let prefix = format!("{clean}/%");
        self.conn
            .execute(
                "DELETE FROM virtual_folders WHERE root_id = ?1 AND (rel_dir = ?2 OR rel_dir LIKE ?3)",
                params![root_id, clean, prefix],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn move_videos_virtual(
        &self,
        paths: &[String],
        target_root_id: i64,
        target_rel_dir: &str,
    ) -> Result<usize, String> {
        let clean_dir = normalize_virtual_dir(target_rel_dir);
        if !clean_dir.is_empty() {
            let _ = self.create_virtual_folder(target_root_id, &clean_dir);
        }
        let mut moved = 0usize;
        for p in paths {
            // If moving back to the video's exact physical disk root & rel_dir, clear virtual overrides
            let physical: Option<(i64, String)> = self
                .conn
                .query_row(
                    "SELECT root_id, rel_dir FROM videos WHERE path = ?1",
                    params![p],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let is_original = physical
                .as_ref()
                .is_some_and(|(rid, rdir)| *rid == target_root_id && rdir == &clean_dir);
            let changed = if is_original {
                self.conn.execute(
                    "UPDATE videos SET virtual_root_id = NULL, virtual_dir = NULL WHERE path = ?1",
                    params![p],
                )
            } else {
                self.conn.execute(
                    "UPDATE videos SET virtual_root_id = ?2, virtual_dir = ?3 WHERE path = ?1",
                    params![p, target_root_id, clean_dir],
                )
            }
            .map_err(|e| e.to_string())?;
            if changed > 0 {
                moved += 1;
            }
        }
        Ok(moved)
    }

    pub fn reset_videos_virtual(&self, paths: &[String]) -> Result<usize, String> {
        let mut reset = 0usize;
        for p in paths {
            let n = self
                .conn
                .execute(
                    "UPDATE videos SET virtual_root_id = NULL, virtual_dir = NULL WHERE path = ?1",
                    params![p],
                )
                .map_err(|e| e.to_string())?;
            if n > 0 {
                reset += 1;
            }
        }
        Ok(reset)
    }

    /// Virtually move or rename an entire folder subtree (`src_root_id:src_rel_dir`) — including
    /// moving an entire top-level root's contents when `src_rel_dir` is empty — to
    /// `dst_root_id:dst_rel_dir` without modifying any files on disk.
    pub fn move_folder_virtual(
        &mut self,
        src_root_id: i64,
        src_rel_dir: &str,
        dst_root_id: i64,
        dst_rel_dir: &str,
    ) -> Result<usize, String> {
        let src = normalize_virtual_dir(src_rel_dir);
        let dst = normalize_virtual_dir(dst_rel_dir);
        if src.is_empty() {
            if src_root_id == dst_root_id {
                return Err("目标目录不能是当前目录自身".into());
            }
        } else if src_root_id == dst_root_id && (dst == src || dst.starts_with(&format!("{src}/"))) {
            return Err("目标目录不能是当前目录或其子目录".into());
        }

        let src_is_virtual_root = src.is_empty()
            && self
                .conn
                .query_row(
                    "SELECT path FROM media_roots WHERE id = ?1",
                    params![src_root_id],
                    |r| r.get::<_, String>(0),
                )
                .map(|p| is_virtual_root_path(&p))
                .unwrap_or(false);

        let videos = self.list_videos()?;
        let vfolders = self.list_virtual_folders()?;
        let src_prefix = format!("{src}/");

        let remap_rel = |eff_dir: &str| -> Option<String> {
            if src.is_empty() {
                if eff_dir.is_empty() {
                    Some(dst.clone())
                } else if dst.is_empty() {
                    Some(eff_dir.to_string())
                } else {
                    Some(format!("{dst}/{eff_dir}"))
                }
            } else if eff_dir == src {
                Some(dst.clone())
            } else if let Some(rest) = eff_dir.strip_prefix(&src_prefix) {
                if dst.is_empty() {
                    Some(rest.to_string())
                } else {
                    Some(format!("{dst}/{rest}"))
                }
            } else {
                None
            }
        };

        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        if !dst.is_empty() {
            let _ = tx.execute(
                "INSERT OR IGNORE INTO virtual_folders (root_id, rel_dir, created_at) VALUES (?1, ?2, ?3)",
                params![dst_root_id, dst, now_ts()],
            );
        }

        // Remap virtual folder placeholders
        for vf in vfolders {
            if vf.root_id != src_root_id {
                continue;
            }
            if let Some(new_rel) = remap_rel(&vf.rel_dir) {
                let _ = tx.execute(
                    "DELETE FROM virtual_folders WHERE root_id = ?1 AND rel_dir = ?2",
                    params![vf.root_id, vf.rel_dir],
                );
                if !new_rel.is_empty() {
                    let _ = tx.execute(
                        "INSERT OR IGNORE INTO virtual_folders (root_id, rel_dir, created_at) VALUES (?1, ?2, ?3)",
                        params![dst_root_id, new_rel, vf.created_at],
                    );
                }
            }
        }

        // Remap all videos whose effective folder is under src_root_id:src
        let mut moved = 0usize;
        for v in videos {
            let eff_root = v.virtual_root_id.unwrap_or(v.root_id);
            let eff_dir = v.virtual_dir.as_deref().unwrap_or(v.rel_dir.as_str());
            if eff_root != src_root_id {
                continue;
            }
            if let Some(new_rel) = remap_rel(eff_dir) {
                if dst_root_id == v.root_id && new_rel == v.rel_dir {
                    tx.execute(
                        "UPDATE videos SET virtual_root_id = NULL, virtual_dir = NULL WHERE path = ?1",
                        params![v.path],
                    )
                    .map_err(|e| e.to_string())?;
                } else {
                    tx.execute(
                        "UPDATE videos SET virtual_root_id = ?2, virtual_dir = ?3 WHERE path = ?1",
                        params![v.path, dst_root_id, new_rel],
                    )
                    .map_err(|e| e.to_string())?;
                }
                moved += 1;
            }
        }

        // If moving an entire virtual top-level folder into another folder, remove the now-empty old virtual root
        if src_is_virtual_root {
            let _ = tx.execute(
                "DELETE FROM virtual_folders WHERE root_id = ?1",
                params![src_root_id],
            );
            let _ = tx.execute("DELETE FROM media_roots WHERE id = ?1", params![src_root_id]);
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(moved)
    }

    pub fn set_completed(&self, path: &str, completed: bool) -> Result<(), String> {
        if completed {
            self.conn
                .execute("UPDATE videos SET completed = 1 WHERE path = ?1", params![path])
                .map_err(|e| e.to_string())?;
        } else {
            self.conn
                .execute(
                    "UPDATE videos SET completed = 0, position = 0 WHERE path = ?1",
                    params![path],
                )
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn clear_history(&self) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos SET last_played_at = NULL, position = 0, completed = 0",
                [],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn reset_probe(&self, path: &str) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos SET probed = 0, thumb_path = NULL, broken = 0 WHERE path = ?1",
                params![path],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn reset_all_thumbnails(&self) -> Result<(), String> {
        self.conn
            .execute("UPDATE videos SET probed = 0, thumb_path = NULL", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_video(&self, path: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM playlist_items WHERE video_path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        self.conn
            .execute("DELETE FROM videos WHERE path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- Playlists ----------

    pub fn list_playlists(&self) -> Result<Vec<Playlist>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, name, created_at FROM playlists
                 ORDER BY CASE WHEN name = ?1 THEN 0 ELSE 1 END, created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let mut item_stmt = self
            .conn
            .prepare(
                "SELECT video_path FROM playlist_items WHERE playlist_id = ?1 ORDER BY sort_order ASC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![WATCH_LATER_PLAYLIST], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?))
            })
            .map_err(|e| e.to_string())?;

        let mut out = Vec::new();
        for row in rows {
            let (id, name, created_at) = row.map_err(|e| e.to_string())?;
            let items: Vec<String> = item_stmt
                .query_map(params![id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?
                .filter_map(Result::ok)
                .collect();
            out.push(Playlist {
                id,
                name,
                created_at,
                item_paths: items,
            });
        }
        Ok(out)
    }

    fn is_watch_later_playlist(&self, id: i64) -> bool {
        self.conn
            .query_row("SELECT name FROM playlists WHERE id = ?1", params![id], |r| {
                r.get::<_, String>(0)
            })
            .map(|n| n == WATCH_LATER_PLAYLIST)
            .unwrap_or(false)
    }

    pub fn create_playlist(&self, name: &str) -> Result<Playlist, String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("播放列表名称不能为空".into());
        }
        if trimmed == WATCH_LATER_PLAYLIST {
            return Err("「稍后再看」是内置系统播放列表，已自动置顶".into());
        }
        let ts = now_ts();
        self.conn
            .execute(
                "INSERT INTO playlists (name, created_at) VALUES (?1, ?2)",
                params![trimmed, ts],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(Playlist {
            id,
            name: trimmed.to_string(),
            created_at: ts,
            item_paths: Vec::new(),
        })
    }

    pub fn rename_playlist(&self, id: i64, name: &str) -> Result<(), String> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("播放列表名称不能为空".into());
        }
        if self.is_watch_later_playlist(id) {
            return Err("内置播放列表「稍后再看」不支持重命名".into());
        }
        if trimmed == WATCH_LATER_PLAYLIST {
            return Err("该名称为内置播放列表保留名称".into());
        }
        self.conn
            .execute("UPDATE playlists SET name = ?1 WHERE id = ?2", params![trimmed, id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_playlist(&self, id: i64) -> Result<(), String> {
        if self.is_watch_later_playlist(id) {
            return Err("内置播放列表「稍后再看」不可删除".into());
        }
        self.conn
            .execute("DELETE FROM playlists WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_to_playlist(&self, playlist_id: i64, paths: &[String]) -> Result<(), String> {
        let is_wl = self.is_watch_later_playlist(playlist_id);
        let max_order: i64 = self
            .conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) FROM playlist_items WHERE playlist_id = ?1",
                params![playlist_id],
                |r| r.get(0),
            )
            .unwrap_or(-1);
        let mut order = max_order + 1;
        for path in paths {
            self.conn
                .execute(
                    "INSERT OR IGNORE INTO playlist_items (playlist_id, video_path, sort_order) VALUES (?1, ?2, ?3)",
                    params![playlist_id, path, order],
                )
                .map_err(|e| e.to_string())?;
            if is_wl {
                let _ = self.conn.execute(
                    "UPDATE videos SET watch_later = 1 WHERE path = ?1",
                    params![path],
                );
            }
            order += 1;
        }
        Ok(())
    }

    pub fn remove_from_playlist(&self, playlist_id: i64, video_path: &str) -> Result<(), String> {
        let is_wl = self.is_watch_later_playlist(playlist_id);
        self.conn
            .execute(
                "DELETE FROM playlist_items WHERE playlist_id = ?1 AND video_path = ?2",
                params![playlist_id, video_path],
            )
            .map_err(|e| e.to_string())?;
        if is_wl {
            let _ = self.conn.execute(
                "UPDATE videos SET watch_later = 0 WHERE path = ?1",
                params![video_path],
            );
        }
        Ok(())
    }

    pub fn reorder_playlist(&mut self, playlist_id: i64, ordered_paths: &[String]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt = tx
                .prepare("UPDATE playlist_items SET sort_order = ?1 WHERE playlist_id = ?2 AND video_path = ?3")
                .map_err(|e| e.to_string())?;
            for (idx, path) in ordered_paths.iter().enumerate() {
                stmt.execute(params![idx as i64, playlist_id, path])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    // ---------- Watch Diary (Watch Sessions) ----------

    pub fn list_watch_sessions(&self) -> Result<Vec<WatchSession>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT id, video_path, video_title, category, watch_date, started_at, ended_at,
                        watched_seconds, start_pos, end_pos, video_duration, completed,
                        is_rewatch, is_manual, session_rating, note
                 FROM watch_sessions
                 ORDER BY watch_date DESC, started_at DESC, id DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_session_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn start_watch_session(
        &self,
        video_path: &str,
        video_title: &str,
        category: &str,
        watch_date: &str,
        start_pos: f64,
        video_duration: f64,
    ) -> Result<WatchSession, String> {
        let prev_count: i64 = self
            .conn
            .query_row(
                "SELECT COUNT(*) FROM watch_sessions WHERE video_path = ?1 AND (completed = 1 OR watched_seconds >= 30)",
                params![video_path],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let was_completed: bool = self
            .conn
            .query_row(
                "SELECT completed FROM videos WHERE path = ?1",
                params![video_path],
                |r| r.get::<_, i64>(0),
            )
            .map(|c| c != 0)
            .unwrap_or(false);
        let is_rewatch = prev_count > 0 || was_completed;
        let ts = now_ts();

        self.conn
            .execute(
                "INSERT INTO watch_sessions (
                    video_path, video_title, category, watch_date, started_at, ended_at,
                    watched_seconds, start_pos, end_pos, video_duration, completed, is_rewatch, is_manual, note
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?5, 0, ?6, ?6, ?7, 0, ?8, 0, '')",
                params![
                    video_path,
                    video_title,
                    category,
                    watch_date,
                    ts,
                    start_pos.max(0.0),
                    video_duration.max(0.0),
                    if is_rewatch { 1 } else { 0 }
                ],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(WatchSession {
            id,
            video_path: video_path.to_string(),
            video_title: video_title.to_string(),
            category: category.to_string(),
            watch_date: watch_date.to_string(),
            started_at: ts,
            ended_at: ts,
            watched_seconds: 0.0,
            start_pos: start_pos.max(0.0),
            end_pos: start_pos.max(0.0),
            video_duration: video_duration.max(0.0),
            completed: false,
            is_rewatch,
            is_manual: false,
            session_rating: None,
            note: String::new(),
        })
    }

    pub fn update_watch_session(
        &self,
        session_id: i64,
        watched_seconds: f64,
        end_pos: f64,
        video_duration: f64,
        completed: bool,
    ) -> Result<(), String> {
        let ts = now_ts();
        self.conn
            .execute(
                "UPDATE watch_sessions
                 SET ended_at = ?2,
                     watched_seconds = MAX(watched_seconds, ?3),
                     end_pos = ?4,
                     video_duration = CASE WHEN ?5 > 0 THEN ?5 ELSE video_duration END,
                     completed = CASE WHEN ?6 = 1 THEN 1 ELSE completed END
                 WHERE id = ?1",
                params![
                    session_id,
                    ts,
                    watched_seconds.max(0.0),
                    end_pos.max(0.0),
                    video_duration.max(0.0),
                    if completed { 1 } else { 0 }
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_manual_watch_session(
        &self,
        video_path: &str,
        video_title: &str,
        category: &str,
        watch_date: &str,
        started_at: i64,
        ended_at: i64,
        watched_seconds: f64,
        video_duration: f64,
        completed: bool,
        is_rewatch: bool,
        session_rating: Option<f64>,
        note: &str,
    ) -> Result<WatchSession, String> {
        let clean_rating = session_rating.map(|r| ((r.clamp(0.5, 5.0) * 2.0).round()) / 2.0);
        self.conn
            .execute(
                "INSERT INTO watch_sessions (
                    video_path, video_title, category, watch_date, started_at, ended_at,
                    watched_seconds, start_pos, end_pos, video_duration, completed, is_rewatch, is_manual, session_rating, note
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11, 1, ?12, ?13)",
                params![
                    video_path,
                    video_title,
                    category,
                    watch_date,
                    started_at,
                    ended_at.max(started_at),
                    watched_seconds.max(0.0),
                    if completed { video_duration } else { watched_seconds },
                    video_duration.max(0.0),
                    if completed { 1 } else { 0 },
                    if is_rewatch { 1 } else { 0 },
                    clean_rating,
                    note.trim(),
                ],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(WatchSession {
            id,
            video_path: video_path.to_string(),
            video_title: video_title.to_string(),
            category: category.to_string(),
            watch_date: watch_date.to_string(),
            started_at,
            ended_at: ended_at.max(started_at),
            watched_seconds: watched_seconds.max(0.0),
            start_pos: 0.0,
            end_pos: if completed { video_duration } else { watched_seconds },
            video_duration: video_duration.max(0.0),
            completed,
            is_rewatch,
            is_manual: true,
            session_rating: clean_rating,
            note: note.trim().to_string(),
        })
    }

    pub fn edit_watch_session(
        &self,
        id: i64,
        watch_date: &str,
        watched_seconds: f64,
        completed: bool,
        is_rewatch: bool,
        session_rating: Option<f64>,
        note: &str,
    ) -> Result<(), String> {
        let clean_rating = session_rating.map(|r| ((r.clamp(0.5, 5.0) * 2.0).round()) / 2.0);
        self.conn
            .execute(
                "UPDATE watch_sessions
                 SET watch_date = ?2,
                     watched_seconds = ?3,
                     completed = ?4,
                     is_rewatch = ?5,
                     session_rating = ?6,
                     note = ?7
                 WHERE id = ?1",
                params![
                    id,
                    watch_date,
                    watched_seconds.max(0.0),
                    if completed { 1 } else { 0 },
                    if is_rewatch { 1 } else { 0 },
                    clean_rating,
                    note.trim()
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_watch_session(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM watch_sessions WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- Ratings & Reviews ----------

    pub fn list_reviews(&self) -> Result<Vec<VideoReview>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT video_path, rating, short_review, full_review, favorite_scenes,
                        quotes, feelings, recommended, tags, updated_at
                 FROM video_reviews
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_review_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn upsert_review(&self, review: &VideoReview) -> Result<VideoReview, String> {
        let ts = now_ts();
        let rating = review
            .rating
            .map(|r| ((r.clamp(0.5, 5.0) * 2.0).round()) / 2.0);
        let rec_int = review.recommended.map(|b| if b { 1i64 } else { 0i64 });
        self.conn
            .execute(
                "INSERT INTO video_reviews (
                    video_path, rating, short_review, full_review, favorite_scenes,
                    quotes, feelings, recommended, tags, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(video_path) DO UPDATE SET
                    rating = excluded.rating,
                    short_review = excluded.short_review,
                    full_review = excluded.full_review,
                    favorite_scenes = excluded.favorite_scenes,
                    quotes = excluded.quotes,
                    feelings = excluded.feelings,
                    recommended = excluded.recommended,
                    tags = excluded.tags,
                    updated_at = excluded.updated_at",
                params![
                    review.video_path,
                    rating,
                    review.short_review.trim(),
                    review.full_review.trim(),
                    review.favorite_scenes.trim(),
                    review.quotes.trim(),
                    review.feelings.trim(),
                    rec_int,
                    review.tags.trim(),
                    ts
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(VideoReview {
            video_path: review.video_path.clone(),
            rating,
            short_review: review.short_review.trim().to_string(),
            full_review: review.full_review.trim().to_string(),
            favorite_scenes: review.favorite_scenes.trim().to_string(),
            quotes: review.quotes.trim().to_string(),
            feelings: review.feelings.trim().to_string(),
            recommended: review.recommended,
            tags: review.tags.trim().to_string(),
            updated_at: ts,
        })
    }

    pub fn delete_review(&self, video_path: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM video_reviews WHERE video_path = ?1", params![video_path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- Screenshots Metadata ----------

    pub fn record_screenshot(
        &self,
        path: &str,
        video_path: &str,
        video_title: &str,
        video_time: f64,
    ) -> Result<(), String> {
        self.conn
            .execute(
                "INSERT INTO screenshots (path, video_path, video_title, video_time, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(path) DO UPDATE SET
                    video_path = excluded.video_path,
                    video_title = excluded.video_title,
                    video_time = excluded.video_time",
                params![path, video_path, video_title, video_time.max(0.0), now_ts()],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_screenshot_records(&self) -> Result<HashMap<String, ScreenshotRecord>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT path, video_path, video_title, video_time, created_at FROM screenshots")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ScreenshotRecord {
                    path: r.get(0)?,
                    video_path: r.get(1)?,
                    video_title: r.get(2)?,
                    video_time: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        for row in rows {
            let rec = row.map_err(|e| e.to_string())?;
            map.insert(rec.path.clone(), rec);
        }
        Ok(map)
    }

    pub fn delete_screenshot_record(&self, path: &str) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM screenshots WHERE path = ?1", params![path])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- Video Bookmarks (#8) ----------

    pub fn list_bookmarks(&self, video_path: Option<&str>) -> Result<Vec<VideoBookmark>, String> {
        let mut out = Vec::new();
        if let Some(vp) = video_path {
            let mut stmt = self
                .conn
                .prepare("SELECT id, video_path, time_pos, label, created_at FROM bookmarks WHERE video_path = ?1 ORDER BY time_pos ASC")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![vp], map_bookmark_row)
                .map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else {
            let mut stmt = self
                .conn
                .prepare("SELECT id, video_path, time_pos, label, created_at FROM bookmarks ORDER BY created_at DESC")
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], map_bookmark_row).map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        }
        Ok(out)
    }

    pub fn add_bookmark(&self, video_path: &str, time_pos: f64, label: &str) -> Result<VideoBookmark, String> {
        let ts = now_ts();
        let trimmed = label.trim();
        self.conn
            .execute(
                "INSERT INTO bookmarks (video_path, time_pos, label, created_at) VALUES (?1, ?2, ?3, ?4)",
                params![video_path, time_pos.max(0.0), trimmed, ts],
            )
            .map_err(|e| e.to_string())?;
        Ok(VideoBookmark {
            id: self.conn.last_insert_rowid(),
            video_path: video_path.to_string(),
            time_pos: time_pos.max(0.0),
            label: trimmed.to_string(),
            created_at: ts,
        })
    }

    pub fn delete_bookmark(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM bookmarks WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ---------- Data Backup, Restore & Export (#16) ----------

    pub fn checkpoint_wal(&self) {
        let _ = self.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    }

    /// Re-bind portable asset paths (`covers/`, `actors/`, `thumbs/`, `screenshots/`)
    /// to the current machine's `app_data_dir` when migrating across computers or usernames.
    pub fn relocate_portable_paths(&mut self, app_data_dir: &Path) -> Result<usize, String> {
        let mut updated = 0usize;

        let resolve_in_subdir = |raw: &str, allowed_subdirs: &[&str]| -> Option<String> {
            let trimmed = raw.trim();
            if trimmed.is_empty()
                || trimmed.starts_with("http://")
                || trimmed.starts_with("https://")
            {
                return None;
            }
            let norm = trimmed.replace('\\', "/");
            // Already located inside current app_data_dir and exists
            if Path::new(trimmed).starts_with(app_data_dir) && Path::new(trimmed).is_file() {
                return None;
            }
            let file_name = norm.rsplit('/').next()?.trim();
            if file_name.is_empty() {
                return None;
            }
            for sub in allowed_subdirs {
                let marker = format!("/{sub}/");
                if norm.contains(&marker) || !Path::new(trimmed).is_file() {
                    let candidate = app_data_dir.join(sub).join(file_name);
                    if candidate.is_file() {
                        let cand_str = candidate.to_string_lossy().into_owned();
                        if cand_str != trimmed {
                            return Some(cand_str);
                        }
                    }
                }
            }
            None
        };

        // 1. Relocate videos.thumb_path
        let videos = self.list_videos()?;
        for v in videos {
            if let Some(ref tp) = v.thumb_path {
                if let Some(new_path) = resolve_in_subdir(tp, &["covers", "thumbs"]) {
                    let _ = self.set_video_thumb(&v.path, Some(&new_path));
                    updated += 1;
                }
            }
        }

        // 2. Relocate video_metadata (cover_path, poster_path, actors_photo)
        let metas = self.list_metadata()?;
        for mut m in metas {
            let mut changed = false;
            if let Some(ref cp) = m.cover_path {
                if let Some(new_cp) = resolve_in_subdir(cp, &["covers"]) {
                    m.cover_path = Some(new_cp);
                    changed = true;
                }
            }
            if let Some(ref pp) = m.poster_path {
                if let Some(new_pp) = resolve_in_subdir(pp, &["covers"]) {
                    m.poster_path = Some(new_pp);
                    changed = true;
                }
            }
            let mut new_photos = m.actors_photo.clone();
            for (actor, raw_photo) in &m.actors_photo {
                if let Some(relocated) = resolve_in_subdir(raw_photo, &["actors"]) {
                    new_photos.insert(actor.clone(), relocated);
                    changed = true;
                }
            }
            let mut new_previews = m.preview_pics.clone();
            for pic in &mut new_previews {
                if let Some(relocated) = resolve_in_subdir(pic, &["previews"]) {
                    *pic = relocated;
                    changed = true;
                }
            }
            if changed {
                m.actors_photo = new_photos;
                m.preview_pics = new_previews;
                let _ = self.upsert_metadata_with_mode(&m, true);
                updated += 1;
            }
        }

        // 3. Relocate screenshots.path
        let shots: Vec<ScreenshotRecord> = self
            .list_screenshot_records()?
            .into_values()
            .collect();
        for s in shots {
            if let Some(new_path) = resolve_in_subdir(&s.path, &["screenshots"]) {
                let _ = self.conn.execute(
                    "UPDATE OR IGNORE screenshots SET path = ?1 WHERE path = ?2",
                    params![new_path, s.path],
                );
                updated += 1;
            }
        }

        // 4. Relocate series_catalog_items (cover_path, preview_pics)
        let catalog_items = self.list_series_catalog(None)?;
        for mut item in catalog_items {
            let mut changed = false;
            if let Some(ref cp) = item.cover_path {
                if let Some(new_cp) = resolve_in_subdir(cp, &["covers"]) {
                    item.cover_path = Some(new_cp);
                    changed = true;
                }
            }
            for pic in &mut item.preview_pics {
                if let Some(new_p) = resolve_in_subdir(pic, &["previews"]) {
                    *pic = new_p;
                    changed = true;
                }
            }
            if changed {
                let pics_json = serde_json::to_string(&item.preview_pics).unwrap_or_else(|_| "[]".into());
                let _ = self.conn.execute(
                    "UPDATE series_catalog_items SET cover_path = ?1, preview_pics_json = ?2
                     WHERE series_name = ?3 AND number = ?4",
                    params![item.cover_path, pics_json, item.series_name, item.number],
                );
                updated += 1;
            }
        }

        Ok(updated)
    }

    pub fn list_favorite_actors(&self) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT name FROM favorite_actors ORDER BY created_at DESC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn toggle_favorite_actor(&self, name: &str, favorite: bool) -> Result<Vec<String>, String> {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            if favorite {
                self.conn
                    .execute(
                        "INSERT OR IGNORE INTO favorite_actors (name, created_at) VALUES (?1, ?2)",
                        params![trimmed, now_ts()],
                    )
                    .map_err(|e| e.to_string())?;
            } else {
                self.conn
                    .execute(
                        "DELETE FROM favorite_actors WHERE name = ?1",
                        params![trimmed],
                    )
                    .map_err(|e| e.to_string())?;
            }
        }
        self.list_favorite_actors()
    }

    pub fn list_favorite_series(&self) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT name FROM favorite_series ORDER BY created_at DESC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn toggle_favorite_series(&self, name: &str, favorite: bool) -> Result<Vec<String>, String> {
        let trimmed = name.trim();
        if !trimmed.is_empty() {
            if favorite {
                self.conn
                    .execute(
                        "INSERT OR IGNORE INTO favorite_series (name, created_at) VALUES (?1, ?2)",
                        params![trimmed, now_ts()],
                    )
                    .map_err(|e| e.to_string())?;
            } else {
                self.conn
                    .execute(
                        "DELETE FROM favorite_series WHERE name = ?1",
                        params![trimmed],
                    )
                    .map_err(|e| e.to_string())?;
            }
        }
        self.list_favorite_series()
    }

    pub fn list_series_catalog(&self, series_name: Option<&str>) -> Result<Vec<SeriesCatalogItem>, String> {
        let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<SeriesCatalogItem> {
            let actors_str: String = r.get(6)?;
            let genres_str: String = r.get(9)?;
            let pics_str: String = r.get(10)?;
            Ok(SeriesCatalogItem {
                series_name: r.get(0)?,
                number: r.get(1)?,
                title: r.get(2)?,
                cover_path: r.get(3)?,
                cover_url: r.get(4)?,
                release_date: r.get(5)?,
                actors: serde_json::from_str(&actors_str).unwrap_or_default(),
                studio: r.get(7)?,
                plot: r.get(8)?,
                genres: serde_json::from_str(&genres_str).unwrap_or_default(),
                preview_pics: serde_json::from_str(&pics_str).unwrap_or_default(),
                preview_video: r.get(11)?,
                magnet: r.get(12)?,
                url: r.get(13)?,
                source: r.get(14)?,
                detail_loaded: r.get::<_, i64>(15)? != 0,
                fetched_at: r.get(16)?,
            })
        };

        let mut out = Vec::new();
        if let Some(name) = series_name.map(str::trim).filter(|s| !s.is_empty()) {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT series_name, number, title, cover_path, cover_url, release_date,
                            actors_json, studio, plot, genres_json, preview_pics_json,
                            preview_video, magnet, url, source, detail_loaded, fetched_at
                     FROM series_catalog_items
                     WHERE series_name = ?1
                     ORDER BY COALESCE(release_date, '') DESC, number DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map(params![name], map_row).map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        } else {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT series_name, number, title, cover_path, cover_url, release_date,
                            actors_json, studio, plot, genres_json, preview_pics_json,
                            preview_video, magnet, url, source, detail_loaded, fetched_at
                     FROM series_catalog_items
                     ORDER BY series_name ASC, COALESCE(release_date, '') DESC, number DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt.query_map([], map_row).map_err(|e| e.to_string())?;
            for r in rows {
                out.push(r.map_err(|e| e.to_string())?);
            }
        }
        Ok(out)
    }

    pub fn upsert_series_catalog_items(
        &mut self,
        series_name: &str,
        items: &[SeriesCatalogItem],
    ) -> Result<Vec<SeriesCatalogItem>, String> {
        let sname = series_name.trim();
        if sname.is_empty() {
            return Err("系列名称不能为空".into());
        }
        let ts = now_ts();
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO series_catalog_items (
                        series_name, number, title, cover_path, cover_url, release_date,
                        actors_json, studio, plot, genres_json, preview_pics_json,
                        preview_video, magnet, url, source, detail_loaded, fetched_at
                     ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
                     ON CONFLICT(series_name, number) DO UPDATE SET
                        title = COALESCE(NULLIF(excluded.title, ''), series_catalog_items.title),
                        cover_path = COALESCE(NULLIF(excluded.cover_path, ''), series_catalog_items.cover_path),
                        cover_url = COALESCE(NULLIF(excluded.cover_url, ''), series_catalog_items.cover_url),
                        release_date = COALESCE(NULLIF(excluded.release_date, ''), series_catalog_items.release_date),
                        actors_json = CASE WHEN excluded.actors_json != '[]' THEN excluded.actors_json ELSE series_catalog_items.actors_json END,
                        studio = COALESCE(NULLIF(excluded.studio, ''), series_catalog_items.studio),
                        plot = COALESCE(NULLIF(excluded.plot, ''), series_catalog_items.plot),
                        genres_json = CASE WHEN excluded.genres_json != '[]' THEN excluded.genres_json ELSE series_catalog_items.genres_json END,
                        preview_pics_json = CASE WHEN excluded.preview_pics_json != '[]' THEN excluded.preview_pics_json ELSE series_catalog_items.preview_pics_json END,
                        preview_video = COALESCE(NULLIF(excluded.preview_video, ''), series_catalog_items.preview_video),
                        magnet = COALESCE(NULLIF(excluded.magnet, ''), series_catalog_items.magnet),
                        url = COALESCE(NULLIF(excluded.url, ''), series_catalog_items.url),
                        source = COALESCE(NULLIF(excluded.source, ''), series_catalog_items.source),
                        detail_loaded = MAX(series_catalog_items.detail_loaded, excluded.detail_loaded),
                        fetched_at = excluded.fetched_at",
                )
                .map_err(|e| e.to_string())?;
            for item in items {
                let num = item.number.trim().to_uppercase();
                if num.is_empty() {
                    continue;
                }
                let actors_json = serde_json::to_string(&item.actors).unwrap_or_else(|_| "[]".into());
                let genres_json = serde_json::to_string(&item.genres).unwrap_or_else(|_| "[]".into());
                let pics_json = serde_json::to_string(&item.preview_pics).unwrap_or_else(|_| "[]".into());
                stmt.execute(params![
                    sname,
                    num,
                    item.title,
                    item.cover_path,
                    item.cover_url,
                    item.release_date,
                    actors_json,
                    item.studio,
                    item.plot,
                    genres_json,
                    pics_json,
                    item.preview_video,
                    item.magnet,
                    item.url,
                    item.source,
                    if item.detail_loaded { 1 } else { 0 },
                    if item.fetched_at > 0 { item.fetched_at } else { ts },
                ])
                .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.list_series_catalog(Some(sname))
    }

    pub fn update_series_catalog_item_detail(
        &mut self,
        series_name: &str,
        meta: &VideoMetadata,
    ) -> Result<SeriesCatalogItem, String> {
        let item = SeriesCatalogItem {
            series_name: series_name.trim().to_string(),
            number: meta.number.trim().to_uppercase(),
            title: meta.title.clone().or_else(|| meta.origin_title.clone()),
            cover_path: meta.cover_path.clone(),
            cover_url: meta.cover_url.clone(),
            release_date: meta.release_date.clone(),
            actors: meta.actors.clone(),
            studio: meta.studio.clone(),
            plot: meta.plot.clone(),
            genres: meta.genres.clone(),
            preview_pics: meta.preview_pics.clone(),
            preview_video: meta.preview_video.clone(),
            magnet: meta.magnet.clone(),
            url: meta.url.clone(),
            source: meta.source.clone(),
            detail_loaded: true,
            fetched_at: now_ts(),
        };
        let list = self.upsert_series_catalog_items(series_name, &[item.clone()])?;
        Ok(list
            .into_iter()
            .find(|x| x.number.eq_ignore_ascii_case(&item.number))
            .unwrap_or(item))
    }

    pub fn export_backup_json(&self) -> Result<String, String> {
        let payload = serde_json::json!({
            "version": 2,
            "exportedAt": now_ts(),
            "config": self.load_config(),
            "roots": self.list_roots()?,
            "virtualFolders": self.list_virtual_folders()?,
            "playlists": self.list_playlists()?,
            "videos": self.list_videos()?,
            "videoMetadata": self.list_metadata()?,
            "favoriteActors": self.list_favorite_actors()?,
            "favoriteSeries": self.list_favorite_series()?,
            "seriesCatalog": self.list_series_catalog(None)?,
            "watchSessions": self.list_watch_sessions()?,
            "reviews": self.list_reviews()?,
            "bookmarks": self.list_bookmarks(None)?,
            "screenshots": self.list_screenshot_records()?.into_values().collect::<Vec<_>>(),
        });
        serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())
    }

    pub fn import_backup_json(&mut self, raw: &str) -> Result<String, String> {
        let val: serde_json::Value =
            serde_json::from_str(raw).map_err(|e| format!("备份文件格式错误：{e}"))?;
        let mut restored_roots = 0usize;
        let mut restored_videos = 0usize;
        let mut restored_reviews = 0usize;
        let mut restored_sessions = 0usize;
        let mut restored_bookmarks = 0usize;
        let mut restored_playlists = 0usize;
        let mut restored_metadata = 0usize;
        let mut restored_fav_actors = 0usize;

        if let Some(cfg_val) = val.get("config") {
            if let Ok(imported_cfg) = serde_json::from_value::<AppConfig>(cfg_val.clone()) {
                // Smart incremental config merge: keep local OS-specific paths & proxy/cookie if already configured
                let local_cfg = self.load_config();
                let mut merged = imported_cfg;
                if local_cfg.libmpv_path.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                    merged.libmpv_path = local_cfg.libmpv_path;
                } else {
                    merged.libmpv_path = None;
                }
                if local_cfg.ffmpeg_path.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                    merged.ffmpeg_path = local_cfg.ffmpeg_path;
                } else {
                    merged.ffmpeg_path = None;
                }
                if local_cfg.screenshot_dir.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                    merged.screenshot_dir = local_cfg.screenshot_dir;
                } else {
                    merged.screenshot_dir = None;
                }
                if local_cfg.scraper_python_path.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                    merged.scraper_python_path = local_cfg.scraper_python_path;
                } else {
                    merged.scraper_python_path = None;
                }
                if local_cfg.scraper_project_dir.as_deref().is_some_and(|s| !s.trim().is_empty()) {
                    merged.scraper_project_dir = local_cfg.scraper_project_dir;
                } else {
                    merged.scraper_project_dir = None;
                }
                if local_cfg.scraper_proxy.as_deref().is_some_and(|s| !s.trim().is_empty())
                    && merged.scraper_proxy.as_deref().is_none_or(|s| s.trim().is_empty())
                {
                    merged.scraper_proxy = local_cfg.scraper_proxy;
                }
                if local_cfg.scraper_javdb_cookie.as_deref().is_some_and(|s| !s.trim().is_empty())
                    && merged.scraper_javdb_cookie.as_deref().is_none_or(|s| s.trim().is_empty())
                {
                    merged.scraper_javdb_cookie = local_cfg.scraper_javdb_cookie;
                }
                let _ = self.save_config(&merged);
            }
        }
        // Restore media roots even if offline on the new machine, building old_id -> new_id map
        let mut root_id_map: HashMap<i64, i64> = HashMap::new();
        if let Some(rts) = val.get("roots").and_then(|v| v.as_array()) {
            for r in rts {
                if let Ok(root) = serde_json::from_value::<MediaRoot>(r.clone()) {
                    let inserted = self.conn.execute(
                        "INSERT OR IGNORE INTO media_roots (name, path, enabled, created_at, group_label)
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                        params![
                            root.name,
                            root.path,
                            if root.enabled { 1 } else { 0 },
                            if root.created_at > 0 { root.created_at } else { now_ts() },
                            root.group_label
                        ],
                    );
                    if matches!(inserted, Ok(n) if n > 0) {
                        restored_roots += 1;
                    }
                    if let Ok(new_id) = self.conn.query_row(
                        "SELECT id FROM media_roots WHERE path = ?1",
                        params![root.path],
                        |row| row.get::<_, i64>(0),
                    ) {
                        root_id_map.insert(root.id, new_id);
                        if !root.group_label.trim().is_empty() {
                            let _ = self.conn.execute(
                                "UPDATE media_roots SET group_label = ?1 WHERE id = ?2 AND COALESCE(group_label, '') = ''",
                                params![root.group_label.trim(), new_id],
                            );
                        }
                    }
                }
            }
        }
        if let Some(vfs) = val.get("virtualFolders").and_then(|v| v.as_array()) {
            for vf in vfs {
                if let Ok(folder) = serde_json::from_value::<VirtualFolder>(vf.clone()) {
                    if let Some(&rid) = root_id_map.get(&folder.root_id) {
                        let _ = self.create_virtual_folder(rid, &folder.rel_dir);
                    }
                }
            }
        }
        if let Some(metas) = val.get("videoMetadata").and_then(|v| v.as_array()) {
            for m in metas {
                if let Ok(meta) = serde_json::from_value::<VideoMetadata>(m.clone()) {
                    if self.upsert_metadata_with_mode(&meta, false).is_ok() {
                        restored_metadata += 1;
                    }
                }
            }
        }
        if let Some(favs) = val.get("favoriteActors").and_then(|v| v.as_array()) {
            for f in favs {
                if let Some(name) = f.as_str() {
                    if self.toggle_favorite_actor(name, true).is_ok() {
                        restored_fav_actors += 1;
                    }
                }
            }
        }
        if let Some(fser) = val.get("favoriteSeries").and_then(|v| v.as_array()) {
            for f in fser {
                if let Some(name) = f.as_str() {
                    let _ = self.toggle_favorite_series(name, true);
                }
            }
        }
        if let Some(scats) = val.get("seriesCatalog").and_then(|v| v.as_array()) {
            let mut by_series: HashMap<String, Vec<SeriesCatalogItem>> = HashMap::new();
            for s in scats {
                if let Ok(item) = serde_json::from_value::<SeriesCatalogItem>(s.clone()) {
                    if !item.series_name.trim().is_empty() && !item.number.trim().is_empty() {
                        by_series
                            .entry(item.series_name.clone())
                            .or_default()
                            .push(item);
                    }
                }
            }
            for (sname, items) in by_series {
                let _ = self.upsert_series_catalog_items(&sname, &items);
            }
        }
        if let Some(revs) = val.get("reviews").and_then(|v| v.as_array()) {
            let existing_rev_ts: HashMap<String, i64> = self
                .list_reviews()
                .unwrap_or_default()
                .into_iter()
                .map(|r| (r.video_path, r.updated_at))
                .collect();
            for r in revs {
                if let Ok(rev) = serde_json::from_value::<VideoReview>(r.clone()) {
                    // Incremental review merge: keep whichever version was updated more recently
                    if let Some(&local_ts) = existing_rev_ts.get(&rev.video_path) {
                        if local_ts > rev.updated_at {
                            continue;
                        }
                    }
                    if self.upsert_review(&rev).is_ok() {
                        restored_reviews += 1;
                    }
                }
            }
        }
        if let Some(sess) = val.get("watchSessions").and_then(|v| v.as_array()) {
            let existing: std::collections::HashSet<(String, i64)> = self
                .list_watch_sessions()?
                .into_iter()
                .map(|s| (s.video_path, s.started_at))
                .collect();
            for s in sess {
                if let Ok(item) = serde_json::from_value::<WatchSession>(s.clone()) {
                    if existing.contains(&(item.video_path.clone(), item.started_at)) {
                        continue;
                    }
                    let _ = self.conn.execute(
                        "INSERT INTO watch_sessions (
                            video_path, video_title, category, watch_date, started_at, ended_at,
                            watched_seconds, start_pos, end_pos, video_duration, completed,
                            is_rewatch, is_manual, session_rating, note
                         ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)",
                        params![
                            item.video_path,
                            item.video_title,
                            item.category,
                            item.watch_date,
                            item.started_at,
                            item.ended_at,
                            item.watched_seconds,
                            item.start_pos,
                            item.end_pos,
                            item.video_duration,
                            if item.completed { 1 } else { 0 },
                            if item.is_rewatch { 1 } else { 0 },
                            if item.is_manual { 1 } else { 0 },
                            item.session_rating,
                            item.note
                        ],
                    );
                    restored_sessions += 1;
                }
            }
        }
        if let Some(bms) = val.get("bookmarks").and_then(|v| v.as_array()) {
            let existing: std::collections::HashSet<(String, i64)> = self
                .list_bookmarks(None)?
                .into_iter()
                .map(|b| (b.video_path, b.time_pos.round() as i64))
                .collect();
            for b in bms {
                if let Ok(bm) = serde_json::from_value::<VideoBookmark>(b.clone()) {
                    if !existing.contains(&(bm.video_path.clone(), bm.time_pos.round() as i64)) {
                        if self.add_bookmark(&bm.video_path, bm.time_pos, &bm.label).is_ok() {
                            restored_bookmarks += 1;
                        }
                    }
                }
            }
        }
        if let Some(pls) = val.get("playlists").and_then(|v| v.as_array()) {
            let existing: HashMap<String, i64> = self
                .list_playlists()?
                .into_iter()
                .map(|p| (p.name, p.id))
                .collect();
            for p in pls {
                if let Ok(pl) = serde_json::from_value::<Playlist>(p.clone()) {
                    let pid = if let Some(&id) = existing.get(&pl.name) {
                        id
                    } else if let Ok(created) = self.create_playlist(&pl.name) {
                        restored_playlists += 1;
                        created.id
                    } else {
                        continue;
                    };
                    let _ = self.add_to_playlist(pid, &pl.item_paths);
                }
            }
        }
        if let Some(vids) = val.get("videos").and_then(|v| v.as_array()) {
            for v in vids {
                if let Ok(item) = serde_json::from_value::<VideoItem>(v.clone()) {
                    let mapped_root = root_id_map.get(&item.root_id).copied();
                    if let Some(rid) = mapped_root {
                        let res = self.conn.execute(
                            "INSERT INTO videos (
                                path, root_id, rel_dir, filename, title, custom_title, ext,
                                file_size, modified_at, duration, width, height,
                                video_codec, audio_codec, fps, thumb_path, probed, broken,
                                position, completed, last_played_at, play_count, favorite,
                                subtitle_count, added_at, preferred_sid, preferred_secondary_sid,
                                preferred_aid, preferred_sub_delay, watch_later,
                                virtual_root_id, virtual_dir
                             ) VALUES (
                                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                                ?8, ?9, ?10, ?11, ?12,
                                ?13, ?14, ?15, ?16, ?17, ?18,
                                ?19, ?20, ?21, ?22, ?23,
                                ?24, ?25, ?26, ?27,
                                ?28, ?29, ?30, ?31, ?32
                             )
                             ON CONFLICT(path) DO UPDATE SET
                                custom_title = COALESCE(excluded.custom_title, videos.custom_title),
                                thumb_path = COALESCE(excluded.thumb_path, videos.thumb_path),
                                position = MAX(videos.position, excluded.position),
                                completed = MAX(videos.completed, excluded.completed),
                                favorite = MAX(videos.favorite, excluded.favorite),
                                watch_later = MAX(videos.watch_later, excluded.watch_later),
                                virtual_root_id = COALESCE(excluded.virtual_root_id, videos.virtual_root_id),
                                virtual_dir = COALESCE(excluded.virtual_dir, videos.virtual_dir),
                                last_played_at = CASE
                                    WHEN MAX(COALESCE(videos.last_played_at, 0), COALESCE(excluded.last_played_at, 0)) > 0
                                    THEN MAX(COALESCE(videos.last_played_at, 0), COALESCE(excluded.last_played_at, 0))
                                    ELSE NULL END,
                                play_count = MAX(videos.play_count, excluded.play_count)",
                            params![
                                item.path,
                                rid,
                                item.rel_dir,
                                item.filename,
                                item.title,
                                item.custom_title,
                                item.ext,
                                item.file_size,
                                item.modified_at,
                                item.duration,
                                item.width,
                                item.height,
                                item.video_codec,
                                item.audio_codec,
                                item.fps,
                                item.thumb_path,
                                if item.probed { 1 } else { 0 },
                                if item.broken { 1 } else { 0 },
                                item.position,
                                if item.completed { 1 } else { 0 },
                                item.last_played_at,
                                item.play_count,
                                if item.favorite { 1 } else { 0 },
                                item.subtitle_count,
                                item.added_at,
                                item.preferred_sid,
                                item.preferred_secondary_sid,
                                item.preferred_aid,
                                item.preferred_sub_delay,
                                if item.watch_later { 1 } else { 0 },
                                item.virtual_root_id.and_then(|old_vr| root_id_map.get(&old_vr).copied()),
                                item.virtual_dir
                            ],
                        );
                        if res.is_ok() {
                            restored_videos += 1;
                        }
                    } else {
                        let _ = self.conn.execute(
                            "UPDATE videos
                             SET custom_title = COALESCE(?2, custom_title),
                                 position = MAX(position, ?3),
                                 completed = MAX(completed, ?4),
                                 favorite = MAX(favorite, ?5),
                                 last_played_at = COALESCE(last_played_at, ?6),
                                 play_count = MAX(play_count, ?7)
                             WHERE path = ?1",
                            params![
                                item.path,
                                item.custom_title,
                                item.position,
                                if item.completed { 1 } else { 0 },
                                if item.favorite { 1 } else { 0 },
                                item.last_played_at,
                                item.play_count
                            ],
                        );
                    }
                }
            }
        }

        Ok(format!(
            "恢复完成：目录 {restored_roots} 个，影片 {restored_videos} 部，元数据 {restored_metadata} 条，收藏演员 {restored_fav_actors} 位，评价 {restored_reviews} 条，日记 {restored_sessions} 条，书签 {restored_bookmarks} 条，新建列表 {restored_playlists} 个"
        ))
    }

    pub fn export_diary_csv(&self) -> Result<String, String> {
        let sessions = self.list_watch_sessions()?;
        let reviews: HashMap<String, VideoReview> = self
            .list_reviews()?
            .into_iter()
            .map(|r| (r.video_path.clone(), r))
            .collect();
        let esc = |s: &str| {
            let clean = s.replace('"', "\"\"");
            format!("\"{clean}\"")
        };
        let mut out = String::from("\u{FEFF}观看日期,影片名称,分类,实际观看(分钟),是否重看,是否看完,单次评分,影片总评分,随记\n");
        for s in sessions {
            let mins = (s.watched_seconds / 60.0).round() as i64;
            let s_rat = s.session_rating.map(|r| format!("{r:.1}")).unwrap_or_default();
            let v_rat = reviews
                .get(&s.video_path)
                .and_then(|r| r.rating)
                .map(|r| format!("{r:.1}"))
                .unwrap_or_default();
            out.push_str(&format!(
                "{},{},{},{},{},{},{},{},{}\n",
                esc(&s.watch_date),
                esc(&s.video_title),
                esc(&s.category),
                mins,
                if s.is_rewatch { "是" } else { "否" },
                if s.completed { "是" } else { "否" },
                s_rat,
                v_rat,
                esc(&s.note)
            ));
        }
        Ok(out)
    }

    pub fn export_reviews_markdown(&self) -> Result<String, String> {
        let reviews = self.list_reviews()?;
        let videos: HashMap<String, VideoItem> = self
            .list_videos()?
            .into_iter()
            .map(|v| (v.path.clone(), v))
            .collect();
        let mut out = String::from("# weakPlayer 个人观影评价与台词归档\n\n");
        for r in reviews {
            let title = videos
                .get(&r.video_path)
                .map(|v| v.custom_title.clone().unwrap_or_else(|| v.title.clone()))
                .unwrap_or_else(|| {
                    Path::new(&r.video_path)
                        .file_stem()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_else(|| r.video_path.clone())
                });
            out.push_str(&format!("## {title}\n\n"));
            let mut meta = Vec::new();
            if let Some(rat) = r.rating {
                meta.push(format!("评分：**{rat:.1} / 5.0 ★**"));
            }
            if let Some(rec) = r.recommended {
                meta.push(if rec { "推荐：👍 推荐".into() } else { "推荐：👎 不推荐".into() });
            }
            if !r.tags.is_empty() {
                meta.push(format!("标签：`{}`", r.tags));
            }
            if !meta.is_empty() {
                out.push_str(&format!("{}\n\n", meta.join(" · ")));
            }
            if !r.short_review.is_empty() {
                out.push_str(&format!("> {}\n\n", r.short_review));
            }
            if !r.full_review.is_empty() {
                out.push_str(&format!("### 观后感\n\n{}\n\n", r.full_review));
            }
            if !r.favorite_scenes.is_empty() {
                out.push_str(&format!("### 喜欢的片段\n\n{}\n\n", r.favorite_scenes));
            }
            if !r.quotes.is_empty() {
                out.push_str(&format!("### 经典台词\n\n{}\n\n", r.quotes));
            }
            if !r.feelings.is_empty() {
                out.push_str(&format!("### 个人感受\n\n{}\n\n", r.feelings));
            }
            out.push_str("---\n\n");
        }
        Ok(out)
    }

    // ---------- Scraped Cinema Metadata ----------

    pub fn list_metadata(&self) -> Result<Vec<VideoMetadata>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT video_path, number, title, origin_title, cover_path, poster_path,
                        cover_url, plot, actors_json, actors_photo_json, director, studio,
                        publisher, series, genres_json, runtime, release_date, score,
                        preview_pics_json, preview_video, magnet, source, uncensored, url,
                        field_sources_json, scraped_at
                 FROM video_metadata
                 ORDER BY scraped_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], map_metadata_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn get_metadata(&self, video_path: &str) -> Result<Option<VideoMetadata>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT video_path, number, title, origin_title, cover_path, poster_path,
                        cover_url, plot, actors_json, actors_photo_json, director, studio,
                        publisher, series, genres_json, runtime, release_date, score,
                        preview_pics_json, preview_video, magnet, source, uncensored, url,
                        field_sources_json, scraped_at
                 FROM video_metadata
                 WHERE video_path = ?1",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = stmt
            .query_map(params![video_path], map_metadata_row)
            .map_err(|e| e.to_string())?;
        match rows.next() {
            Some(r) => Ok(Some(r.map_err(|e| e.to_string())?)),
            None => Ok(None),
        }
    }

    #[allow(dead_code)]
    pub fn upsert_metadata(&self, meta: &VideoMetadata) -> Result<VideoMetadata, String> {
        self.upsert_metadata_with_mode(meta, false)
    }

    /// Persist scraped metadata.
    /// When `overwrite` is `false` and the existing row has the same normalized `number`,
    /// performs a non-destructive additive merge ("只增不减") so partial network failures
    /// never erase previously scraped plots, actors, covers, or avatars.
    pub fn upsert_metadata_with_mode(
        &self,
        meta: &VideoMetadata,
        overwrite: bool,
    ) -> Result<VideoMetadata, String> {
        let mut saved = meta.clone();
        if saved.scraped_at == 0 {
            saved.scraped_at = now_ts();
        }

        if !overwrite {
            if let Ok(Some(existing)) = self.get_metadata(&saved.video_path) {
                let same_movie = existing.number.is_empty()
                    || saved.number.is_empty()
                    || existing.number.eq_ignore_ascii_case(&saved.number);
                if same_movie {
                    merge_metadata_additive(&mut saved, &existing);
                }
            }
        }

        let actors_json = serde_json::to_string(&saved.actors).unwrap_or_else(|_| "[]".into());
        let actors_photo_json =
            serde_json::to_string(&saved.actors_photo).unwrap_or_else(|_| "{}".into());
        let genres_json = serde_json::to_string(&saved.genres).unwrap_or_else(|_| "[]".into());
        let preview_pics_json =
            serde_json::to_string(&saved.preview_pics).unwrap_or_else(|_| "[]".into());
        let field_sources_json =
            serde_json::to_string(&saved.field_sources).unwrap_or_else(|_| "{}".into());

        self.conn
            .execute(
                "INSERT INTO video_metadata (
                    video_path, number, title, origin_title, cover_path, poster_path,
                    cover_url, plot, actors_json, actors_photo_json, director, studio,
                    publisher, series, genres_json, runtime, release_date, score,
                    preview_pics_json, preview_video, magnet, source, uncensored, url,
                    field_sources_json, scraped_at
                 ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6,
                    ?7, ?8, ?9, ?10, ?11, ?12,
                    ?13, ?14, ?15, ?16, ?17, ?18,
                    ?19, ?20, ?21, ?22, ?23, ?24,
                    ?25, ?26
                 )
                 ON CONFLICT(video_path) DO UPDATE SET
                    number = excluded.number,
                    title = excluded.title,
                    origin_title = excluded.origin_title,
                    cover_path = excluded.cover_path,
                    poster_path = excluded.poster_path,
                    cover_url = excluded.cover_url,
                    plot = excluded.plot,
                    actors_json = excluded.actors_json,
                    actors_photo_json = excluded.actors_photo_json,
                    director = excluded.director,
                    studio = excluded.studio,
                    publisher = excluded.publisher,
                    series = excluded.series,
                    genres_json = excluded.genres_json,
                    runtime = excluded.runtime,
                    release_date = excluded.release_date,
                    score = excluded.score,
                    preview_pics_json = excluded.preview_pics_json,
                    preview_video = excluded.preview_video,
                    magnet = excluded.magnet,
                    source = excluded.source,
                    uncensored = excluded.uncensored,
                    url = excluded.url,
                    field_sources_json = excluded.field_sources_json,
                    scraped_at = excluded.scraped_at",
                params![
                    saved.video_path,
                    saved.number,
                    saved.title,
                    saved.origin_title,
                    saved.cover_path,
                    saved.poster_path,
                    saved.cover_url,
                    saved.plot,
                    actors_json,
                    actors_photo_json,
                    saved.director,
                    saved.studio,
                    saved.publisher,
                    saved.series,
                    genres_json,
                    saved.runtime,
                    saved.release_date,
                    saved.score,
                    preview_pics_json,
                    saved.preview_video,
                    saved.magnet,
                    saved.source,
                    if saved.uncensored { 1 } else { 0 },
                    saved.url,
                    field_sources_json,
                    saved.scraped_at
                ],
            )
            .map_err(|e| e.to_string())?;
        Ok(saved)
    }

    pub fn delete_metadata(&self, video_path: &str) -> Result<(), String> {
        self.conn
            .execute(
                "DELETE FROM video_metadata WHERE video_path = ?1",
                params![video_path],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn set_video_thumb(&self, path: &str, thumb_path: Option<&str>) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE videos SET thumb_path = ?1 WHERE path = ?2",
                params![thumb_path, path],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

pub struct ScannedFile {
    pub path: String,
    pub rel_dir: String,
    pub filename: String,
    pub title: String,
    pub ext: String,
    pub file_size: i64,
    pub modified_at: i64,
    pub subtitle_count: i64,
    pub content_hash: String,
}

fn normalize_virtual_dir(raw: &str) -> String {
    raw.replace('\\', "/")
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "." && *s != "..")
        .collect::<Vec<_>>()
        .join("/")
}

fn map_video_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VideoItem> {
    Ok(VideoItem {
        path: r.get(0)?,
        root_id: r.get(1)?,
        rel_dir: r.get(2)?,
        filename: r.get(3)?,
        title: r.get(4)?,
        custom_title: r.get(5)?,
        ext: r.get(6)?,
        file_size: r.get(7)?,
        modified_at: r.get(8)?,
        duration: r.get(9)?,
        width: r.get(10)?,
        height: r.get(11)?,
        video_codec: r.get(12)?,
        audio_codec: r.get(13)?,
        fps: r.get(14)?,
        thumb_path: r.get(15)?,
        probed: r.get::<_, i64>(16)? != 0,
        broken: r.get::<_, i64>(17)? != 0,
        position: r.get(18)?,
        completed: r.get::<_, i64>(19)? != 0,
        last_played_at: r.get(20)?,
        play_count: r.get(21)?,
        favorite: r.get::<_, i64>(22)? != 0,
        subtitle_count: r.get(23)?,
        added_at: r.get(24)?,
        preferred_sid: r.get(25)?,
        preferred_secondary_sid: r.get(26)?,
        preferred_aid: r.get(27)?,
        preferred_sub_delay: r.get(28)?,
        watch_later: r.get::<_, i64>(29).unwrap_or(0) != 0,
        virtual_root_id: r.get(30).unwrap_or(None),
        virtual_dir: r.get(31).unwrap_or(None),
    })
}

fn map_session_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<WatchSession> {
    Ok(WatchSession {
        id: r.get(0)?,
        video_path: r.get(1)?,
        video_title: r.get(2)?,
        category: r.get(3)?,
        watch_date: r.get(4)?,
        started_at: r.get(5)?,
        ended_at: r.get(6)?,
        watched_seconds: r.get(7)?,
        start_pos: r.get(8)?,
        end_pos: r.get(9)?,
        video_duration: r.get(10)?,
        completed: r.get::<_, i64>(11)? != 0,
        is_rewatch: r.get::<_, i64>(12)? != 0,
        is_manual: r.get::<_, i64>(13)? != 0,
        session_rating: r.get(14)?,
        note: r.get(15)?,
    })
}

fn merge_opt_str(incoming: &mut Option<String>, existing: &Option<String>) {
    let empty = incoming.as_deref().map(str::trim).unwrap_or("").is_empty();
    if empty {
        if let Some(old) = existing.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            *incoming = Some(old.to_string());
        }
    }
}

fn merge_opt_file(incoming: &mut Option<String>, existing: &Option<String>) {
    let valid_new = incoming
        .as_deref()
        .is_some_and(|p| !p.trim().is_empty() && Path::new(p).is_file());
    if !valid_new {
        if let Some(old) = existing
            .as_deref()
            .filter(|p| !p.trim().is_empty() && Path::new(p).is_file())
        {
            *incoming = Some(old.to_string());
        }
    }
}

fn is_local_existing_file(raw: &str) -> bool {
    let trimmed = raw.trim();
    !trimmed.is_empty()
        && !trimmed.starts_with("http://")
        && !trimmed.starts_with("https://")
        && Path::new(trimmed).is_file()
}

fn count_local_files(items: &[String]) -> usize {
    items.iter().filter(|s| is_local_existing_file(s)).count()
}

fn merge_metadata_additive(incoming: &mut VideoMetadata, existing: &VideoMetadata) {
    if incoming.number.trim().is_empty() {
        incoming.number = existing.number.clone();
    }
    merge_opt_str(&mut incoming.title, &existing.title);
    merge_opt_str(&mut incoming.origin_title, &existing.origin_title);
    merge_opt_file(&mut incoming.cover_path, &existing.cover_path);
    merge_opt_file(&mut incoming.poster_path, &existing.poster_path);
    merge_opt_str(&mut incoming.cover_url, &existing.cover_url);
    merge_opt_str(&mut incoming.plot, &existing.plot);
    merge_opt_str(&mut incoming.director, &existing.director);
    merge_opt_str(&mut incoming.studio, &existing.studio);
    merge_opt_str(&mut incoming.publisher, &existing.publisher);
    merge_opt_str(&mut incoming.series, &existing.series);
    merge_opt_str(&mut incoming.release_date, &existing.release_date);
    merge_opt_str(&mut incoming.preview_video, &existing.preview_video);
    merge_opt_str(&mut incoming.magnet, &existing.magnet);
    merge_opt_str(&mut incoming.url, &existing.url);

    if incoming.runtime.is_none() {
        incoming.runtime = existing.runtime;
    }
    if incoming.score.is_none() {
        incoming.score = existing.score;
    }
    if incoming.actors.is_empty() && !existing.actors.is_empty() {
        incoming.actors = existing.actors.clone();
    }
    if incoming.genres.is_empty() && !existing.genres.is_empty() {
        incoming.genres = existing.genres.clone();
    }
    if incoming.preview_pics.is_empty() && !existing.preview_pics.is_empty() {
        incoming.preview_pics = existing.preview_pics.clone();
    } else if count_local_files(&incoming.preview_pics) < count_local_files(&existing.preview_pics) {
        // Never downgrade locally cached preview stills back to uncached remote URLs
        incoming.preview_pics = existing.preview_pics.clone();
    }
    // Accumulate actor photos so downloaded local avatars are never lost or downgraded
    for (actor, photo) in &existing.actors_photo {
        if photo.trim().is_empty() {
            continue;
        }
        match incoming.actors_photo.get(actor) {
            None => {
                incoming.actors_photo.insert(actor.clone(), photo.clone());
            }
            Some(inc) if !is_local_existing_file(inc) && is_local_existing_file(photo) => {
                incoming.actors_photo.insert(actor.clone(), photo.clone());
            }
            _ => {}
        }
    }
    for (k, v) in &existing.field_sources {
        incoming.field_sources.entry(k.clone()).or_insert_with(|| v.clone());
    }
    // Union source names cleanly
    let mut sources: Vec<String> = Vec::new();
    for raw in [&incoming.source, &existing.source].into_iter().flatten() {
        for part in raw.split(',').map(str::trim).filter(|s| !s.is_empty()) {
            if !sources.iter().any(|x| x == part) {
                sources.push(part.to_string());
            }
        }
    }
    if !sources.is_empty() {
        incoming.source = Some(sources.join(","));
    }
    incoming.uncensored = incoming.uncensored || existing.uncensored;
}

/// Returns true if a scraped metadata record is missing key fields (cover, plot, actors, title,
/// or still has uncached remote preview URLs that haven't been downloaded locally yet).
pub fn is_metadata_incomplete(meta: &VideoMetadata) -> bool {
    let has_cover = meta
        .cover_path
        .as_deref()
        .is_some_and(|p| !p.trim().is_empty() && Path::new(p).is_file());
    let has_plot = meta
        .plot
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    let has_actors = !meta.actors.is_empty();
    let has_title = meta
        .title
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    let has_uncached_previews = !meta.preview_pics.is_empty() && count_local_files(&meta.preview_pics) == 0;
    !has_cover || !has_plot || !has_actors || !has_title || has_uncached_previews
}

fn map_metadata_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VideoMetadata> {
    let actors_str: String = r.get(8)?;
    let actors_photo_str: String = r.get(9)?;
    let genres_str: String = r.get(14)?;
    let pics_str: String = r.get(18)?;
    let field_sources_str: String = r.get(24)?;
    Ok(VideoMetadata {
        video_path: r.get(0)?,
        number: r.get(1)?,
        title: r.get(2)?,
        origin_title: r.get(3)?,
        cover_path: r.get(4)?,
        poster_path: r.get(5)?,
        cover_url: r.get(6)?,
        plot: r.get(7)?,
        actors: serde_json::from_str(&actors_str).unwrap_or_default(),
        actors_photo: serde_json::from_str(&actors_photo_str).unwrap_or_default(),
        director: r.get(10)?,
        studio: r.get(11)?,
        publisher: r.get(12)?,
        series: r.get(13)?,
        genres: serde_json::from_str(&genres_str).unwrap_or_default(),
        runtime: r.get(15)?,
        release_date: r.get(16)?,
        score: r.get(17)?,
        preview_pics: serde_json::from_str(&pics_str).unwrap_or_default(),
        preview_video: r.get(19)?,
        magnet: r.get(20)?,
        source: r.get(21)?,
        uncensored: r.get::<_, i64>(22)? != 0,
        url: r.get(23)?,
        field_sources: serde_json::from_str(&field_sources_str).unwrap_or_default(),
        scraped_at: r.get(25)?,
    })
}

fn map_bookmark_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VideoBookmark> {
    Ok(VideoBookmark {
        id: r.get(0)?,
        video_path: r.get(1)?,
        time_pos: r.get(2)?,
        label: r.get(3)?,
        created_at: r.get(4)?,
    })
}

fn map_review_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<VideoReview> {
    Ok(VideoReview {
        video_path: r.get(0)?,
        rating: r.get(1)?,
        short_review: r.get(2)?,
        full_review: r.get(3)?,
        favorite_scenes: r.get(4)?,
        quotes: r.get(5)?,
        feelings: r.get(6)?,
        recommended: r.get::<_, Option<i64>>(7)?.map(|v| v != 0),
        tags: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drive_root_paths_stay_absolute() {
        assert_eq!(normalize_root_path(r"H:\"), r"H:\");
        assert_eq!(normalize_root_path("H:"), r"H:\");
        assert_eq!(normalize_root_path(r"G:\dm\"), r"G:\dm");
        assert_eq!(normalize_root_path("/Volumes/music/"), "/Volumes/music");
        assert_eq!(normalize_root_path("/"), "/");

        let tmp = std::env::temp_dir().join(format!("weakplayer-drive-root-{}.sqlite", now_ts()));
        {
            let db = Database::open(&tmp).expect("open db");
            // State produced by older builds: bare `H:` root, rescanned videos drive-relative,
            // metadata/reviews/history still keyed by the absolute path from relocation.
            let c = &db.conn;
            c.execute(
                "INSERT INTO media_roots (id, name, path, created_at) VALUES (1, 'H', 'H:', 0)",
                [],
            )
            .unwrap();
            for p in [r"H:dir\a.mp4", r"H:b.mp4", r"H:\b.mp4"] {
                c.execute(
                    "INSERT INTO videos (path, root_id, rel_dir, filename, title, ext, added_at)
                     VALUES (?1, 1, '', 'x', 'x', 'MP4', 0)",
                    params![p],
                )
                .unwrap();
            }
            c.execute(
                "INSERT INTO video_metadata (video_path, number) VALUES (?1, 'ABP-123')",
                params![r"H:\dir\a.mp4"],
            )
            .unwrap();
            c.execute(
                "INSERT INTO watch_sessions (video_path, video_title, started_at, ended_at, watch_date, start_pos, end_pos, watched_seconds)
                 VALUES (?1, 'a', 0, 0, '2026-12-27', 0, 0, 0)",
                params![r"H:dir\a.mp4"],
            )
            .ok();
        }

        let mut db = Database::open(&tmp).expect("reopen repairs paths");
        assert_eq!(db.list_roots().unwrap()[0].path, r"H:\");
        let mut paths: Vec<String> = db.list_videos().unwrap().into_iter().map(|v| v.path).collect();
        paths.sort();
        assert_eq!(paths, vec![r"H:\b.mp4".to_string(), r"H:\dir\a.mp4".to_string()]);
        assert!(db.get_metadata(r"H:\dir\a.mp4").unwrap().is_some());

        db.relocate_root(1, r"E:\").expect("relocate to drive root");
        assert_eq!(db.list_roots().unwrap()[0].path, r"E:\");
        assert!(db.get_video(r"E:\dir\a.mp4").unwrap().is_some());
        assert!(db.get_metadata(r"E:\dir\a.mp4").unwrap().is_some());
        assert!(db.get_video(r"E:\b.mp4").unwrap().is_some());

        drop(db);
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn playlists_custom_titles_and_track_prefs_work() {
        let tmp = std::env::temp_dir().join(format!("weakplayer-db-test-{}.sqlite", now_ts()));
        let mut db = Database::open(&tmp).expect("open db");
        let root_dir = std::env::temp_dir();
        let root = db.add_root(root_dir.to_str().unwrap(), Some("TestRoot")).expect("add root");

        let sample = vec![
            ScannedFile {
                path: "/tmp/a.mp4".into(),
                rel_dir: "sci-fi".into(),
                filename: "a.mp4".into(),
                title: "a".into(),
                ext: "MP4".into(),
                file_size: 1000,
                modified_at: 100,
                subtitle_count: 1,
                content_hash: "hash-aaa".into(),
            },
            ScannedFile {
                path: "/tmp/b.ts".into(),
                rel_dir: "sci-fi/ep".into(),
                filename: "b.ts".into(),
                title: "b".into(),
                ext: "TS".into(),
                file_size: 2000,
                modified_at: 200,
                subtitle_count: 0,
                content_hash: "hash-bbb".into(),
            },
        ];
        let (added, removed) = db.sync_root_videos(root.id, &sample, &[]).expect("sync");
        assert_eq!((added, removed), (2, 0));

        db.set_custom_title("/tmp/a.mp4", Some("星际穿越")).expect("custom title");
        let inc = db.increment_play_count("/tmp/a.mp4").expect("inc play count").unwrap();
        assert_eq!(inc.play_count, 1);
        db.update_track_prefs("/tmp/a.mp4", Some("2"), Some("3"), Some("1"), Some(-0.4))
            .expect("prefs");
        let v = db.get_video("/tmp/a.mp4").unwrap().unwrap();
        assert_eq!(v.custom_title.as_deref(), Some("星际穿越"));
        assert_eq!(v.preferred_sid.as_deref(), Some("2"));
        assert_eq!(v.preferred_secondary_sid.as_deref(), Some("3"));
        assert_eq!(v.preferred_aid.as_deref(), Some("1"));
        assert!((v.preferred_sub_delay - (-0.4)).abs() < 1e-6);

        let pl = db.create_playlist("周末片单").expect("create pl");
        db.add_to_playlist(pl.id, &["/tmp/a.mp4".into(), "/tmp/b.ts".into()]).expect("add");
        db.reorder_playlist(pl.id, &["/tmp/b.ts".into(), "/tmp/a.mp4".into()]).expect("reorder");
        let list = db.list_playlists().unwrap();
        assert_eq!(list[0].name, WATCH_LATER_PLAYLIST);
        let custom_pl = list.iter().find(|p| p.id == pl.id).unwrap();
        assert_eq!(custom_pl.item_paths, vec!["/tmp/b.ts", "/tmp/a.mp4"]);

        db.rename_playlist(pl.id, "精选片单").expect("rename");
        assert_eq!(
            db.list_playlists().unwrap().iter().find(|p| p.id == pl.id).unwrap().name,
            "精选片单"
        );

        // Virtual folder mapping & folder subtree virtual move (no disk change)
        db.create_virtual_folder(root.id, "专题合集/精选").expect("create vfolder");
        assert_eq!(db.list_virtual_folders().unwrap().len(), 1);
        let mv = db
            .move_videos_virtual(&["/tmp/a.mp4".into()], root.id, "专题合集/精选")
            .expect("move video virtual");
        assert_eq!(mv, 1);
        assert_eq!(
            db.get_video("/tmp/a.mp4").unwrap().unwrap().virtual_dir.as_deref(),
            Some("专题合集/精选")
        );
        db.move_folder_virtual(root.id, "专题合集", root.id, "我的虚拟专辑")
            .expect("rename virtual subtree");
        assert_eq!(
            db.get_video("/tmp/a.mp4").unwrap().unwrap().virtual_dir.as_deref(),
            Some("我的虚拟专辑/精选")
        );
        db.reset_videos_virtual(&["/tmp/a.mp4".into()]).expect("reset virtual");
        assert!(db.get_video("/tmp/a.mp4").unwrap().unwrap().virtual_dir.is_none());

        // Watch diary: multiple sessions for the same video + rewatch detection
        let s1 = db
            .start_watch_session("/tmp/a.mp4", "星际穿越", "sci-fi", "2026-12-20", 0.0, 10000.0)
            .expect("s1");
        assert!(!s1.is_rewatch);
        db.update_watch_session(s1.id, 1800.0, 1800.0, 10000.0, true)
            .expect("update s1");
        let s2 = db
            .start_watch_session("/tmp/a.mp4", "星际穿越", "sci-fi", "2026-12-25", 0.0, 10000.0)
            .expect("s2");
        assert!(s2.is_rewatch, "second watch should be flagged as rewatch");
        assert_eq!(db.list_watch_sessions().unwrap().len(), 2);

        // Half-star review CRUD
        let rev = VideoReview {
            video_path: "/tmp/a.mp4".into(),
            rating: Some(4.5),
            short_review: "太空史诗".into(),
            full_review: "震撼的配乐与情感。".into(),
            favorite_scenes: "01:12:30 巨浪星球".into(),
            quotes: "Do not go gentle into that good night.".into(),
            feelings: "热泪盈眶".into(),
            recommended: Some(true),
            tags: "科幻, 必看".into(),
            updated_at: 0,
        };
        let saved = db.upsert_review(&rev).expect("save review");
        assert_eq!(saved.rating, Some(4.5));
        assert_eq!(db.list_reviews().unwrap().len(), 1);

        // Bookmarks & scraped metadata move/rename fingerprint migration (#2, #8)
        let meta = VideoMetadata {
            video_path: "/tmp/a.mp4".into(),
            number: "SSIS-001".into(),
            title: Some("测试标题".into()),
            plot: Some("完整剧情简介".into()),
            actors: vec!["葵つかさ".into()],
            studio: Some("S1 NO.1 STYLE".into()),
            source: Some("jav321".into()),
            ..Default::default()
        };
        db.upsert_metadata(&meta).expect("upsert metadata");
        // Additive merge: partial update with empty plot/actors preserves existing fields
        let partial = VideoMetadata {
            video_path: "/tmp/a.mp4".into(),
            number: "SSIS-001".into(),
            director: Some("苺原".into()),
            source: Some("javbus".into()),
            ..Default::default()
        };
        let merged = db.upsert_metadata_with_mode(&partial, false).expect("additive merge");
        assert_eq!(merged.plot.as_deref(), Some("完整剧情简介"));
        assert_eq!(merged.actors, vec!["葵つかさ".to_string()]);
        assert_eq!(merged.director.as_deref(), Some("苺原"));
        assert_eq!(merged.source.as_deref(), Some("javbus,jav321"));
        assert_eq!(db.list_metadata().unwrap().len(), 1);
        let bm = db.add_bookmark("/tmp/a.mp4", 420.0, "高燃片段").expect("add bm");
        assert_eq!(db.list_bookmarks(Some("/tmp/a.mp4")).unwrap().len(), 1);
        let moved = vec![
            ScannedFile {
                path: "/tmp/moved/interstellar.mp4".into(),
                rel_dir: "moved".into(),
                filename: "interstellar.mp4".into(),
                title: "interstellar".into(),
                ext: "MP4".into(),
                file_size: 1000,
                modified_at: 100,
                subtitle_count: 1,
                content_hash: "hash-aaa".into(),
            },
            ScannedFile {
                path: "/tmp/b.ts".into(),
                rel_dir: "sci-fi/ep".into(),
                filename: "b.ts".into(),
                title: "b".into(),
                ext: "TS".into(),
                file_size: 2000,
                modified_at: 200,
                subtitle_count: 0,
                content_hash: "hash-bbb".into(),
            },
        ];
        db.sync_root_videos(root.id, &moved, &["/tmp/a.mp4".into()]).expect("migrate move");
        let moved_v = db.get_video("/tmp/moved/interstellar.mp4").unwrap().unwrap();
        assert_eq!(moved_v.custom_title.as_deref(), Some("星际穿越"));
        assert_eq!(db.list_bookmarks(Some("/tmp/moved/interstellar.mp4")).unwrap().len(), 1);
        assert_eq!(db.list_reviews().unwrap()[0].video_path, "/tmp/moved/interstellar.mp4");
        let moved_meta = db
            .get_metadata("/tmp/moved/interstellar.mp4")
            .unwrap()
            .expect("metadata should migrate on file move");
        assert_eq!(moved_meta.number, "SSIS-001");
        db.delete_metadata("/tmp/moved/interstellar.mp4").expect("del meta");
        assert!(db.list_metadata().unwrap().is_empty());

        // Favorite actors & portable path auto-relocation across different usernames
        let favs = db.toggle_favorite_actor("葵つかさ", true).expect("fav actor");
        assert_eq!(favs, vec!["葵つかさ".to_string()]);
        let reloc_dir = std::env::temp_dir().join(format!("weakplayer-reloc-{}", now_ts()));
        let _ = std::fs::create_dir_all(reloc_dir.join("covers"));
        let _ = std::fs::create_dir_all(reloc_dir.join("actors"));
        let new_cover = reloc_dir.join("covers").join("SSIS-001_cover.jpg");
        let new_actor = reloc_dir.join("actors").join("葵つかさ.jpg");
        std::fs::write(&new_cover, b"jpg").unwrap();
        std::fs::write(&new_actor, b"jpg").unwrap();
        let mut old_user_meta = VideoMetadata {
            video_path: "/tmp/moved/interstellar.mp4".into(),
            number: "SSIS-001".into(),
            cover_path: Some("/Users/other_user/Library/Application Support/com.weak.player/covers/SSIS-001_cover.jpg".into()),
            ..Default::default()
        };
        old_user_meta.actors_photo.insert(
            "葵つかさ".into(),
            "/Users/other_user/Library/Application Support/com.weak.player/actors/葵つかさ.jpg".into(),
        );
        db.upsert_metadata_with_mode(&old_user_meta, true).unwrap();
        let relocated = db.relocate_portable_paths(&reloc_dir).expect("relocate");
        assert!(relocated >= 1);
        let after = db.get_metadata("/tmp/moved/interstellar.mp4").unwrap().unwrap();
        assert_eq!(after.cover_path.as_deref(), Some(new_cover.to_string_lossy().as_ref()));
        assert_eq!(
            after.actors_photo.get("葵つかさ").map(String::as_str),
            Some(new_actor.to_string_lossy().as_ref())
        );
        let _ = std::fs::remove_dir_all(&reloc_dir);

        // Fresh blank DB cold-import test (simulates importing backup onto a brand-new Windows PC!)
        let exported_json = db.export_backup_json().expect("export v2 json");
        let fresh_tmp = std::env::temp_dir().join(format!("weakplayer-fresh-{}.sqlite", now_ts()));
        let mut fresh_db = Database::open(&fresh_tmp).expect("open fresh db");
        fresh_db.import_backup_json(&exported_json).expect("cold import into blank db");
        assert_eq!(fresh_db.list_roots().unwrap().len(), 1);
        assert_eq!(fresh_db.list_videos().unwrap().len(), 2);
        assert_eq!(fresh_db.list_metadata().unwrap().len(), 1);
        assert_eq!(fresh_db.list_favorite_actors().unwrap(), vec!["葵つかさ".to_string()]);
        let fresh_root_id = fresh_db.list_roots().unwrap()[0].id;
        fresh_db
            .relocate_root(fresh_root_id, r"E:\Movies")
            .expect("relocate cold-imported root on Windows");
        assert!(fresh_db.get_video(r"E:\Movies\moved\interstellar.mp4").unwrap().is_some());
        assert!(fresh_db.get_metadata(r"E:\Movies\moved\interstellar.mp4").unwrap().is_some());
        let _ = std::fs::remove_file(&fresh_tmp);

        // Cross-OS root relocation test: macOS `/tmp` -> Windows `E:\Movies`
        let win_moved = db.relocate_root(root.id, r"E:\Movies").expect("relocate to windows");
        assert!(win_moved >= 1);
        let win_video = db
            .get_video(r"E:\Movies\moved\interstellar.mp4")
            .unwrap()
            .expect("video should be remapped to Windows path");
        assert_eq!(win_video.custom_title.as_deref(), Some("星际穿越"));
        let win_meta = db
            .get_metadata(r"E:\Movies\moved\interstellar.mp4")
            .unwrap()
            .expect("metadata should follow root relocation");
        assert_eq!(win_meta.number, "SSIS-001");
        assert_eq!(
            db.list_bookmarks(Some(r"E:\Movies\moved\interstellar.mp4"))
                .unwrap()
                .len(),
            1
        );

        db.delete_bookmark(bm.id).expect("del bm");
        db.delete_review(r"E:\Movies\moved\interstellar.mp4").expect("del review");
        assert!(db.list_reviews().unwrap().is_empty());

        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn upgrades_legacy_v010_database_cleanly() {
        let tmp = std::env::temp_dir().join(format!("weakplayer-legacy-test-{}.sqlite", now_ts()));
        {
            let conn = Connection::open(&tmp).expect("create legacy db");
            conn.execute_batch(
                "
                CREATE TABLE media_roots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    path TEXT NOT NULL UNIQUE,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    created_at INTEGER NOT NULL
                );
                CREATE TABLE videos (
                    path TEXT PRIMARY KEY,
                    root_id INTEGER NOT NULL,
                    rel_dir TEXT NOT NULL,
                    filename TEXT NOT NULL,
                    title TEXT NOT NULL,
                    ext TEXT NOT NULL,
                    file_size INTEGER NOT NULL DEFAULT 0,
                    modified_at INTEGER NOT NULL DEFAULT 0,
                    duration REAL NOT NULL DEFAULT 0,
                    width INTEGER NOT NULL DEFAULT 0,
                    height INTEGER NOT NULL DEFAULT 0,
                    video_codec TEXT NOT NULL DEFAULT '',
                    audio_codec TEXT NOT NULL DEFAULT '',
                    fps REAL NOT NULL DEFAULT 0,
                    thumb_path TEXT,
                    probed INTEGER NOT NULL DEFAULT 0,
                    position REAL NOT NULL DEFAULT 0,
                    completed INTEGER NOT NULL DEFAULT 0,
                    last_played_at INTEGER,
                    favorite INTEGER NOT NULL DEFAULT 0,
                    subtitle_count INTEGER NOT NULL DEFAULT 0,
                    added_at INTEGER NOT NULL
                );
                CREATE TABLE watch_sessions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    video_path TEXT NOT NULL,
                    video_title TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT '',
                    watch_date TEXT NOT NULL,
                    started_at INTEGER NOT NULL,
                    ended_at INTEGER NOT NULL,
                    watched_seconds REAL NOT NULL DEFAULT 0,
                    start_pos REAL NOT NULL DEFAULT 0,
                    end_pos REAL NOT NULL DEFAULT 0,
                    video_duration REAL NOT NULL DEFAULT 0,
                    completed INTEGER NOT NULL DEFAULT 0,
                    is_rewatch INTEGER NOT NULL DEFAULT 0,
                    is_manual INTEGER NOT NULL DEFAULT 0,
                    note TEXT NOT NULL DEFAULT ''
                );
                ",
            )
            .expect("seed legacy schema");
        }
        let db = Database::open(&tmp).expect("legacy db should migrate cleanly without panic");
        assert!(db.list_videos().unwrap().is_empty());
        assert!(db.list_watch_sessions().unwrap().is_empty());
        assert!(db.list_bookmarks(None).unwrap().is_empty());
        let _ = std::fs::remove_file(&tmp);
    }

    #[test]
    fn preview_caching_completeness_and_incremental_backup_merge() {
        let dir = std::env::temp_dir().join(format!("weakplayer-inc-test-{}", now_ts()));
        let _ = std::fs::create_dir_all(&dir);
        let cover_file = dir.join("SSIS-001_cover.jpg");
        let preview_file = dir.join("SSIS-001_01.jpg");
        std::fs::write(&cover_file, b"coverdata").unwrap();
        std::fs::write(&preview_file, b"previewdata").unwrap();

        let mut meta = VideoMetadata {
            video_path: "/tmp/SSIS-001.mp4".into(),
            number: "SSIS-001".into(),
            title: Some("Test Title".into()),
            origin_title: None,
            cover_path: Some(cover_file.to_string_lossy().into_owned()),
            poster_path: None,
            cover_url: None,
            plot: Some("Nice plot".into()),
            actors: vec!["Actor A".into()],
            actors_photo: HashMap::new(),
            director: None,
            studio: None,
            publisher: None,
            series: None,
            genres: vec![],
            runtime: None,
            release_date: None,
            score: None,
            preview_pics: vec!["https://example.com/p1.jpg".into()],
            preview_video: None,
            magnet: None,
            source: Some("javbus".into()),
            uncensored: false,
            url: None,
            field_sources: HashMap::new(),
            scraped_at: 100,
        };
        // Uncached remote preview URLs should be detected as incomplete
        assert!(is_metadata_incomplete(&meta));

        // Once cached locally, metadata becomes complete
        let db_path = dir.join("live.sqlite");
        let mut db = Database::open(&db_path).unwrap();
        meta.preview_pics = vec![preview_file.to_string_lossy().into_owned()];
        assert!(!is_metadata_incomplete(&meta));
        db.upsert_metadata_with_mode(&meta, false).unwrap();

        // Additive merge must never downgrade locally cached previews back to remote URLs
        let mut remote_only = meta.clone();
        remote_only.preview_pics = vec!["https://example.com/p1.jpg".into()];
        let merged = db.upsert_metadata_with_mode(&remote_only, false).unwrap();
        assert_eq!(merged.preview_pics, vec![preview_file.to_string_lossy().into_owned()]);

        // Smart incremental backup import preserves local OS binary paths & newer local reviews
        let mut local_cfg = db.load_config();
        local_cfg.libmpv_path = Some("/opt/homebrew/lib/libmpv.2.dylib".into());
        db.save_config(&local_cfg).unwrap();
        db.upsert_review(&VideoReview {
            video_path: "/tmp/SSIS-001.mp4".into(),
            rating: Some(5.0),
            short_review: "local newer".into(),
            full_review: String::new(),
            favorite_scenes: String::new(),
            quotes: String::new(),
            feelings: String::new(),
            recommended: Some(true),
            tags: String::new(),
            updated_at: 9999,
        })
        .unwrap();

        let incoming_backup = serde_json::json!({
            "config": { "libmpvPath": "C:\\mpv\\libmpv-2.dll", "theme": "dark" },
            "reviews": [{
                "videoPath": "/tmp/SSIS-001.mp4",
                "rating": 2.0,
                "shortReview": "older backup review",
                "fullReview": "",
                "favoriteScenes": "",
                "quotes": "",
                "feelings": "",
                "recommended": false,
                "tags": "",
                "updatedAt": 100
            }]
        })
        .to_string();
        db.import_backup_json(&incoming_backup).unwrap();

        let after_cfg = db.load_config();
        assert_eq!(after_cfg.libmpv_path.as_deref(), Some("/opt/homebrew/lib/libmpv.2.dylib"));
        let revs = db.list_reviews().unwrap();
        assert_eq!(revs[0].short_review, "local newer");
        assert_eq!(revs[0].rating, Some(5.0));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
