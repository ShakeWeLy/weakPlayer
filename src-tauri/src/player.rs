//! Embedded `libmpv` video player engine.
//! - macOS: renders via `mpv_render_context` into a native `CAOpenGLLayer` (`WeakMpvView`)
//!   placed directly behind the transparent `WKWebView`.
//! - Windows / Linux: embeds via native `wid` handle behind the transparent webview.

use std::{
    ffi::{c_int, c_void, CStr},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    db::AppConfig,
    diagnostics,
    mpv_ffi::{
        self, LibMpv, MpvEventEndFile, MpvEventLogMessage, MpvEventProperty, MpvHandle,
        MPV_END_FILE_REASON_EOF, MPV_END_FILE_REASON_ERROR, MPV_EVENT_END_FILE,
        MPV_EVENT_FILE_LOADED, MPV_EVENT_LOG_MESSAGE, MPV_EVENT_NONE, MPV_EVENT_PLAYBACK_RESTART,
        MPV_EVENT_PROPERTY_CHANGE, MPV_EVENT_SHUTDOWN, MPV_EVENT_START_FILE, MPV_FORMAT_DOUBLE,
        MPV_FORMAT_FLAG, MPV_FORMAT_INT64, MPV_FORMAT_STRING,
    },
};

#[cfg(target_os = "macos")]
extern "C" {
    fn wp_macos_attach_view(ns_window_ptr: *mut c_void) -> *mut c_void;
    fn wp_macos_attach_slot_view(ns_window_ptr: *mut c_void) -> *mut c_void;
    fn wp_macos_set_view_frame(view_handle: *mut c_void, x: f64, y: f64, w: f64, h: f64);
    fn wp_macos_init_render(
        view_handle: *mut c_void,
        mpv_handle_ptr: *mut c_void,
        fns: *const mpv_ffi::WpMpvRenderFns,
    );
    fn wp_macos_set_visible(view_handle: *mut c_void, visible: c_int);
    fn wp_macos_destroy_render(view_handle: *mut c_void);
    fn wp_macos_release_view(view_handle: *mut c_void);
    fn wp_macos_set_sleep_prevented(prevent: c_int);
}

