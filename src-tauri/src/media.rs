//! 系统媒体键与「正在播放」控制中心同步（基于 souvlaki）。

use std::{sync::Mutex, time::Duration};

use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig};
use tauri::{AppHandle, Emitter, Manager};

struct Controls(Mutex<MediaControls>);

pub fn init(app: &tauri::App) {
    #[cfg(windows)]
    let hwnd = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as *mut std::ffi::c_void);
    #[cfg(not(windows))]
    let hwnd = None;

    let config = PlatformConfig {
        dbus_name: "weakplayer",
        display_name: "weakPlayer",
        hwnd,
    };
    let Ok(mut controls) = MediaControls::new(config) else {
        return;
    };
    let handle = app.handle().clone();
    let attached = controls.attach(move |event| {
        let action = match event {
            MediaControlEvent::Play => "play",
            MediaControlEvent::Pause => "pause",
            MediaControlEvent::Toggle => "toggle",
            MediaControlEvent::Next => "next",
            MediaControlEvent::Previous => "previous",
            _ => return,
        };
        let _ = handle.emit_to("main", "media-key", action);
    });
    if attached.is_ok() {
        app.manage(Controls(Mutex::new(controls)));
    }
}

fn with_controls(app: &AppHandle, f: impl FnOnce(&mut MediaControls) + Send + 'static) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(controls) = handle.try_state::<Controls>() {
            f(&mut controls.0.lock().unwrap());
        }
    });
}

pub fn set_metadata(app: &AppHandle, title: &str, subtitle: &str, duration: f64) {
    let (title, subtitle) = (title.to_string(), subtitle.to_string());
    with_controls(app, move |c| {
        let _ = c.set_metadata(MediaMetadata {
            title: Some(&title),
            artist: Some(&subtitle),
            duration: (duration > 0.0).then(|| Duration::from_secs_f64(duration)),
            ..Default::default()
        });
    });
}

pub fn set_playback(app: &AppHandle, paused: bool, position: f64) {
    with_controls(app, move |c| {
        let progress = Some(MediaPosition(Duration::from_secs_f64(position.max(0.0))));
        let _ = c.set_playback(if paused {
            MediaPlayback::Paused { progress }
        } else {
            MediaPlayback::Playing { progress }
        });
    });
}

pub fn set_stopped(app: &AppHandle) {
    with_controls(app, |c| {
        let _ = c.set_playback(MediaPlayback::Stopped);
    });
}
