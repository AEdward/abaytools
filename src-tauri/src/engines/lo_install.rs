//! One-click LibreOffice install for the Document Converter (Windows).
//! Downloads the official installer from download.documentfoundation.org, checks it against
//! the official SHA-256 and the publisher's code signature, then runs it (Windows asks for
//! permission as usual). Parsing helpers are pure and unit-tested.

use crate::error::{AppError, AppResult};
use sha2::{Digest, Sha256};
use std::path::Path;

const STABLE: &str = "https://download.documentfoundation.org/libreoffice/stable/";
/// The subject of the certificate LibreOffice installers are signed with.
const PUBLISHER: &str = "The Document Foundation";

/// Highest "x.y.z" release folder in the stable directory listing. Pure.
pub fn latest_version(listing: &str) -> Option<String> {
    let mut best: Option<(Vec<u32>, String)> = None;
    for part in listing.split("href=\"").skip(1) {
        let name = part.split('"').next().unwrap_or("").trim_end_matches('/');
        let nums: Option<Vec<u32>> = name.split('.').map(|n| n.parse().ok()).collect();
        if let Some(nums) = nums.filter(|n| n.len() == 3)
            && best.as_ref().is_none_or(|(b, _)| nums > *b)
        {
            best = Some((nums, name.to_string()));
        }
    }
    best.map(|(_, v)| v)
}

/// Official 64-bit Windows installer for a version. Pure.
pub fn msi_url(version: &str) -> String {
    format!("{STABLE}{version}/win/x86_64/LibreOffice_{version}_Win_x86-64.msi")
}

/// The hash from a "<sha256>  <file>" checksum file. Pure.
pub fn parse_sha256(text: &str) -> Option<String> {
    let h = text.split_whitespace().next()?.to_ascii_lowercase();
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then_some(h)
}

#[derive(Debug, Clone, Copy, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Download,
    Verify,
    Install,
}

/// Downloads, verifies and installs LibreOffice. `progress(phase, done_bytes, total_bytes)`.
pub async fn install(progress: &(dyn Fn(Phase, u64, u64) + Sync)) -> AppResult<()> {
    if !cfg!(windows) {
        return Err(AppError::Unsupported("automatic install is only available on Windows; get LibreOffice from libreoffice.org".into()));
    }
    let net = |e: reqwest::Error| AppError::Other(format!("could not download LibreOffice: {e}"));
    // The version listing and the checksum come only from The Document Foundation over HTTPS
    // (redirects may not leave their domains). The installer itself may come from a mirror,
    // possibly plain HTTP, so it is trusted only after the checksum and the code signature.
    let trusted = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::custom(|a| if a.url().host_str().is_some_and(official_host) { a.follow() } else { a.stop() }))
        .build()
        .map_err(net)?;
    let client = reqwest::Client::builder().https_only(false).build().map_err(net)?;
    let listing = trusted.get(STABLE).send().await.and_then(|r| r.error_for_status()).map_err(net)?.text().await.map_err(net)?;
    let version = latest_version(&listing).ok_or_else(|| AppError::Other("could not find the current LibreOffice version".into()))?;
    let url = msi_url(&version);
    let sum_text = trusted.get(format!("{url}.sha256")).send().await.and_then(|r| r.error_for_status()).map_err(net)?.text().await.map_err(net)?;
    let expected = parse_sha256(&sum_text).ok_or_else(|| AppError::Other("the LibreOffice checksum could not be read".into()))?;

    let work = crate::fs_utils::WorkDir::new()?;
    let msi = work.path().join(format!("LibreOffice_{version}_Win_x86-64.msi"));
    let mut resp = client.get(&url).send().await.and_then(|r| r.error_for_status()).map_err(net)?;
    let total = resp.content_length().unwrap_or(0);
    let mut file = std::io::BufWriter::new(std::fs::File::create(&msi)?);
    let mut hasher = Sha256::new();
    let mut done = 0u64;
    while let Some(chunk) = resp.chunk().await.map_err(net)? {
        hasher.update(&chunk);
        std::io::Write::write_all(&mut file, &chunk)?;
        done += chunk.len() as u64;
        progress(Phase::Download, done, total);
    }
    std::io::Write::flush(&mut file)?;
    drop(file);

    progress(Phase::Verify, 0, 0);
    let got = format!("{:x}", hasher.finalize());
    if got != expected {
        return Err(AppError::Other("the LibreOffice download was damaged (checksum mismatch); please try again".into()));
    }
    check_signature(&msi).await?;

    progress(Phase::Install, 0, 0);
    run_installer(&msi).await
}