pub fn set_sleep_prevented(prevent: bool) {
    #[cfg(target_os = "macos")]
    unsafe {
        wp_macos_set_sleep_prevented(if prevent { 1 } else { 0 });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = prevent;
}

#[derive(Clone, Copy)]
pub struct NativeViewHandle(pub *mut c_void);
unsafe impl Send for NativeViewHandle {}
unsafe impl Sync for NativeViewHandle {}

impl Default for NativeViewHandle {
    fn default() -> Self {
        Self(std::ptr::null_mut())
    }
}

#[cfg(target_os = "macos")]
pub fn attach_macos_view(ns_window_ptr: *mut c_void) -> NativeViewHandle {
    NativeViewHandle(unsafe { wp_macos_attach_view(ns_window_ptr) })
}

#[cfg(target_os = "macos")]
pub fn attach_macos_slot_view(ns_window_ptr: *mut c_void) -> NativeViewHandle {
    NativeViewHandle(unsafe { wp_macos_attach_slot_view(ns_window_ptr) })
}

#[cfg(target_os = "macos")]
pub fn set_macos_view_frame(handle: NativeViewHandle, x: f64, y: f64, w: f64, h: f64) {
    if !handle.0.is_null() {
        unsafe { wp_macos_set_view_frame(handle.0, x, y, w, h) };
    }
}

#[cfg(target_os = "macos")]
pub fn set_macos_view_visible(handle: NativeViewHandle, visible: bool) {
    if !handle.0.is_null() {
        unsafe { wp_macos_set_visible(handle.0, if visible { 1 } else { 0 }) };
    }
}

#[cfg(target_os = "macos")]
pub fn release_macos_view(handle: NativeViewHandle) {
    if !handle.0.is_null() {
        unsafe { wp_macos_release_view(handle.0) };
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaTrack {
    pub id: i64,
    pub track_type: String,
    pub title: String,
    pub lang: String,
    pub codec: String,
    pub channels: i64,
    pub external: bool,
    pub external_filename: Option<String>,
    pub selected: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub title: String,
    pub time: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackInfo {
    pub video_codec: String,
    pub audio_codec: String,
    pub width: i64,
    pub height: i64,
    pub fps: f64,
    pub hwdec_current: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlayerStatus {
    pub path: Option<String>,
    pub time_pos: f64,
    pub duration: f64,
    pub paused: bool,
    pub buffering: bool,
    pub eof_reached: bool,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub sid: String,
    pub secondary_sid: String,
    pub aid: String,
    pub sub_delay: f64,
    pub sub_scale: f64,
    pub sub_pos: i64,
    pub sub_font: String,
    pub sub_color: String,
    pub sub_border_size: f64,
    pub sub_back_alpha: f64,
    pub sub_codepage: String,
    pub sub_ass_override: bool,
    pub audio_delay: f64,
    pub ab_loop_a: Option<f64>,
    pub ab_loop_b: Option<f64>,
    pub aspect: String,
    pub fill_mode: String, // "fit" | "stretch" | "crop"
    pub rotate: i64,
    pub hflip: bool,
    pub vflip: bool,
    pub brightness: i64,
    pub contrast: i64,
    pub saturation: i64,
    pub gamma: i64,
    pub hwdec: String,
    pub tracks: Vec<MediaTrack>,
    pub chapters: Vec<Chapter>,
    pub info: PlaybackInfo,
}

impl Default for PlayerStatus {
    fn default() -> Self {
        Self {
            path: None,
            time_pos: 0.0,
            duration: 0.0,
            paused: true,
            buffering: false,
            eof_reached: false,
            volume: 100.0,
            muted: false,
            speed: 1.0,
            sid: "auto".into(),
            secondary_sid: "no".into(),
            aid: "auto".into(),
            sub_delay: 0.0,
            sub_scale: 1.0,
            sub_pos: 100,
            sub_font: "".into(),
            sub_color: "#FFFFFF".into(),
            sub_border_size: 2.2,
            sub_back_alpha: 0.0,
            sub_codepage: "auto".into(),
            sub_ass_override: false,
            audio_delay: 0.0,
            ab_loop_a: None,
            ab_loop_b: None,
            aspect: "-1".into(),
            fill_mode: "fit".into(),
            rotate: 0,
            hflip: false,
            vflip: false,
            brightness: 0,
            contrast: 0,
            saturation: 0,
            gamma: 0,
            hwdec: "auto".into(),
            tracks: Vec::new(),
            chapters: Vec::new(),
            info: PlaybackInfo::default(),
        }
    }
}

#[derive(Debug)]
pub enum PlayerEvent {
    Status(PlayerStatus),
    Ended,
    Error(String),
}

struct HandlePtr(*mut MpvHandle);
unsafe impl Send for HandlePtr {}
unsafe impl Sync for HandlePtr {}

pub struct MpvPlayer {
    lib: Arc<LibMpv>,
    handle: HandlePtr,
    status: Arc<Mutex<PlayerStatus>>,
    running: Arc<AtomicBool>,
    event_thread: Option<JoinHandle<()>>,
    #[cfg(target_os = "macos")]
    macos_view: NativeViewHandle,
}

unsafe impl Send for MpvPlayer {}
unsafe impl Sync for MpvPlayer {}

fn alpha_to_mpv_back_color(alpha: f64) -> String {
    let a = (alpha.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{a:02X}120D1C")
}

impl MpvPlayer {
    pub fn start(
        lib_path: PathBuf,
        cfg: &AppConfig,
        screenshot_dir: Option<String>,
        native_view: NativeViewHandle,
        wid_fallback: Option<i64>,
        on_event: impl Fn(PlayerEvent) + Send + 'static,
    ) -> Result<Self, String> {
        let lib = Arc::new(LibMpv::load(&lib_path)?);
        let raw_handle = lib.create()?;

        let _ = lib.set_option_string(raw_handle, "config", "no");
        let _ = lib.set_option_string(raw_handle, "idle", "yes");
        let _ = lib.set_option_string(raw_handle, "keep-open", "yes");
        let _ = lib.set_option_string(raw_handle, "terminal", "no");
        let _ = lib.set_option_string(raw_handle, "osc", "no");
        let _ = lib.set_option_string(raw_handle, "osd-level", "0");
        let _ = lib.set_option_string(raw_handle, "input-default-bindings", "no");
        let _ = lib.set_option_string(raw_handle, "input-vo-keyboard", "no");
        let _ = lib.set_option_string(raw_handle, "audio-pitch-correction", "yes");
        let _ = lib.set_option_string(
            raw_handle,
            "sub-auto",
            if cfg.auto_load_subs { "fuzzy" } else { "no" },
        );
        let _ = lib.set_option_string(raw_handle, "sub-codepage", &cfg.sub_codepage);
        let _ = lib.set_option_string(
            raw_handle,
            "sub-ass-override",
            if cfg.sub_ass_override { "force" } else { "no" },
        );
        let _ = lib.set_option_string(raw_handle, "sub-font-size", "46");
        let _ = lib.set_option_string(raw_handle, "sub-scale", &format!("{:.2}", cfg.sub_scale));
        let _ = lib.set_option_string(raw_handle, "sub-pos", &cfg.sub_pos.to_string());
        let _ = lib.set_option_string(raw_handle, "sub-border-size", &format!("{:.2}", cfg.sub_border_size));
        let _ = lib.set_option_string(raw_handle, "sub-shadow-offset", "1");
        let _ = lib.set_option_string(raw_handle, "sub-color", &cfg.sub_color);
        let _ = lib.set_option_string(raw_handle, "sub-border-color", "#C8140E20");
        let _ = lib.set_option_string(
            raw_handle,
            "sub-back-color",
            &alpha_to_mpv_back_color(cfg.sub_back_alpha),
        );
        if !cfg.sub_font.trim().is_empty() {
            let _ = lib.set_option_string(raw_handle, "sub-font", cfg.sub_font.trim());
        }
        if !cfg.default_sub_lang.trim().is_empty() {
            let _ = lib.set_option_string(raw_handle, "slang", cfg.default_sub_lang.trim());
        }
        if !cfg.default_audio_lang.trim().is_empty() {
            let _ = lib.set_option_string(raw_handle, "alang", cfg.default_audio_lang.trim());
        }
        let _ = lib.set_option_string(raw_handle, "video-aspect-override", &cfg.default_aspect);
        let _ = lib.set_option_string(raw_handle, "speed", &format!("{:.2}", cfg.default_speed.clamp(0.25, 4.0)));
        let _ = lib.set_option_string(raw_handle, "volume", &format!("{:.1}", cfg.volume.clamp(0.0, 150.0)));

        // MPEG-TS / transport stream smooth seeking
        let _ = lib.set_option_string(raw_handle, "cache", "yes");
        let _ = lib.set_option_string(raw_handle, "demuxer-seekable-cache", "yes");
        let _ = lib.set_option_string(raw_handle, "force-seekable", "yes");
        let _ = lib.set_option_string(raw_handle, "demuxer-max-bytes", "150MiB");
        let _ = lib.set_option_string(raw_handle, "hr-seek", "yes");
        let _ = lib.set_option_string(raw_handle, "screenshot-format", "png");
        if let Some(dir) = screenshot_dir {
            let _ = lib.set_option_string(raw_handle, "screenshot-directory", &dir);
        }

        #[cfg(target_os = "macos")]
        {
            let _ = wid_fallback;
            lib.set_option_string(raw_handle, "vo", "libmpv")?;
            let hw = if cfg.hwdec { "auto-copy" } else { "no" };
            let _ = lib.set_option_string(raw_handle, "hwdec", hw);
        }

        #[cfg(not(target_os = "macos"))]
        {
            let _ = native_view;
            if let Some(wid) = wid_fallback {
                let _ = lib.set_option_string(raw_handle, "wid", &wid.to_string());
            }
            let _ = lib.set_option_string(raw_handle, "vo", "gpu");
            let hw = if cfg.hwdec { "auto-safe" } else { "no" };
            let _ = lib.set_option_string(raw_handle, "hwdec", hw);
        }

        if let Err(e) = lib.initialize(raw_handle) {
            lib.terminate_destroy(raw_handle);
            diagnostics::push("error", "mpv", format!("mpv_initialize 失败：{e}"));
            return Err(format!("mpv_initialize 失败：{e}"));
        }
        let _ = lib.request_log_messages(raw_handle, "warn");

        #[cfg(target_os = "macos")]
        if !native_view.0.is_null() {
            unsafe {
                wp_macos_init_render(native_view.0, raw_handle.cast(), &lib.render_fns);
            }
        }

        let observed: &[(&str, c_int)] = &[
            ("time-pos", MPV_FORMAT_DOUBLE),
            ("duration", MPV_FORMAT_DOUBLE),
            ("pause", MPV_FORMAT_FLAG),
            ("paused-for-cache", MPV_FORMAT_FLAG),
            ("eof-reached", MPV_FORMAT_FLAG),
            ("volume", MPV_FORMAT_DOUBLE),
            ("mute", MPV_FORMAT_FLAG),
            ("speed", MPV_FORMAT_DOUBLE),
            ("sid", MPV_FORMAT_STRING),
            ("secondary-sid", MPV_FORMAT_STRING),
            ("aid", MPV_FORMAT_STRING),
            ("sub-delay", MPV_FORMAT_DOUBLE),
            ("sub-scale", MPV_FORMAT_DOUBLE),
            ("sub-pos", MPV_FORMAT_INT64),
            ("audio-delay", MPV_FORMAT_DOUBLE),
            ("ab-loop-a", MPV_FORMAT_STRING),
            ("ab-loop-b", MPV_FORMAT_STRING),
            ("video-aspect-override", MPV_FORMAT_STRING),
            ("video-rotate", MPV_FORMAT_INT64),
            ("brightness", MPV_FORMAT_INT64),
            ("contrast", MPV_FORMAT_INT64),
            ("saturation", MPV_FORMAT_INT64),
            ("gamma", MPV_FORMAT_INT64),
            ("hwdec-current", MPV_FORMAT_STRING),
            ("track-list/count", MPV_FORMAT_INT64),
        ];
        for (idx, (prop, fmt)) in observed.iter().enumerate() {
            let _ = lib.observe_property(raw_handle, (idx + 1) as u64, prop, *fmt);
        }

        let initial = PlayerStatus {
            volume: cfg.volume,
            speed: cfg.default_speed,
            sub_font: cfg.sub_font.clone(),
            sub_scale: cfg.sub_scale,
            sub_color: cfg.sub_color.clone(),
            sub_border_size: cfg.sub_border_size,
            sub_back_alpha: cfg.sub_back_alpha,
            sub_pos: cfg.sub_pos,
            sub_codepage: cfg.sub_codepage.clone(),
            sub_ass_override: cfg.sub_ass_override,
            aspect: cfg.default_aspect.clone(),
            hwdec: if cfg.hwdec { "auto".into() } else { "no".into() },
            ..Default::default()
        };
        let status = Arc::new(Mutex::new(initial));
        let running = Arc::new(AtomicBool::new(true));

        let ev_lib = lib.clone();
        let ev_handle = HandlePtr(raw_handle);
        let ev_status = status.clone();
        let ev_running = running.clone();

        let event_thread = thread::spawn(move || {
            let ev_handle = ev_handle;
            let mut last_time_emit = Instant::now() - Duration::from_secs(1);
            let mut prev_eof = false;

            while ev_running.load(Ordering::Relaxed) {
                let ev_ptr = ev_lib.wait_event(ev_handle.0, 0.25);
                if ev_ptr.is_null() {
                    continue;
                }
                let ev = unsafe { &*ev_ptr };
                match ev.event_id {
                    MPV_EVENT_NONE => continue,
                    MPV_EVENT_SHUTDOWN => break,
                    MPV_EVENT_LOG_MESSAGE => {
                        if !ev.data.is_null() {
                            let log = unsafe { &*(ev.data as *const MpvEventLogMessage) };
                            let prefix = if log.prefix.is_null() {
                                "mpv".to_string()
                            } else {
                                unsafe { CStr::from_ptr(log.prefix).to_string_lossy().into_owned() }
                            };
                            let level = if log.level.is_null() {
                                "warn".to_string()
                            } else {
                                unsafe { CStr::from_ptr(log.level).to_string_lossy().into_owned() }
                            };
                            let text = if log.text.is_null() {
                                String::new()
                            } else {
                                unsafe { CStr::from_ptr(log.text).to_string_lossy().into_owned() }
                            };
                            diagnostics::push(&level, &format!("mpv/{prefix}"), text);
                        }
                    }
                    MPV_EVENT_START_FILE => {
                        prev_eof = false;
                        if let Ok(mut st) = ev_status.lock() {
                            st.eof_reached = false;
                            st.buffering = true;
                        }
                    }
                    MPV_EVENT_FILE_LOADED | MPV_EVENT_PLAYBACK_RESTART => {
                        let tracks = query_tracks(&ev_lib, ev_handle.0);
                        let chapters = query_chapters(&ev_lib, ev_handle.0);
                        let info = query_info(&ev_lib, ev_handle.0);
                        let snapshot = {
                            let mut st = ev_status.lock().unwrap();
                            st.buffering = false;
                            st.tracks = tracks;
                            st.chapters = chapters;
                            st.info = info;
                            if let Some(d) = ev_lib
                                .get_property_string(ev_handle.0, "duration")
                                .and_then(|s| s.parse::<f64>().ok())
                            {
                                st.duration = d;
                            }
                            if let Some(sid) = ev_lib.get_property_string(ev_handle.0, "sid") {
                                st.sid = sid;
                            }
                            if let Some(aid) = ev_lib.get_property_string(ev_handle.0, "aid") {
                                st.aid = aid;
                            }
                            if let Some(p) = ev_lib.get_property_string(ev_handle.0, "pause") {
                                st.paused = p == "yes" || p == "true" || p == "1";
                            }
                            st.clone()
                        };
                        on_event(PlayerEvent::Status(snapshot));
                    }
                    MPV_EVENT_END_FILE => {
                        if let Ok(mut st) = ev_status.lock() {
                            st.buffering = false;
                        }
                        if !ev.data.is_null() {
                            let end = unsafe { &*(ev.data as *const MpvEventEndFile) };
                            if end.reason == MPV_END_FILE_REASON_EOF {
                                on_event(PlayerEvent::Ended);
                            } else if end.reason == MPV_END_FILE_REASON_ERROR {
                                let msg = ev_lib.err_msg(end.error);
                                diagnostics::push("error", "mpv", format!("播放异常终止：{msg}"));
                                on_event(PlayerEvent::Error(msg));
                            }
                        }
                    }
                    MPV_EVENT_PROPERTY_CHANGE => {
                        if ev.data.is_null() {
                            continue;
                        }
                        let prop = unsafe { &*(ev.data as *const MpvEventProperty) };
                        if prop.name.is_null() {
                            continue;
                        }
                        let name = unsafe { CStr::from_ptr(prop.name).to_string_lossy() };

                        let mut is_time_only = false;
                        let mut trigger_eof = false;
                        let mut requery_tracks = false;

                        {
                            let mut st = ev_status.lock().unwrap();
                            match name.as_ref() {
                                "time-pos" => {
                                    if let Some(v) = read_double(prop) {
                                        st.time_pos = v;
                                        is_time_only = true;
                                    }
                                }
                                "duration" => {
                                    if let Some(v) = read_double(prop) {
                                        st.duration = v;
                                    }
                                }
                                "pause" => {
                                    if let Some(v) = read_flag(prop) {
                                        st.paused = v;
                                    }
                                }
                                "paused-for-cache" => {
                                    if let Some(v) = read_flag(prop) {
                                        st.buffering = v;
                                    }
                                }
                                "eof-reached" => {
                                    if let Some(v) = read_flag(prop) {
                                        st.eof_reached = v;
                                        if v && !prev_eof && st.path.is_some() {
                                            trigger_eof = true;
                                        }
                                        prev_eof = v;
                                    }
                                }
                                "volume" => {
                                    if let Some(v) = read_double(prop) {
                                        st.volume = v;
                                    }
                                }
                                "mute" => {
                                    if let Some(v) = read_flag(prop) {
                                        st.muted = v;
                                    }
                                }
                                "speed" => {
                                    if let Some(v) = read_double(prop) {
                                        st.speed = v;
                                    }
                                }
                                "sid" => {
                                    st.sid = read_string(prop).unwrap_or_else(|| "no".into());
                                    requery_tracks = true;
                                }
                                "secondary-sid" => {
                                    st.secondary_sid = read_string(prop).unwrap_or_else(|| "no".into());
                                }
                                "aid" => {
                                    st.aid = read_string(prop).unwrap_or_else(|| "no".into());
                                    requery_tracks = true;
                                }
                                "sub-delay" => {
                                    if let Some(v) = read_double(prop) {
                                        st.sub_delay = v;
                                    }
                                }
                                "sub-scale" => {
                                    if let Some(v) = read_double(prop) {
                                        st.sub_scale = v;
                                    }
                                }
                                "sub-pos" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.sub_pos = v;
                                    }
                                }
                                "audio-delay" => {
                                    if let Some(v) = read_double(prop) {
                                        st.audio_delay = v;
                                    }
                                }
                                "ab-loop-a" => {
                                    st.ab_loop_a = read_string(prop).and_then(|s| s.parse::<f64>().ok());
                                }
                                "ab-loop-b" => {
                                    st.ab_loop_b = read_string(prop).and_then(|s| s.parse::<f64>().ok());
                                }
                                "video-aspect-override" => {
                                    st.aspect = read_string(prop).unwrap_or_else(|| "-1".into());
                                }
                                "video-rotate" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.rotate = v;
                                    }
                                }
                                "brightness" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.brightness = v;
                                    }
                                }
                                "contrast" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.contrast = v;
                                    }
                                }
                                "saturation" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.saturation = v;
                                    }
                                }
                                "gamma" => {
                                    if let Some(v) = read_i64(prop) {
                                        st.gamma = v;
                                    }
                                }
                                "hwdec-current" => {
                                    st.info.hwdec_current = read_string(prop).unwrap_or_default();
                                }
                                "track-list/count" => {
                                    requery_tracks = true;
                                }
                                _ => {}
                            }
                        }

                        if requery_tracks {
                            let tracks = query_tracks(&ev_lib, ev_handle.0);
                            ev_status.lock().unwrap().tracks = tracks;
                        }

                        if is_time_only {
                            if last_time_emit.elapsed() >= Duration::from_millis(180) {
                                last_time_emit = Instant::now();
                                let snap = ev_status.lock().unwrap().clone();
                                on_event(PlayerEvent::Status(snap));
                            }
                        } else {
                            let snap = ev_status.lock().unwrap().clone();
                            on_event(PlayerEvent::Status(snap));
                        }

                        if trigger_eof {
                            on_event(PlayerEvent::Ended);
                        }
                    }
                    _ => {}
                }
            }
        });

        Ok(Self {
            lib,
            handle: HandlePtr(raw_handle),
            status,
            running,
            event_thread: Some(event_thread),
            #[cfg(target_os = "macos")]
            macos_view: native_view,
        })
    }

    pub fn status(&self) -> PlayerStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn apply_config(&self, cfg: &AppConfig) {
        let _ = self.lib.set_property_string(
            self.handle.0,
            "sub-auto",
            if cfg.auto_load_subs { "fuzzy" } else { "no" },
        );
        if !cfg.default_sub_lang.trim().is_empty() {
            let _ = self.lib.set_property_string(self.handle.0, "slang", cfg.default_sub_lang.trim());
        }
        if !cfg.default_audio_lang.trim().is_empty() {
            let _ = self.lib.set_property_string(self.handle.0, "alang", cfg.default_audio_lang.trim());
        }
        let _ = self.set_hwdec(cfg.hwdec);
        let _ = self.set_sub_style(
            Some(&cfg.sub_font),
            Some(&cfg.sub_color),
            Some(cfg.sub_border_size),
            Some(cfg.sub_back_alpha),
        );
        let _ = self.set_sub_scale(cfg.sub_scale);
        let _ = self.set_sub_pos(cfg.sub_pos);
        let _ = self.set_sub_codepage(&cfg.sub_codepage);
        let _ = self.set_sub_ass_override(cfg.sub_ass_override);
    }

    pub fn load_file(
        &self,
        path: &str,
        start: f64,
        paused: bool,
        preferred_sid: Option<&str>,
        preferred_secondary_sid: Option<&str>,
        preferred_aid: Option<&str>,
        preferred_sub_delay: f64,
        default_speed: f64,
    ) -> Result<(), String> {
        {
            let mut st = self.status.lock().unwrap();
            st.path = Some(path.to_string());
            st.time_pos = start.max(0.0);
            st.paused = paused;
            st.eof_reached = false;
            st.buffering = true;
            st.ab_loop_a = None;
            st.ab_loop_b = None;
        }
        let _ = self.lib.set_property_string(self.handle.0, "ab-loop-a", "no");
        let _ = self.lib.set_property_string(self.handle.0, "ab-loop-b", "no");
        let _ = self.lib.set_property_string(self.handle.0, "start", &format!("{:.3}", start.max(0.0)));
        let _ = self.lib.set_property_string(self.handle.0, "sid", preferred_sid.unwrap_or("auto"));
        let _ = self
            .lib
            .set_property_string(self.handle.0, "secondary-sid", preferred_secondary_sid.unwrap_or("no"));
        let _ = self.lib.set_property_string(self.handle.0, "aid", preferred_aid.unwrap_or("auto"));
        let _ = self.lib.set_property_double(self.handle.0, "sub-delay", preferred_sub_delay);
        let _ = self.lib.set_property_double(self.handle.0, "speed", default_speed.clamp(0.25, 4.0));
        let _ = self.lib.set_property_flag(self.handle.0, "pause", paused);
        self.lib.command_async(self.handle.0, &["loadfile", path, "replace"])
    }

    pub fn stop(&self) -> Result<(), String> {
        {
            let mut st = self.status.lock().unwrap();
            st.path = None;
            st.time_pos = 0.0;
            st.duration = 0.0;
            st.paused = true;
            st.buffering = false;
            st.tracks.clear();
            st.chapters.clear();
        }
        self.lib.command_async(self.handle.0, &["stop"])
    }

    pub fn set_paused(&self, paused: bool) -> Result<bool, String> {
        let should_restart = if !paused {
            let st = self.status.lock().unwrap();
            st.eof_reached || (st.duration > 1.0 && st.time_pos >= st.duration - 0.4)
        } else {
            false
        };
        if should_restart {
            let _ = self.lib.command_async(self.handle.0, &["seek", "0", "absolute+exact"]);
        }
        self.lib.set_property_flag(self.handle.0, "pause", paused)?;
        {
            let mut st = self.status.lock().unwrap();
            st.paused = paused;
            if should_restart {
                st.eof_reached = false;
                st.time_pos = 0.0;
            }
        }
        Ok(paused)
    }

    pub fn toggle_pause(&self) -> Result<bool, String> {
        let current_paused = self
            .lib
            .get_property_string(self.handle.0, "pause")
            .map(|s| s == "yes" || s == "true" || s == "1")
            .unwrap_or_else(|| self.status.lock().unwrap().paused);
        self.set_paused(!current_paused)
    }

    pub fn seek(&self, position: f64) -> Result<(), String> {
        let pos = format!("{:.3}", position.max(0.0));
        self.lib.command_async(self.handle.0, &["seek", &pos, "absolute+exact"])
    }

    pub fn seek_relative(&self, delta: f64) -> Result<(), String> {
        let d = format!("{:.3}", delta);
        self.lib.command_async(self.handle.0, &["seek", &d, "relative"])
    }

    pub fn frame_step(&self, forward: bool) -> Result<(), String> {
        let cmd = if forward { "frame-step" } else { "frame-back-step" };
        self.lib.command_async(self.handle.0, &[cmd])
    }

    pub fn set_volume(&self, volume: f64) -> Result<(), String> {
        self.lib.set_property_double(self.handle.0, "volume", volume.clamp(0.0, 150.0))
    }

    pub fn set_muted(&self, muted: bool) -> Result<(), String> {
        self.lib.set_property_flag(self.handle.0, "mute", muted)
    }

    pub fn set_speed(&self, speed: f64) -> Result<(), String> {
        self.lib.set_property_double(self.handle.0, "speed", speed.clamp(0.25, 4.0))
    }

    pub fn set_sid(&self, sid: &str) -> Result<(), String> {
        self.lib.set_property_string(self.handle.0, "sid", sid)
    }

    pub fn set_secondary_sid(&self, sid: &str) -> Result<(), String> {
        self.lib.set_property_string(self.handle.0, "secondary-sid", sid)
    }

    pub fn add_subtitle(&self, path: &str) -> Result<(), String> {
        self.lib.command(self.handle.0, &["sub-add", path, "select"])
    }

    pub fn remove_subtitle(&self, sid: i64) -> Result<(), String> {
        self.lib.command(self.handle.0, &["sub-remove", &sid.to_string()])
    }

    pub fn set_sub_delay(&self, seconds: f64) -> Result<(), String> {
        self.lib.set_property_double(self.handle.0, "sub-delay", seconds)
    }

    pub fn set_sub_scale(&self, scale: f64) -> Result<(), String> {
        self.lib.set_property_double(self.handle.0, "sub-scale", scale.clamp(0.3, 3.0))
    }

    pub fn set_sub_pos(&self, pos: i64) -> Result<(), String> {
        self.lib.set_property_i64(self.handle.0, "sub-pos", pos.clamp(0, 100))
    }

    pub fn set_sub_style(
        &self,
        font: Option<&str>,
        color: Option<&str>,
        border_size: Option<f64>,
        back_alpha: Option<f64>,
    ) -> Result<(), String> {
        let mut st = self.status.lock().unwrap();
        if let Some(f) = font {
            st.sub_font = f.trim().to_string();
            let _ = self.lib.set_property_string(
                self.handle.0,
                "sub-font",
                if st.sub_font.is_empty() { "sans-serif" } else { &st.sub_font },
            );
        }
        if let Some(c) = color {
            st.sub_color = c.to_string();
            let _ = self.lib.set_property_string(self.handle.0, "sub-color", c);
        }
        if let Some(b) = border_size {
            let clamped = b.clamp(0.0, 6.0);
            st.sub_border_size = clamped;
            let _ = self.lib.set_property_double(self.handle.0, "sub-border-size", clamped);
        }
        if let Some(a) = back_alpha {
            let clamped = a.clamp(0.0, 1.0);
            st.sub_back_alpha = clamped;
            let _ = self
                .lib
                .set_property_string(self.handle.0, "sub-back-color", &alpha_to_mpv_back_color(clamped));
        }
        Ok(())
    }

    pub fn set_sub_codepage(&self, codepage: &str) -> Result<(), String> {
        self.status.lock().unwrap().sub_codepage = codepage.to_string();
        self.lib.set_property_string(self.handle.0, "sub-codepage", codepage)?;
        let _ = self.lib.command_async(self.handle.0, &["sub-reload"]);
        Ok(())
    }

    pub fn set_sub_ass_override(&self, force: bool) -> Result<(), String> {
        self.status.lock().unwrap().sub_ass_override = force;
        self.lib.set_property_string(
            self.handle.0,
            "sub-ass-override",
            if force { "force" } else { "no" },
        )
    }

    pub fn step_chapter(&self, delta: i64) -> Result<(), String> {
        let d = delta.to_string();
        self.lib.command_async(self.handle.0, &["add", "chapter", &d])
    }

    pub fn set_aid(&self, aid: &str) -> Result<(), String> {
        self.lib.set_property_string(self.handle.0, "aid", aid)
    }

    pub fn add_audio(&self, path: &str) -> Result<(), String> {
        self.lib.command(self.handle.0, &["audio-add", path, "select"])
    }

    pub fn set_audio_delay(&self, seconds: f64) -> Result<(), String> {
        self.lib.set_property_double(self.handle.0, "audio-delay", seconds)
    }

    pub fn set_aspect(&self, aspect: &str) -> Result<(), String> {
        self.lib.set_property_string(self.handle.0, "video-aspect-override", aspect)
    }

    pub fn set_fill_mode(&self, mode: &str) -> Result<(), String> {
        match mode {
            "stretch" => {
                let _ = self.lib.set_property_string(self.handle.0, "keepaspect", "no");
                let _ = self.lib.set_property_double(self.handle.0, "panscan", 0.0);
            }
            "crop" => {
                let _ = self.lib.set_property_string(self.handle.0, "keepaspect", "yes");
                let _ = self.lib.set_property_double(self.handle.0, "panscan", 1.0);
            }
            _ => {
                let _ = self.lib.set_property_string(self.handle.0, "keepaspect", "yes");
                let _ = self.lib.set_property_double(self.handle.0, "panscan", 0.0);
            }
        }
        self.status.lock().unwrap().fill_mode = mode.to_string();
        Ok(())
    }

    pub fn set_flip(&self, hflip: bool, vflip: bool) -> Result<(), String> {
        let mut filters = Vec::new();
        if hflip {
            filters.push("hflip");
        }
        if vflip {
            filters.push("vflip");
        }
        let vf = filters.join(",");
        self.lib.set_property_string(self.handle.0, "vf", &vf)?;
        let mut st = self.status.lock().unwrap();
        st.hflip = hflip;
        st.vflip = vflip;
        Ok(())
    }

    pub fn set_rotate(&self, degrees: i64) -> Result<(), String> {
        let deg = ((degrees % 360) + 360) % 360;
        self.lib.set_property_i64(self.handle.0, "video-rotate", deg)
    }

    pub fn set_video_eq(&self, prop: &str, value: i64) -> Result<(), String> {
        if !matches!(prop, "brightness" | "contrast" | "saturation" | "gamma") {
            return Err("不支持的画面属性".into());
        }
        self.lib.set_property_i64(self.handle.0, prop, value.clamp(-100, 100))
    }

    pub fn set_ab_loop(&self, point: &str, value: Option<f64>) -> Result<(), String> {
        let prop = match point {
            "a" => "ab-loop-a",
            "b" => "ab-loop-b",
            _ => return Err("无效的循环点".into()),
        };
        let s = match value {
            Some(v) => format!("{:.3}", v.max(0.0)),
            None => "no".into(),
        };
        self.lib.set_property_string(self.handle.0, prop, &s)
    }

    pub fn set_hwdec(&self, enabled: bool) -> Result<(), String> {
        let val = if cfg!(target_os = "macos") {
            if enabled { "auto-copy" } else { "no" }
        } else if enabled {
            "auto-safe"
        } else {
            "no"
        };
        self.status.lock().unwrap().hwdec = if enabled { "auto".into() } else { "no".into() };
        self.lib.set_property_string(self.handle.0, "hwdec", val)
    }

    pub fn set_loop_file(&self, infinite: bool) -> Result<(), String> {
        self.lib
            .set_property_string(self.handle.0, "loop-file", if infinite { "inf" } else { "no" })
    }

    pub fn screenshot(&self, target_path: &str) -> Result<(), String> {
        self.lib.command(self.handle.0, &["screenshot-to-file", target_path, "subtitles"])
    }
}

