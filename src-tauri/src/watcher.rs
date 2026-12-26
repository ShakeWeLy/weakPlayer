//! 实时文件系统目录监听（#13）：监听已启用的媒体目录变动，防抖后自动刷新媒体库。

use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::db::MediaRoot;

pub struct LibraryWatcher {
    watcher: RecommendedWatcher,
    watched_paths: HashSet<PathBuf>,
    stop: Arc<AtomicBool>,
}

impl LibraryWatcher {
    pub fn start(on_dirty: impl Fn() + Send + 'static) -> Result<Self, String> {
        let (tx, rx) = mpsc::channel::<()>();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = stop.clone();

        let tx_ev = Mutex::new(tx);
        let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Ok(ev) = res else { return };
            let relevant = matches!(
                ev.kind,
                EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            if !relevant {
                return;
            }
            // Ignore hidden files and temporary artifacts
            let any_visible = ev.paths.iter().any(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| !n.starts_with('.'))
            });
            if any_visible {
                if let Ok(guard) = tx_ev.lock() {
                    let _ = guard.send(());
                }
            }
        })
        .map_err(|e| format!("无法创建目录监听器：{e}"))?;

        thread::spawn(move || {
            let debounce = Duration::from_millis(1600);
            let mut pending_since: Option<Instant> = None;

            while !stop_bg.load(Ordering::Relaxed) {
                let wait = match pending_since {
                    Some(t) => debounce.saturating_sub(t.elapsed()),
                    None => Duration::from_secs(2),
                };
                match rx.recv_timeout(wait) {
                    Ok(()) => {
                        pending_since = Some(Instant::now());
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if let Some(t) = pending_since {
                            if t.elapsed() >= debounce {
                                pending_since = None;
                                on_dirty();
                            }
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        Ok(Self {
            watcher,
            watched_paths: HashSet::new(),
            stop,
        })
    }

    pub fn sync_roots(&mut self, roots: &[MediaRoot]) {
        let desired: HashSet<PathBuf> = roots
            .iter()
            .filter(|r| r.enabled)
            .map(|r| PathBuf::from(&r.path))
            .filter(|p| p.is_dir())
            .collect();

        let to_remove: Vec<PathBuf> = self.watched_paths.difference(&desired).cloned().collect();
        for p in to_remove {
            let _ = self.watcher.unwatch(&p);
            self.watched_paths.remove(&p);
        }

        let to_add: Vec<PathBuf> = desired.difference(&self.watched_paths).cloned().collect();
        for p in to_add {
            if self.watcher.watch(&p, RecursiveMode::Recursive).is_ok() {
                self.watched_paths.insert(p);
            }
        }
    }
}

impl Drop for LibraryWatcher {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}
