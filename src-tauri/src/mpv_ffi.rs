//! Dynamic `libmpv` FFI loader (`libloading`).
//! Searches configured path, conda envs, Homebrew, system paths, and bundled libraries
//! so WeakPlayer runs cleanly across macOS, Windows, and Linux without compile-time linking.

use std::{
    ffi::{c_char, c_double, c_int, c_void, CStr, CString},
    path::{Path, PathBuf},
    ptr,
};

use libloading::Library;

pub const MPV_FORMAT_STRING: c_int = 1;
pub const MPV_FORMAT_FLAG: c_int = 3;
pub const MPV_FORMAT_INT64: c_int = 4;
pub const MPV_FORMAT_DOUBLE: c_int = 5;

pub const MPV_EVENT_NONE: c_int = 0;
pub const MPV_EVENT_SHUTDOWN: c_int = 1;
pub const MPV_EVENT_START_FILE: c_int = 6;
pub const MPV_EVENT_END_FILE: c_int = 7;
pub const MPV_EVENT_FILE_LOADED: c_int = 8;
pub const MPV_EVENT_PLAYBACK_RESTART: c_int = 21;
pub const MPV_EVENT_PROPERTY_CHANGE: c_int = 22;
pub const MPV_EVENT_LOG_MESSAGE: c_int = 24;

#[repr(C)]
pub struct MpvEventLogMessage {
    pub prefix: *const c_char,
    pub level: *const c_char,
    pub text: *const c_char,
    pub log_level: c_int,
}

pub const MPV_END_FILE_REASON_EOF: c_int = 0;
pub const MPV_END_FILE_REASON_ERROR: c_int = 4;

#[repr(C)]
pub struct MpvHandle {
    _private: [u8; 0],
}

#[repr(C)]
pub struct MpvEvent {
    pub event_id: c_int,
    pub error: c_int,
    pub reply_userdata: u64,
    pub data: *mut c_void,
}

#[repr(C)]
pub struct MpvEventProperty {
    pub name: *const c_char,
    pub format: c_int,
    pub data: *mut c_void,
}

#[repr(C)]
pub struct MpvEventEndFile {
    pub reason: c_int,
    pub error: c_int,
    pub playlist_entry_id: i64,
    pub playlist_insert_id: i64,
    pub playlist_insert_num_entries: c_int,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct WpMpvRenderFns {
    pub create: *const c_void,
    pub set_update_callback: *const c_void,
    pub update: *const c_void,
    pub render: *const c_void,
    pub report_swap: *const c_void,
    pub free_ctx: *const c_void,
}

unsafe impl Send for WpMpvRenderFns {}
unsafe impl Sync for WpMpvRenderFns {}

type FnCreate = unsafe extern "C" fn() -> *mut MpvHandle;
type FnInitialize = unsafe extern "C" fn(*mut MpvHandle) -> c_int;
type FnTerminateDestroy = unsafe extern "C" fn(*mut MpvHandle);
type FnSetOptionString = unsafe extern "C" fn(*mut MpvHandle, *const c_char, *const c_char) -> c_int;
type FnSetPropertyString = unsafe extern "C" fn(*mut MpvHandle, *const c_char, *const c_char) -> c_int;
type FnSetProperty = unsafe extern "C" fn(*mut MpvHandle, *const c_char, c_int, *mut c_void) -> c_int;
type FnGetPropertyString = unsafe extern "C" fn(*mut MpvHandle, *const c_char) -> *mut c_char;
type FnObserveProperty = unsafe extern "C" fn(*mut MpvHandle, u64, *const c_char, c_int) -> c_int;
type FnCommand = unsafe extern "C" fn(*mut MpvHandle, *const *const c_char) -> c_int;
type FnCommandAsync = unsafe extern "C" fn(*mut MpvHandle, u64, *const *const c_char) -> c_int;
type FnWaitEvent = unsafe extern "C" fn(*mut MpvHandle, c_double) -> *mut MpvEvent;
type FnWakeup = unsafe extern "C" fn(*mut MpvHandle);
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnErrorString = unsafe extern "C" fn(c_int) -> *const c_char;
type FnRequestLogMessages = unsafe extern "C" fn(*mut MpvHandle, *const c_char) -> c_int;

pub struct LibMpv {
    _lib: Library,
    create: FnCreate,
    initialize: FnInitialize,
    terminate_destroy: FnTerminateDestroy,
    set_option_string: FnSetOptionString,
    set_property_string: FnSetPropertyString,
    set_property: FnSetProperty,
    get_property_string: FnGetPropertyString,
    observe_property: FnObserveProperty,
    command: FnCommand,
    command_async: FnCommandAsync,
    wait_event: FnWaitEvent,
    wakeup: FnWakeup,
    free: FnFree,
    error_string: FnErrorString,
    request_log_messages: Option<FnRequestLogMessages>,
    pub render_fns: WpMpvRenderFns,
}

unsafe impl Send for LibMpv {}
unsafe impl Sync for LibMpv {}

pub fn find_libmpv(configured: Option<&str>) -> Option<PathBuf> {
    if let Some(p) = configured.map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }

