//! Local file helpers (reveal in Finder/Explorer, move to Trash, permanent delete).

use std::{fs::OpenOptions, io, path::Path, process::Command};

pub fn reveal(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("文件不存在".into());
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|e| format!("无法打开访达：{e}"))?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(format!("/select,{}", path.display()))
            .spawn()
            .map_err(|e| format!("无法打开资源管理器：{e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let dir = path.parent().unwrap_or(path);
        Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("无法打开目录：{e}"))?;
        Ok(())
    }
}

fn is_read_only_io_err(err: &io::Error) -> bool {
    if err.kind() == io::ErrorKind::ReadOnlyFilesystem {
        return true;
    }
    // macOS / POSIX EROFS = 30
    #[cfg(unix)]
    if err.raw_os_error() == Some(30) {
        return true;
    }
    false
}

pub fn move_to_trash(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    let res = {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        let mut ctx = trash::TrashContext::default();
        // Use NSFileManager.trashItemAtURL directly instead of Finder AppleScript
        // so ad-hoc signed builds don't hit macOS Finder Automation permission blocks (-1743).
        ctx.set_delete_method(DeleteMethod::NsFileManager);
        ctx.delete(path)
    };

    #[cfg(not(target_os = "macos"))]
    let res = trash::delete(path);

    match res {
        Ok(()) => Ok(()),
        Err(err) => {
            let err_str = err.to_string();
            // Probe whether the file itself is writable to distinguish read-only volumes (e.g. macOS NTFS)
            // from writable volumes that simply do not support a system Trash (e.g. SMB / ExFAT).
            match OpenOptions::new().write(true).open(path) {
                Ok(_) => Err(format!(
                    "TRASH_UNSUPPORTED:当前存储卷不支持移入系统废纸篓（{err_str}）"
                )),
                Err(io_err) if is_read_only_io_err(&io_err) => Err(
                    "无法删除：文件所在磁盘为只读文件系统（例如 macOS 默认只读挂载的 NTFS 硬盘），系统禁止写入或删除。请配置 NTFS 写入工具或在 Windows 中删除。".into(),
                ),
                Err(io_err) if io_err.kind() == io::ErrorKind::PermissionDenied => Err(format!(
                    "移到废纸篓失败：没有写入/删除权限（{io_err}），请在系统设置中检查文件与文件夹权限。"
                )),
                Err(_) => {
                    let lower = err_str.to_lowercase();
                    if lower.contains("read-only") || lower.contains("code=642") {
                        Err("无法删除：文件所在磁盘为只读文件系统（例如 macOS 默认只读挂载的 NTFS 硬盘），系统禁止删除。".into())
                    } else {
                        Err(format!("移到废纸篓失败：{err_str}"))
                    }
                }
            }
        }
    }
}

pub fn delete_permanently(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    std::fs::remove_file(path).map_err(|io_err| {
        if is_read_only_io_err(&io_err) {
            "无法删除：文件所在磁盘为只读文件系统（例如 macOS 默认只读挂载的 NTFS 硬盘），系统禁止删除。".into()
        } else if io_err.kind() == io::ErrorKind::PermissionDenied {
            format!("永久删除失败：没有文件删除权限（{io_err}）")
        } else {
            format!("永久删除本地文件失败：{io_err}")
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_to_trash_and_delete_permanently_work_on_local_files() {
        let dir = std::env::temp_dir().join(format!("weakplayer_files_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let f1 = dir.join("trash_me.tmp");
        let f2 = dir.join("remove_me.tmp");
        std::fs::write(&f1, b"hello").unwrap();
        std::fs::write(&f2, b"world").unwrap();

        move_to_trash(&f1).expect("NsFileManager move_to_trash should succeed without Finder AppleScript");
        assert!(!f1.exists());

        delete_permanently(&f2).expect("delete_permanently should succeed");
        assert!(!f2.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