impl Drop for MpvPlayer {
    fn drop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        self.lib.wakeup(self.handle.0);
        if let Some(jh) = self.event_thread.take() {
            let _ = jh.join();
        }
        #[cfg(target_os = "macos")]
        if !self.macos_view.0.is_null() {
            unsafe { wp_macos_destroy_render(self.macos_view.0) };
        }
        self.lib.terminate_destroy(self.handle.0);
    }
}

fn read_double(prop: &MpvEventProperty) -> Option<f64> {
    if prop.format == MPV_FORMAT_DOUBLE && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const f64) })
    } else {
        None
    }
}

fn read_flag(prop: &MpvEventProperty) -> Option<bool> {
    if prop.format == MPV_FORMAT_FLAG && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const c_int) != 0 })
    } else {
        None
    }
}

fn read_i64(prop: &MpvEventProperty) -> Option<i64> {
    if prop.format == MPV_FORMAT_INT64 && !prop.data.is_null() {
        Some(unsafe { *(prop.data as *const i64) })
    } else {
        None
    }
}

fn read_string(prop: &MpvEventProperty) -> Option<String> {
    if prop.format == MPV_FORMAT_STRING && !prop.data.is_null() {
        let ptr = unsafe { *(prop.data as *const *const std::ffi::c_char) };
        if !ptr.is_null() {
            return Some(unsafe { CStr::from_ptr(ptr).to_string_lossy().into_owned() });
        }
    }
    None
}

