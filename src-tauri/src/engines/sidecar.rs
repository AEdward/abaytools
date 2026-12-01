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

/// Finds a sidecar binary. Order:
/// 1. `ABAY_BIN_DIR` (tests, custom installs), as `<name>-<triple>` or `<name>`;
/// 2. next to the app executable (where Tauri places bundled sidecars, without the triple);
/// 3. `src-tauri/binaries/` in debug builds (fresh checkouts after `npm run fetch-binaries`).
pub fn sidecar_path(name: &str) -> AppResult<PathBuf> {
    let exe = std::env::consts::EXE_SUFFIX;
    let with_triple = format!("{name}-{TARGET_TRIPLE}{exe}");
    let plain = format!("{name}{exe}");
    let mut candidates = Vec::new();
    if let Some(dir) = std::env::var_os("ABAY_BIN_DIR") {
        let dir = PathBuf::from(dir);
        candidates.push(dir.join(&with_triple));
        candidates.push(dir.join(&plain));
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        candidates.push(dir.join(&plain));
    }
    if cfg!(debug_assertions) {
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(&with_triple));
    }
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| AppError::Other(format!("The {name} engine is missing. Reinstall the app (developers: run `npm run fetch-binaries`).")))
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