/// The Document Foundation's own hosts. Pure.
pub fn official_host(host: &str) -> bool {
    ["documentfoundation.org", "libreoffice.org"].iter().any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// Windows must report a valid code signature from The Document Foundation.
async fn check_signature(msi: &Path) -> AppResult<()> {
    // The path goes in through an environment variable, never into the script text.
    let script = "$s = Get-AuthenticodeSignature -LiteralPath $env:ABAY_MSI; \"$($s.Status)|$($s.SignerCertificate.Subject)\"";
    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]).env("ABAY_MSI", msi).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = cmd.output().await?;
    let text = String::from_utf8_lossy(&out.stdout);
    if signature_ok(&text) {
        Ok(())
    } else {
        Err(AppError::Other("the LibreOffice installer is not signed by The Document Foundation; it was not installed".into()))
    }
}

/// "Valid|CN=The Document Foundation, O=The Document Foundation, ..." Pure.
pub fn signature_ok(status_and_subject: &str) -> bool {
    let (status, subject) = status_and_subject.trim().split_once('|').unwrap_or(("", ""));
    status == "Valid" && subject.contains(PUBLISHER)
}

async fn run_installer(msi: &Path) -> AppResult<()> {
    // /passive: progress bar only, no questions; Windows shows its usual permission prompt.
    let mut cmd = tokio::process::Command::new("msiexec.exe");
    cmd.arg("/i").arg(msi).args(["/passive", "/norestart"]);
    let status = cmd.status().await?;
    match status.code() {
        Some(0) | Some(3010) => Ok(()), // 3010 = done, restart suggested
        Some(1602) => Err(AppError::Cancelled),
        Some(1618) => Err(AppError::Other("another installation is running; try again when it has finished".into())),
        other => Err(AppError::Other(format!("the LibreOffice installer stopped (code {})", other.unwrap_or(-1)))),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_official_hosts_are_trusted() {
        assert!(super::official_host("download.documentfoundation.org"));
        assert!(super::official_host("libreoffice.org"));
        assert!(!super::official_host("evil-documentfoundation.org"));
        assert!(!super::official_host("mirror.example.com"));
    }

    use super::*;

    #[test]
    fn finds_the_newest_stable_version() {
        let listing = r#"<a href="../">Parent</a> <a href="25.2.7/">25.2.7/</a> <a href="25.8.3/">25.8.3/</a> <a href="25.8.10/">x</a> <a href="readme.txt">"#;
        assert_eq!(latest_version(listing).as_deref(), Some("25.8.10"), "numeric, not text order");
        assert_eq!(latest_version("<html>no folders</html>"), None);
        assert_eq!(msi_url("25.8.3"), "https://download.documentfoundation.org/libreoffice/stable/25.8.3/win/x86_64/LibreOffice_25.8.3_Win_x86-64.msi");
    }

    #[test]
    fn checksum_and_signature() {
        let h = "a".repeat(64);
        assert_eq!(parse_sha256(&format!("{h}  LibreOffice.msi\n")), Some(h));
        assert_eq!(parse_sha256("not a hash"), None);
        assert!(signature_ok("Valid|CN=The Document Foundation, O=The Document Foundation, L=Berlin\r\n"));
        assert!(!signature_ok("NotSigned|"));
        assert!(!signature_ok("Valid|CN=Someone Else"));
        assert!(!signature_ok("HashMismatch|CN=The Document Foundation"));
    }
}