fn query_tracks(lib: &LibMpv, handle: *mut MpvHandle) -> Vec<MediaTrack> {
    let Some(raw) = lib.get_property_string(handle, "track-list") else {
        return Vec::new();
    };
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    items
        .into_iter()
        .filter_map(|v| {
            let id = v.get("id")?.as_i64()?;
            let track_type = v.get("type")?.as_str()?.to_string();
            let title = v.get("title").and_then(Value::as_str).unwrap_or("").to_string();
            let lang = v.get("lang").and_then(Value::as_str).unwrap_or("").to_string();
            let codec = v.get("codec").and_then(Value::as_str).unwrap_or("").to_string();
            let channels = v.get("demux-channel-count").and_then(Value::as_i64).unwrap_or(0);
            let external = v.get("external").and_then(Value::as_bool).unwrap_or(false);
            let external_filename = v
                .get("external-filename")
                .and_then(Value::as_str)
                .map(|s| s.to_string());
            let selected = v.get("selected").and_then(Value::as_bool).unwrap_or(false);
            Some(MediaTrack {
                id,
                track_type,
                title,
                lang,
                codec,
                channels,
                external,
                external_filename,
                selected,
            })
        })
        .collect()
}

fn query_chapters(lib: &LibMpv, handle: *mut MpvHandle) -> Vec<Chapter> {
    let Some(raw) = lib.get_property_string(handle, "chapter-list") else {
        return Vec::new();
    };
    let Ok(Value::Array(items)) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    items
        .into_iter()
        .enumerate()
        .filter_map(|(idx, v)| {
            let time = v.get("time")?.as_f64()?;
            let title = v
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("章节 {}", idx + 1));
            Some(Chapter { title, time })
        })
        .collect()
}

