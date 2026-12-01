//! Path validation and safe output naming (spec §4.4, §9).

use crate::error::{AppError, AppResult};
use std::fs;
use std::path::{Path, PathBuf};

/// `<dir>/<stem>.<ext>`, or `<stem> (1).<ext>`, `(2)`, ... if taken.
/// Because the result never exists yet, a source file can never be overwritten.
pub fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let name = |suffix: String| {
        if ext.is_empty() {
            format!("{stem}{suffix}")
        } else {
            format!("{stem}{suffix}.{ext}")
        }
    };
    let mut candidate = dir.join(name(String::new()));
    let mut n = 1;
    while candidate.exists() {
        candidate = dir.join(name(format!(" ({n})")));
        n += 1;
    }
    candidate
}

/// File stem of a path as text ("photo" for ".../photo.jpg").
pub fn stem_of(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "output".into())
}

/// A hidden temp file in the output folder (`.<stem>.<uuid>.part`). Deleted on drop unless
/// `persist` moved it to its final name, so cancelled or failed work leaves nothing behind.
pub struct TempOutput {
    path: PathBuf,
    kept: bool,
}

impl TempOutput {
    pub fn new(dir: &Path, stem: &str) -> Self {
        Self { path: dir.join(format!(".{stem}.{}.part", uuid::Uuid::new_v4().simple())), kept: false }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Moves the temp file to a free `<stem>.<ext>` name in `dir`. The final name is reserved
    /// with `create_new`, so parallel jobs never collide and nothing existing is overwritten.
    pub fn persist(mut self, dir: &Path, stem: &str, ext: &str) -> AppResult<PathBuf> {
        loop {
            let target = unique_output_path(dir, stem, ext);
            match fs::OpenOptions::new().write(true).create_new(true).open(&target) {
                Ok(_) => {
                    // std::fs::rename replaces the empty placeholder on every platform.
                    if let Err(e) = fs::rename(&self.path, &target) {
                        let _ = fs::remove_file(&target);
                        return Err(e.into());
                    }
                    self.kept = true;
                    return Ok(target);
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.into()),
            }
        }
    }
}

impl Drop for TempOutput {
    fn drop(&mut self) {
        if self.kept || fs::remove_file(&self.path).is_ok() || !self.path.exists() {
            return;
        }
        // A just-killed engine process may still hold the file on Windows: retry briefly off-thread.
        let path = self.path.clone();
        std::thread::spawn(move || {
            for _ in 0..20 {
                std::thread::sleep(std::time::Duration::from_millis(250));
                if fs::remove_file(&path).is_ok() || !path.exists() {
                    return;
                }
            }
        });
    }
}

/// Scratch folder in the system temp dir, removed (with its contents) on drop.
pub struct WorkDir(PathBuf);

impl WorkDir {
    pub fn new() -> AppResult<Self> {
        let p = std::env::temp_dir().join(format!("abay-work-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&p)?;
        Ok(Self(p))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for WorkDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Writes `bytes` to a temp file in `dir`, then moves it to a free `<stem>.<ext>` name.
/// If `cancelled()` is true after writing, the temp file is removed and nothing is left behind.
pub fn write_output(dir: &Path, stem: &str, ext: &str, bytes: &[u8], cancelled: impl Fn() -> bool) -> AppResult<PathBuf> {
    let tmp = TempOutput::new(dir, stem);
    fs::write(tmp.path(), bytes)?;
    if cancelled() {
        return Err(AppError::Cancelled);
    }
    tmp.persist(dir, stem, ext)
}

/// Inputs must exist and be regular files.
pub fn validate_input(p: &Path) -> AppResult<()> {
    if !p.exists() {
        return Err(AppError::NotFound(p.to_path_buf()));
    }
    if !p.is_file() {
        return Err(AppError::NotAFile(p.to_path_buf()));
    }
    Ok(())
}

/// Creates the output folder if missing; fails if the path is a file.
pub fn ensure_output_dir(p: &Path) -> AppResult<()> {
    if p.exists() && !p.is_dir() {
        return Err(AppError::NotADir(p.to_path_buf()));
    }
    fs::create_dir_all(p)?;
    Ok(())
}

/// Default output folder: `~/Documents/Abay Tools Output`.
pub fn default_output_dir() -> PathBuf {
    dirs::document_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Abay Tools Output")
}

/// Turns dropped paths into a flat, sorted, de-duplicated file list.
/// Folders contribute their files (and sub-folders' files when `recursive`). Missing paths are skipped.
pub fn expand_inputs(paths: &[PathBuf], recursive: bool) -> Vec<PathBuf> {
    fn walk(dir: &Path, recursive: bool, out: &mut Vec<PathBuf>) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let p = e.path();
            if p.is_file() {
                out.push(p);
            } else if recursive && p.is_dir() {
                walk(&p, recursive, out);
            }
        }
    }
    let mut out = Vec::new();
    for p in paths {
        if p.is_file() {
            out.push(p.clone());
        } else if p.is_dir() {
            walk(p, recursive, &mut out);
        }
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_name_adds_counter_when_taken() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(unique_output_path(d.path(), "a", "mp4"), d.path().join("a.mp4"));
        fs::write(d.path().join("a.mp4"), b"").unwrap();
        assert_eq!(unique_output_path(d.path(), "a", "mp4"), d.path().join("a (1).mp4"));
        fs::write(d.path().join("a (1).mp4"), b"").unwrap();
        assert_eq!(unique_output_path(d.path(), "a", "mp4"), d.path().join("a (2).mp4"));
    }

    #[test]
    fn unique_name_never_returns_the_source() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("clip.mp4");
        fs::write(&src, b"x").unwrap();
        assert_ne!(unique_output_path(d.path(), "clip", "mp4"), src);
    }

    #[test]
    fn write_output_picks_free_name_and_leaves_no_temp() {
        let d = tempfile::tempdir().unwrap();
        fs::write(d.path().join("a.png"), b"source").unwrap();
        let out = write_output(d.path(), "a", "png", b"new", || false).unwrap();
        assert_eq!(out, d.path().join("a (1).png"));
        assert_eq!(fs::read(d.path().join("a.png")).unwrap(), b"source", "source untouched");
        assert_eq!(fs::read(&out).unwrap(), b"new");
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 2, "no .part file left");
    }

