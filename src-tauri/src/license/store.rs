//! Keeps the signed license in the OS keychain (Windows Credential Manager, macOS Keychain).
//! The license is signed, so the keychain is for tidiness and privacy, not for trust.

use super::SignedLicense;
use crate::error::{AppError, AppResult};

const SERVICE: &str = "com.abaytools.license";
const ACCOUNT: &str = "license";

fn entry() -> AppResult<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| AppError::Other(format!("keychain unavailable: {e}")))
}

pub fn load() -> Option<SignedLicense> {
    let json = entry().ok()?.get_password().ok()?;
    serde_json::from_str(&json).ok()
}

pub fn save(s: &SignedLicense) -> AppResult<()> {
    let json = serde_json::to_string(s).map_err(|e| AppError::Other(e.to_string()))?;
    entry()?.set_password(&json).map_err(|e| AppError::Other(format!("could not save the license: {e}")))
}

pub fn clear() -> AppResult<()> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(AppError::Other(format!("could not remove the license: {e}"))),
    }
}

const CLOCK: &str = "clock";

/// The latest time the app has seen (RFC 3339), so turning the computer clock back does not
/// turn back license time. Best effort: no keychain = no memory, never an error.
pub fn load_seen() -> Option<chrono::DateTime<chrono::Utc>> {
    let t = keyring::Entry::new(SERVICE, CLOCK).ok()?.get_password().ok()?;
    chrono::DateTime::parse_from_rfc3339(&t).ok().map(|d| d.with_timezone(&chrono::Utc))
}

pub fn save_seen(t: chrono::DateTime<chrono::Utc>) {
    if let Ok(e) = keyring::Entry::new(SERVICE, CLOCK) {
        let _ = e.set_password(&t.to_rfc3339());
    }
}
