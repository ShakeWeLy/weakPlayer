//! Cross-platform migration .zip read/write (compatible with macOS `/usr/bin/zip` exports).

use std::fs::{self, File};
use std::io::copy;
use std::path::Path;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

fn zip_file_options() -> SimpleFileOptions {
    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
}

pub fn extract_zip_archive(src: &Path, dest: &Path) -> Result<(), String> {
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let file = File::open(src).map_err(|e| format!("无法打开迁移压缩包：{e}"))?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| format!("无法读取压缩包（可能已损坏）：{e}"))?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        let out = dest.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut outfile = File::create(&out).map_err(|e| e.to_string())?;
        copy(&mut entry, &mut outfile).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn create_zip_archive(base: &Path, entry_names: &[&str], target: &Path) -> Result<(), String> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = File::create(target).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let options = zip_file_options();

    for name in entry_names {
        let path = base.join(name);
        if path.is_file() {
            zip.start_file(*name, options)
                .map_err(|e| e.to_string())?;
            let mut f = File::open(&path).map_err(|e| e.to_string())?;
            copy(&mut f, &mut zip).map_err(|e| e.to_string())?;
        } else if path.is_dir() {
            for dent in WalkDir::new(&path)
                .into_iter()
                .filter_map(|e| e.ok())
                .filter(|e| e.file_type().is_file())
            {
                let p = dent.path();
                let rel = p
                    .strip_prefix(base)
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/");
                zip.start_file(&rel, options)
                    .map_err(|e| e.to_string())?;
                let mut f = File::open(p).map_err(|e| e.to_string())?;
                copy(&mut f, &mut zip).map_err(|e| e.to_string())?;
            }
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn mac_exported_migration_zip_extracts() {
        let Some(zip) = env::var_os("WEAKPLAYER_MIGRATION_ZIP") else {
            return;
        };
        let path = Path::new(&zip);
        let dest = env::temp_dir().join("weakplayer-migration-extract-test");
        let _ = fs::remove_dir_all(&dest);
        extract_zip_archive(path, &dest).expect("extract mac migration zip");
        assert!(dest.join("weakplayer.db").is_file());
        let _ = fs::remove_dir_all(&dest);
    }
}