    #[test]
    fn write_output_cancelled_leaves_nothing() {
        let d = tempfile::tempdir().unwrap();
        assert!(matches!(write_output(d.path(), "a", "png", b"x", || true), Err(AppError::Cancelled)));
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 0);
    }

    #[test]
    fn validate_input_rejects_missing_and_dirs() {
        let d = tempfile::tempdir().unwrap();
        assert!(matches!(validate_input(&d.path().join("nope")), Err(AppError::NotFound(_))));
        assert!(matches!(validate_input(d.path()), Err(AppError::NotAFile(_))));
        let f = d.path().join("f.txt");
        fs::write(&f, b"").unwrap();
        assert!(validate_input(&f).is_ok());
    }

    #[test]
    fn ensure_output_dir_creates_and_rejects_files() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("x/y");
        ensure_output_dir(&out).unwrap();
        assert!(out.is_dir());
        let f = d.path().join("file");
        fs::write(&f, b"").unwrap();
        assert!(matches!(ensure_output_dir(&f), Err(AppError::NotADir(_))));
    }

    #[test]
    fn expand_inputs_flat_vs_recursive() {
        let d = tempfile::tempdir().unwrap();
        fs::create_dir(d.path().join("sub")).unwrap();
        fs::write(d.path().join("a.png"), b"").unwrap();
        fs::write(d.path().join("sub/b.png"), b"").unwrap();
        let root = vec![d.path().to_path_buf(), d.path().join("a.png")];
        assert_eq!(expand_inputs(&root, false), vec![d.path().join("a.png")]);
        assert_eq!(expand_inputs(&root, true).len(), 2);
    }
}
