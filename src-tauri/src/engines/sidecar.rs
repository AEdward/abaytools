//! Locating and running engine sidecars (ffmpeg, ffprobe, later pandoc/qpdf/tesseract).
//! Arguments are always an array, never a shell string. Children die with their future
//! (`kill_on_drop`), which is how job cancellation stops them.

use crate::error::{AppError, AppResult};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Command;

/// Rust target triple of this build, set by build.rs. Sidecars are named `<name>-<triple>`.
const TARGET_TRIPLE: &str = env!("ABAY_TARGET_TRIPLE");

/// The app's resource folder, set once at startup (engines bundled as folders live there).
static RESOURCE_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

/// Folders that may hold engines, most specific first:
/// `ABAY_BIN_DIR` (tests, custom installs), the app resource folder, the folder of the app
/// executable (where Tauri puts `externalBin` sidecars), and `src-tauri/binaries/` in debug builds.
fn engine_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(dir) = std::env::var_os("ABAY_BIN_DIR") {
        roots.push(PathBuf::from(dir));
    }
    if let Some(dir) = RESOURCE_DIR.get() {
        roots.push(dir.clone());
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        roots.push(dir);
    }
    if cfg!(debug_assertions) {
        roots.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries"));
    }
    roots
}

fn missing(name: &str) -> AppError {
    AppError::Other(format!("The {name} engine is missing. Reinstall the app (developers: run `npm run fetch-binaries`)."))
}

/// Finds an engine executable. Single-file sidecars are `<name>-<triple>` (dev) or `<name>`
/// (bundled); engines that need their own libraries live in a folder: `<name>/<name>`.
pub fn sidecar_path(name: &str) -> AppResult<PathBuf> {
    let exe = std::env::consts::EXE_SUFFIX;
    let names = [format!("{name}-{TARGET_TRIPLE}{exe}"), format!("{name}{exe}"), format!("{name}/{name}{exe}")];
    engine_roots()
        .iter()
        .flat_map(|root| names.iter().map(move |n| root.join(n)))
        .find(|p| p.is_file())
        .or_else(|| system_engine(name))
        .ok_or_else(|| missing_engine(name))
}

/// Engines Linux packages take from the system (no portable build exists): Tesseract.
const SYSTEM_ENGINES: &[&str] = &["tesseract"];

fn system_engine(name: &str) -> Option<PathBuf> {
    if !cfg!(target_os = "linux") || !SYSTEM_ENGINES.contains(&name) {
        return None;
    }
    std::env::var_os("PATH").and_then(|paths| std::env::split_paths(&paths).map(|d| d.join(name)).find(|p| p.is_file()))
}

fn missing_engine(name: &str) -> AppError {
    if cfg!(target_os = "linux") && SYSTEM_ENGINES.contains(&name) {
        return AppError::Other(format!("Reading text (OCR) needs {name}. Install \"tesseract-ocr\" (Ubuntu, Debian) or \"tesseract\" (Fedora) from your system's software store."));
    }
    missing(name)
}

/// Finds a file inside an engine folder (e.g. `pdfium/pdfium.dll`).
pub fn engine_file(dir: &str, file: &str) -> AppResult<PathBuf> {
    engine_roots().into_iter().map(|r| r.join(dir).join(file)).find(|p| p.is_file()).ok_or_else(|| missing(dir))
}

/// A sidecar command with no console window, no stdin, piped output, killed when dropped.
pub fn command(name: &str, args: &[String]) -> AppResult<Command> {
    Ok(command_at(&sidecar_path(name)?, args))
}

/// Same as [`command`] for a program we do not bundle (e.g. an installed LibreOffice).
pub fn command_at(program: &std::path::Path, args: &[String]) -> Command {
    let mut cmd = Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    // Linux engines bundled as a folder (qpdf, whisper) keep their own .so files next to them.
    #[cfg(target_os = "linux")]
    if let Some(dir) = program.parent().filter(|d| d.read_dir().is_ok_and(|mut r| r.any(|e| e.is_ok_and(|e| e.file_name().to_string_lossy().contains(".so"))))) {
        let mut paths = vec![dir.to_path_buf()];
        paths.extend(std::env::var_os("LD_LIBRARY_PATH").map(|v| std::env::split_paths(&v).collect::<Vec<_>>()).unwrap_or_default());
        if let Ok(v) = std::env::join_paths(paths) {
            cmd.env("LD_LIBRARY_PATH", v);
        }
    }
    cmd
}

/// Keeps the last `n` lines of a stream: enough for an error message, bounded memory.
pub async fn tail_lines(stream: impl AsyncRead + Unpin, n: usize) -> Vec<String> {
    let mut lines = BufReader::new(stream).lines();
    let mut tail = VecDeque::with_capacity(n);
    while let Ok(Some(line)) = lines.next_line().await {
        if tail.len() == n {
            tail.pop_front();
        }
        tail.push_back(line);
    }
    tail.into()
}

/// Runs a sidecar to completion and returns its stdout. Non-zero exit becomes an error
/// carrying the end of stderr.
pub async fn run_capture(name: &str, args: &[String]) -> AppResult<Vec<u8>> {
    let out = command(name, args)?.output().await?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        Err(AppError::Other(error_text(name, &String::from_utf8_lossy(&out.stderr).lines().map(String::from).collect::<Vec<_>>())))
    }
}

/// Default limit for non-ffmpeg engines (spec §4.3).
pub const ENGINE_TIMEOUT: Duration = Duration::from_secs(600);

/// Runs a prepared command to completion with a time limit; the child is killed on timeout.
/// `label` names the engine in error messages.
pub async fn run_with_timeout(mut cmd: Command, label: &str, limit: Duration) -> AppResult<Vec<u8>> {
    let out = tokio::time::timeout(limit, cmd.output())
        .await
        .map_err(|_| AppError::Other(format!("{label} took longer than {} minutes and was stopped", limit.as_secs() / 60)))??;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        let err: Vec<String> = String::from_utf8_lossy(&out.stderr).lines().map(String::from).collect();
        Err(AppError::Other(error_text(label, &err)))
    }
}

/// Turns stderr lines into a short user-facing message.
pub fn error_text(name: &str, stderr: &[String]) -> String {
    let useful: Vec<&str> = stderr.iter().map(|l| l.trim()).filter(|l| !l.is_empty()).collect();
    let tail = &useful[useful.len().saturating_sub(4)..];
    if tail.is_empty() {
        format!("{name} failed")
    } else {
        format!("{name} failed: {}", tail.join(" | "))
    }
}
