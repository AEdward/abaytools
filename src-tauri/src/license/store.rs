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