fn query_info(lib: &LibMpv, handle: *mut MpvHandle) -> PlaybackInfo {
    PlaybackInfo {
        video_codec: lib.get_property_string(handle, "video-codec").unwrap_or_default(),
        audio_codec: lib.get_property_string(handle, "audio-codec-name").unwrap_or_default(),
        width: lib
            .get_property_string(handle, "width")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0),
        height: lib
            .get_property_string(handle, "height")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0),
        fps: lib
            .get_property_string(handle, "estimated-vf-fps")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0.0),
        hwdec_current: lib.get_property_string(handle, "hwdec-current").unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_libmpv_and_reads_video_metadata() {
        let Some(lib_path) = mpv_ffi::find_libmpv(None) else {
            return;
        };
        let sample = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../data/test.mp4");
        if !sample.is_file() {
            return;
        }
        let lib = LibMpv::load(&lib_path).expect("load libmpv");
        let h = lib.create().expect("mpv_create");
        lib.set_option_string(h, "vo", "null").unwrap();
        lib.set_option_string(h, "ao", "null").unwrap();
        lib.set_option_string(h, "idle", "yes").unwrap();
        lib.initialize(h).expect("mpv_initialize");
        lib.command(h, &["loadfile", sample.to_str().unwrap(), "replace"]).unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut loaded = false;
        while Instant::now() < deadline {
            let ev_ptr = lib.wait_event(h, 0.2);
            if !ev_ptr.is_null() {
                let ev = unsafe { &*ev_ptr };
                if ev.event_id == MPV_EVENT_FILE_LOADED {
                    loaded = true;
                    break;
                }
            }
        }
        assert!(loaded, "expected MPV_EVENT_FILE_LOADED for sample video");
        let dur: f64 = lib
            .get_property_string(h, "duration")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0.0);
        assert!(dur > 0.0, "expected positive duration from libmpv");
        let tracks = query_tracks(&lib, h);
        assert!(!tracks.is_empty(), "expected non-empty track list");

        // Verify pause / resume toggles libmpv's actual pause property reliably
        lib.set_property_flag(h, "pause", false).unwrap();
        assert_eq!(lib.get_property_string(h, "pause").as_deref(), Some("no"));
        lib.set_property_flag(h, "pause", true).unwrap();
        assert_eq!(lib.get_property_string(h, "pause").as_deref(), Some("yes"));
        lib.set_property_flag(h, "pause", false).unwrap();
        assert_eq!(lib.get_property_string(h, "pause").as_deref(), Some("no"));

        if let Some(ffmpeg) = crate::library::find_binary("ffmpeg", None) {
            let ts_path = std::env::temp_dir().join("weakplayer-sample.ts");
            let ok = std::process::Command::new(ffmpeg)
                .args(["-y", "-v", "error", "-t", "2", "-i"])
                .arg(&sample)
                .args(["-c", "copy", "-f", "mpegts"])
                .arg(&ts_path)
                .status()
                .is_ok_and(|s| s.success());
            if ok && ts_path.is_file() {
                let _ = lib.set_option_string(h, "cache", "yes");
                let _ = lib.set_option_string(h, "demuxer-seekable-cache", "yes");
                let _ = lib.set_option_string(h, "force-seekable", "yes");
                lib.command(h, &["loadfile", ts_path.to_str().unwrap(), "replace"]).unwrap();
                let ts_deadline = Instant::now() + Duration::from_secs(5);
                let mut ts_loaded = false;
                while Instant::now() < ts_deadline {
                    let ev_ptr = lib.wait_event(h, 0.2);
                    if !ev_ptr.is_null() {
                        let ev = unsafe { &*ev_ptr };
                        if ev.event_id == MPV_EVENT_FILE_LOADED {
                            ts_loaded = true;
                            break;
                        }
                    }
                }
                assert!(ts_loaded, "expected MPV_EVENT_FILE_LOADED for .ts file");
                let _ = std::fs::remove_file(&ts_path);
            }
        }

        lib.terminate_destroy(h);
    }
}