    let names: &[&str] = if cfg!(target_os = "macos") {
        &["libmpv.2.dylib", "libmpv.dylib", "libmpv.1.dylib"]
    } else if cfg!(target_os = "windows") {
        &["libmpv-2.dll", "mpv-2.dll", "libmpv-1.dll", "mpv-1.dll"]
    } else {
        &["libmpv.so.2", "libmpv.so", "libmpv.so.1"]
    };

    let mut dirs: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            dirs.push(dir.join("bin"));
            dirs.push(dir.to_path_buf());
            dirs.push(dir.join("../Frameworks"));
            dirs.push(dir.join("../Resources"));
            dirs.push(dir.join("lib"));
        }
    }

    if let Some(conda) = std::env::var_os("CONDA_PREFIX") {
        let p = PathBuf::from(conda);
        dirs.push(p.join("lib"));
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
                dirs.push(env.join("lib"));
                dirs.push(env.join("Library/bin"));
                dirs.push(env.join("bin"));
            }
        }
    }

    if cfg!(target_os = "macos") {
        dirs.extend([
            PathBuf::from("/opt/homebrew/lib"),
            PathBuf::from("/usr/local/lib"),
            PathBuf::from("/Applications/IINA.app/Contents/Frameworks"),
        ]);
    } else if cfg!(target_os = "windows") {
        if let Some(path) = std::env::var_os("PATH") {
            dirs.extend(std::env::split_paths(&path));
        }
        dirs.extend([
            PathBuf::from(r"C:\Program Files\mpv"),
            PathBuf::from(r"C:\mpv"),
        ]);
    } else {
        dirs.extend([
            PathBuf::from("/usr/lib"),
            PathBuf::from("/usr/lib/x86_64-linux-gnu"),
            PathBuf::from("/usr/lib/aarch64-linux-gnu"),
            PathBuf::from("/usr/local/lib"),
        ]);
    }

    for dir in dirs {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

impl LibMpv {
    pub fn load(path: &Path) -> Result<Self, String> {
        unsafe {
            let lib = Library::new(path)
                .map_err(|e| format!("加载 libmpv 失败 ({}): {e}", path.display()))?;

            macro_rules! sym {
                ($name:literal, $ty:ty) => {{
                    let s: libloading::Symbol<$ty> = lib
                        .get($name)
                        .map_err(|e| format!("libmpv 缺少符号 {}: {e}", String::from_utf8_lossy($name)))?;
                    *s
                }};
            }

            let create = sym!(b"mpv_create\0", FnCreate);
            let initialize = sym!(b"mpv_initialize\0", FnInitialize);
            let terminate_destroy = sym!(b"mpv_terminate_destroy\0", FnTerminateDestroy);
            let set_option_string = sym!(b"mpv_set_option_string\0", FnSetOptionString);
            let set_property_string = sym!(b"mpv_set_property_string\0", FnSetPropertyString);
            let set_property = sym!(b"mpv_set_property\0", FnSetProperty);
            let get_property_string = sym!(b"mpv_get_property_string\0", FnGetPropertyString);
            let observe_property = sym!(b"mpv_observe_property\0", FnObserveProperty);
            let command = sym!(b"mpv_command\0", FnCommand);
            let command_async = sym!(b"mpv_command_async\0", FnCommandAsync);
            let wait_event = sym!(b"mpv_wait_event\0", FnWaitEvent);
            let wakeup = sym!(b"mpv_wakeup\0", FnWakeup);
            let free = sym!(b"mpv_free\0", FnFree);
            let error_string = sym!(b"mpv_error_string\0", FnErrorString);
            let request_log_messages = lib
                .get::<FnRequestLogMessages>(b"mpv_request_log_messages\0")
                .map(|s| *s)
                .ok();

            let opt_sym = |name: &[u8]| -> *const c_void {
                lib.get::<*const c_void>(name)
                    .map(|s| *s)
                    .unwrap_or(ptr::null())
            };

            let render_fns = WpMpvRenderFns {
                create: opt_sym(b"mpv_render_context_create\0"),
                set_update_callback: opt_sym(b"mpv_render_context_set_update_callback\0"),
                update: opt_sym(b"mpv_render_context_update\0"),
                render: opt_sym(b"mpv_render_context_render\0"),
                report_swap: opt_sym(b"mpv_render_context_report_swap\0"),
                free_ctx: opt_sym(b"mpv_render_context_free\0"),
            };

            Ok(Self {
                _lib: lib,
                create,
                initialize,
                terminate_destroy,
                set_option_string,
                set_property_string,
                set_property,
                get_property_string,
                observe_property,
                command,
                command_async,
                wait_event,
                wakeup,
                free,
                error_string,
                request_log_messages,
                render_fns,
            })
        }
    }

    pub fn err_msg(&self, code: c_int) -> String {
        unsafe {
            let p = (self.error_string)(code);
            if p.is_null() {
                format!("mpv error {code}")
            } else {
                CStr::from_ptr(p).to_string_lossy().into_owned()
            }
        }
    }

    fn check(&self, code: c_int) -> Result<(), String> {
        if code >= 0 {
            Ok(())
        } else {
            Err(self.err_msg(code))
        }
    }

    pub fn create(&self) -> Result<*mut MpvHandle, String> {
        let h = unsafe { (self.create)() };
        if h.is_null() {
            Err("mpv_create 返回空指针".into())
        } else {
            Ok(h)
        }
    }

    pub fn initialize(&self, handle: *mut MpvHandle) -> Result<(), String> {
        self.check(unsafe { (self.initialize)(handle) })
    }

    pub fn terminate_destroy(&self, handle: *mut MpvHandle) {
        unsafe { (self.terminate_destroy)(handle) }
    }

    pub fn set_option_string(&self, handle: *mut MpvHandle, name: &str, value: &str) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        let v = CString::new(value).map_err(|e| e.to_string())?;
        self.check(unsafe { (self.set_option_string)(handle, n.as_ptr(), v.as_ptr()) })
    }

    pub fn set_property_string(&self, handle: *mut MpvHandle, name: &str, value: &str) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        let v = CString::new(value).map_err(|e| e.to_string())?;
        self.check(unsafe { (self.set_property_string)(handle, n.as_ptr(), v.as_ptr()) })
    }

    pub fn set_property_flag(&self, handle: *mut MpvHandle, name: &str, value: bool) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        let mut flag: c_int = if value { 1 } else { 0 };
        self.check(unsafe {
            (self.set_property)(handle, n.as_ptr(), MPV_FORMAT_FLAG, (&mut flag as *mut c_int).cast())
        })
    }

    pub fn set_property_double(&self, handle: *mut MpvHandle, name: &str, value: f64) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        let mut v: c_double = value;
        self.check(unsafe {
            (self.set_property)(handle, n.as_ptr(), MPV_FORMAT_DOUBLE, (&mut v as *mut c_double).cast())
        })
    }

    pub fn set_property_i64(&self, handle: *mut MpvHandle, name: &str, value: i64) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        let mut v: i64 = value;
        self.check(unsafe {
            (self.set_property)(handle, n.as_ptr(), MPV_FORMAT_INT64, (&mut v as *mut i64).cast())
        })
    }

    pub fn get_property_string(&self, handle: *mut MpvHandle, name: &str) -> Option<String> {
        let n = CString::new(name).ok()?;
        unsafe {
            let p = (self.get_property_string)(handle, n.as_ptr());
            if p.is_null() {
                return None;
            }
            let s = CStr::from_ptr(p).to_string_lossy().into_owned();
            (self.free)(p.cast());
            Some(s)
        }
    }

    pub fn observe_property(&self, handle: *mut MpvHandle, id: u64, name: &str, format: c_int) -> Result<(), String> {
        let n = CString::new(name).map_err(|e| e.to_string())?;
        self.check(unsafe { (self.observe_property)(handle, id, n.as_ptr(), format) })
    }

    pub fn command(&self, handle: *mut MpvHandle, args: &[&str]) -> Result<(), String> {
        let cstrings: Vec<CString> = args
            .iter()
            .map(|a| CString::new(*a).map_err(|e| e.to_string()))
            .collect::<Result<_, _>>()?;
        let mut ptrs: Vec<*const c_char> = cstrings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());
        self.check(unsafe { (self.command)(handle, ptrs.as_ptr()) })
    }

    pub fn command_async(&self, handle: *mut MpvHandle, args: &[&str]) -> Result<(), String> {
        let cstrings: Vec<CString> = args
            .iter()
            .map(|a| CString::new(*a).map_err(|e| e.to_string()))
            .collect::<Result<_, _>>()?;
        let mut ptrs: Vec<*const c_char> = cstrings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(ptr::null());
        self.check(unsafe { (self.command_async)(handle, 0, ptrs.as_ptr()) })
    }

    pub fn wait_event(&self, handle: *mut MpvHandle, timeout: f64) -> *mut MpvEvent {
        unsafe { (self.wait_event)(handle, timeout) }
    }

    pub fn wakeup(&self, handle: *mut MpvHandle) {
        unsafe { (self.wakeup)(handle) }
    }

    pub fn request_log_messages(&self, handle: *mut MpvHandle, min_level: &str) -> Result<(), String> {
        if let Some(f) = self.request_log_messages {
            let lvl = CString::new(min_level).map_err(|e| e.to_string())?;
            self.check(unsafe { f(handle, lvl.as_ptr()) })
        } else {
            Ok(())
        }
    }
}
