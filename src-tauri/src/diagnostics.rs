//! 内置诊断日志系统（#24）：捕获 libmpv warn/error、播放异常、扫描/转码与底层引擎信息，
//! 支持内存滚动队列 + 本地持久化滚动日志文件 + 一键导出。

use std::{
    collections::VecDeque,
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

const MAX_ENTRIES: usize = 600;
const MAX_LOG_FILE_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: u64,
    pub timestamp: i64,
    pub level: String, // "error" | "warn" | "info"
    pub source: String,
    pub message: String,
}

struct Logger {
    entries: Mutex<VecDeque<LogEntry>>,
    log_file: Mutex<Option<PathBuf>>,
    next_id: AtomicU64,
}

static GLOBAL_LOGGER: OnceLock<Logger> = OnceLock::new();

fn logger() -> &'static Logger {
    GLOBAL_LOGGER.get_or_init(|| Logger {
        entries: Mutex::new(VecDeque::with_capacity(MAX_ENTRIES)),
        log_file: Mutex::new(None),
        next_id: AtomicU64::new(1),
    })
}

fn now_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn init(log_path: PathBuf) {
    if let Some(parent) = log_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > MAX_LOG_FILE_BYTES {
            let rotated = log_path.with_extension("log.old");
            let _ = fs::rename(&log_path, rotated);
        }
    }
    *logger().log_file.lock().unwrap() = Some(log_path);
    push("info", "app", "weakPlayer 启动并初始化诊断日志");
}

pub fn push(level: &str, source: &str, message: impl Into<String>) {
    let msg = message.into();
    let trimmed = msg.trim();
    if trimmed.is_empty() {
        return;
    }
    let norm_level = match level.to_ascii_lowercase().as_str() {
        "fatal" | "error" | "err" => "error",
        "warn" | "warning" => "warn",
        _ => "info",
    };
    let entry = LogEntry {
        id: logger().next_id.fetch_add(1, Ordering::Relaxed),
        timestamp: now_ts(),
        level: norm_level.to_string(),
        source: source.to_string(),
        message: trimmed.to_string(),
    };

    if let Ok(mut buf) = logger().entries.lock() {
        if buf.len() >= MAX_ENTRIES {
            buf.pop_front();
        }
        buf.push_back(entry.clone());
    }

    if let Ok(guard) = logger().log_file.lock() {
        if let Some(ref path) = *guard {
            if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(
                    file,
                    "[{}][{}][{}] {}",
                    entry.timestamp,
                    entry.level.to_uppercase(),
                    entry.source,
                    entry.message
                );
            }
        }
    }
}

pub fn list() -> Vec<LogEntry> {
    logger()
        .entries
        .lock()
        .map(|buf| buf.iter().cloned().collect())
        .unwrap_or_default()
}

pub fn clear() {
    if let Ok(mut buf) = logger().entries.lock() {
        buf.clear();
    }
    if let Ok(guard) = logger().log_file.lock() {
        if let Some(ref path) = *guard {
            let _ = fs::write(path, "");
        }
    }
}

pub fn log_file_path() -> Option<String> {
    logger()
        .log_file
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|p| p.to_string_lossy().into_owned()))
}

pub fn export_text() -> String {
    let entries = list();
    let mut out = String::from("# weakPlayer 诊断日志导出\n\n");
    for e in entries {
        out.push_str(&format!(
            "[{}] [{}] [{}] {}\n",
            e.timestamp,
            e.level.to_uppercase(),
            e.source,
            e.message
        ));
    }
    out
}
