//! Opt-in crash and error reports. A crash (Rust panic) is written to `<app data>/crashes` and
//! offered on the next start; JavaScript errors are sent as they happen. Nothing is sent unless
//! the user turned reports on in Settings, and reports never contain file contents: paths and
//! user names are removed before anything leaves the computer.

use crate::error::{AppError, AppResult};
use std::path::{Path, PathBuf};
use std::time::Duration;

static CRASH_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Longest report we keep or send.
const MAX_LEN: usize = 4000;

/// Removes anything that could identify the person or their files: Windows/Unix paths, e-mail
/// addresses and the user's name. Keeps the error text itself. Pure (given `user`).
pub fn scrub(text: &str, user: Option<&str>) -> String {
    let mut out = String::with_capacity(text.len());
    for token in text.split_inclusive(|c: char| c.is_whitespace() || c == '"' || c == '\'' || c == '`') {
        let (word, sep) = match token.char_indices().last() {
            Some((i, c)) if c.is_whitespace() || matches!(c, '"' | '\'' | '`') => (&token[..i], &token[i..]),
            _ => (token, ""),
        };
        // Trailing punctuation ("file.rs:42:" or "a@b.com,") is kept outside the checked word.
        let cut = word.trim_end_matches([':', ',', ';', '.', ')']).len();
        let (word, punct) = word.split_at(cut);
        let is_path = word.len() > 2 && (word.as_bytes().get(1) == Some(&b':') && matches!(word.as_bytes().get(2), Some(b'\\') | Some(b'/'))
            || word.starts_with("/home/") || word.starts_with("/Users/") || word.starts_with("/tmp/") || word.starts_with("\\\\"));
        if is_path {
            // Keep the source-file part of a Rust panic location (src\engines\x.rs:10:5).
            match word.find("src\\").or_else(|| word.find("src/")) {
                Some(i) if word.ends_with(|c: char| c.is_ascii_digit()) => out.push_str(&word[i..]),
                _ => out.push_str("<path>"),
            }
        } else if word.contains('@') && word.contains('.') {
            out.push_str("<email>");
        } else {
            out.push_str(word);
        }
        out.push_str(punct);
        out.push_str(sep);
    }
    if let Some(u) = user.filter(|u| u.len() >= 3) {
        out = out.replace(u, "<user>");
    }
    out.chars().take(MAX_LEN).collect()
}

fn user_name() -> Option<String> {
    std::env::var("USERNAME").or_else(|_| std::env::var("USER")).ok()
}

/// Records panics to the crash folder (no network here: the app may be going down).
pub fn install_panic_hook(dir: PathBuf) {
    let _ = CRASH_DIR.set(dir.clone());
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let msg = info.payload().downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| info.payload().downcast_ref::<String>().cloned()).unwrap_or_default();
        let text = scrub(&format!("panic at {location}: {msg}"), user_name().as_deref());
        if std::fs::create_dir_all(&dir).is_ok() {
            let _ = std::fs::write(dir.join(format!("{}.txt", chrono::Utc::now().format("%Y%m%d-%H%M%S%.3f"))), text);
        }
        previous(info);
    }));
}

fn pending(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir).map(|r| r.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "txt")).collect()).unwrap_or_default();
    v.sort();
    v
}

async fn post(kind: &str, message: &str) -> AppResult<()> {
    let body = serde_json::json!({
        "kind": kind,
        "message": message,
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "app": crate::flavor::FLAVOR,
    });
    let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).build().map_err(|e| AppError::Other(e.to_string()))?;
    client.post(format!("{}/api/crash", super::license::api_base())).json(&body).send().await.and_then(|r| r.error_for_status()).map_err(|e| AppError::Other(e.to_string()))?;
    Ok(())
}

/// Crashes saved since the last start: sent when `send` (the user's opt-in), deleted either way.
#[tauri::command]
pub async fn flush_crash_reports(send: bool) -> AppResult<u32> {
    let Some(dir) = CRASH_DIR.get() else { return Ok(0) };
    let mut sent = 0;
    for file in pending(dir).into_iter().take(10) {
        if send {
            let text = std::fs::read_to_string(&file).unwrap_or_default();
            if post("crash", &text).await.is_err() {
                break; // offline: keep the rest for next time
            }
            sent += 1;
        }
        let _ = std::fs::remove_file(&file);
    }
    Ok(sent)
}

/// A JavaScript error from the window; the frontend only calls this when reports are on.
#[tauri::command]
pub async fn send_error_report(message: String) -> AppResult<()> {
    post("error", &scrub(&message, user_name().as_deref())).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrub_removes_paths_names_and_emails() {
        let s = scrub(r#"could not open "C:\Users\Abebe\Documents\salary.pdf" for abebe@mail.com at /home/abebe/x.txt"#, Some("Abebe"));
        assert_eq!(s, r#"could not open "<path>" for <email> at <path>"#);
        assert_eq!(scrub(r"panic at E:\Projects\abaytools\src-tauri\src\engines\pdf.rs:42: index out of range", None), r"panic at src\engines\pdf.rs:42: index out of range");
        assert_eq!(scrub("Hi Abebe", Some("Abebe")), "Hi <user>");
        assert_eq!(scrub(&"x".repeat(5000), None).len(), MAX_LEN);
    }
}
