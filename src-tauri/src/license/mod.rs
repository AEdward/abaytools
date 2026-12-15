//! Client-side licensing (spec §7): signed licenses, device binding, offline grace and
//! free-mode limits. Limits are decided here and enforced in Rust; the UI only mirrors them.

pub mod api;
pub mod daily;
pub mod public_key;
pub mod store;

use crate::error::{AppError, AppResult};
use crate::jobs::ToolId;
use base64::Engine as _;
use chrono::{DateTime, Duration, Utc};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use std::sync::RwLock;

/// What the server returns and what we keep in the OS keychain.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SignedLicense {
    /// The license JSON exactly as signed (never re-serialized before verifying).
    pub license: String,
    /// Base64 Ed25519 signature of `license`.
    pub signature: String,
}

/// Field names match the server contract (snake_case JSON).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LicenseData {
    /// Which Abay product this license is for. Must be [`APP_ID`].
    pub app: String,
    pub key: String,
    pub plan: String,
    /// `"*"` = every tool (all current plans); tool ids are still understood.
    pub products: Vec<String>,
    /// None = lifetime license.
    pub expires_at: Option<DateTime<Utc>>,
    pub device_id: String,
    pub issued_at: DateTime<Utc>,
    /// After this, the app re-checks with the server (in the background).
    pub validate_after: Option<DateTime<Utc>>,
    /// Plan level: "basic" or "pro". Missing (older keys) = pro. Lifetime keys are pro with no end date.
    #[serde(default)]
    pub tier: Option<String>,
}

/// Paid plan levels (Free is "no license").
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tier {
    Basic,
    Pro,
}

impl LicenseData {
    pub fn tier(&self) -> Tier {
        if self.tier.as_deref() == Some("basic") { Tier::Basic } else { Tier::Pro }
    }
}

/// This app's id in licenses. abaytools.com sells several products; a key for another one
/// must not unlock this app.
pub const APP_ID: &str = "allinone";

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LicenseError {
    #[error("this license is for a different Abay product")]
    WrongApp,
    #[error("the license data is damaged")]
    Malformed,
    /// The public key built into the app is not a valid key: a build problem, not the customer's license.
    #[error("this copy of the app has a broken license check (please download the latest version from abaytools.com)")]
    BadAppKey,
    #[error("the license signature is not valid")]
    BadSignature,
    #[error("this license belongs to another computer")]
    WrongDevice,
    #[error("this license has expired")]
    Expired,
}

/// Subscriptions keep working this long past `validate_after` without reaching the server.
pub const OFFLINE_GRACE_DAYS: i64 = 14;

/// Checks signature, device and expiry. `public_key` is base64.
pub fn verify(s: &SignedLicense, public_key: &str, device_id: &str, now: DateTime<Utc>) -> Result<LicenseData, LicenseError> {
    let b64 = base64::engine::general_purpose::STANDARD;
    let key_bytes: [u8; 32] = b64.decode(public_key.trim()).ok().and_then(|v| v.try_into().ok()).ok_or(LicenseError::BadAppKey)?;
    let key = VerifyingKey::from_bytes(&key_bytes).map_err(|_| LicenseError::BadAppKey)?;
    let sig_bytes = b64.decode(&s.signature).map_err(|_| LicenseError::BadSignature)?;
    let sig = Signature::from_slice(&sig_bytes).map_err(|_| LicenseError::BadSignature)?;
    key.verify_strict(s.license.as_bytes(), &sig).map_err(|_| LicenseError::BadSignature)?;
    let data: LicenseData = serde_json::from_str(&s.license).map_err(|_| LicenseError::Malformed)?;
    if data.app != APP_ID {
        return Err(LicenseError::WrongApp);
    }
    if data.device_id != device_id {
        return Err(LicenseError::WrongDevice);
    }
    if data.expires_at.is_some_and(|e| now >= e) {
        return Err(LicenseError::Expired);
    }
    Ok(data)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Validation {
    /// Lifetime, or `validate_after` not reached.
    NotNeeded,
    /// Should re-check now (in the background); still fully working.
    Due,
    /// Past the offline grace: paid features pause until the server confirms.
    Overdue,
}

pub fn validation(d: &LicenseData, now: DateTime<Utc>) -> Validation {
    match (d.expires_at, d.validate_after) {
        (None, _) | (_, None) => Validation::NotNeeded,
        (Some(_), Some(va)) if now <= va => Validation::NotNeeded,
        (Some(_), Some(va)) if now <= va + Duration::days(OFFLINE_GRACE_DAYS) => Validation::Due,
        _ => Validation::Overdue,
    }
}

/// What a tool may do. `None` = unlimited.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub max_files: Option<usize>,
    pub max_input_bytes: Option<u64>,
    pub max_parallel: usize,
    pub recorder_secs: Option<u32>,
    pub watermark: bool,
    pub ocr_pages: Option<u32>,
    pub hardware_encoding: bool,
    /// Screenshot → text (OCR from the screen). Paid.
    pub capture_ocr: bool,
    /// Full annotate tools (blur/pixelate, pen, highlighter, steps...). Free gets arrow, box, text.
    /// Enforced in the UI only: the editor's output is just a picture.
    pub annotate_full: bool,
    /// AI features (automatic subtitles, background removal): Pro and Lifetime.
    pub ai: bool,
    /// Free uses per day in this app (see `daily`); None = no daily limit.
    pub daily: Option<u32>,
}

impl Limits {
    /// Free: generous everyday limits (pricing plan, 2026-12-07).
    pub fn free() -> Self {
        Self {
            max_files: Some(10),
            max_input_bytes: Some(500 * 1024 * 1024),
            max_parallel: 1,
            recorder_secs: Some(15 * 60),
            watermark: true,
            ocr_pages: Some(10),
            hardware_encoding: false,
            capture_ocr: false,
            annotate_full: false,
            ai: false,
            daily: None,
        }
    }

    /// Basic: bigger limits, no watermark, graphics-card speed-up.
    pub fn basic() -> Self {
        let cpus = std::thread::available_parallelism().map_or(2, |n| n.get());
        Self {
            max_files: Some(50),
            max_input_bytes: Some(2 * 1024 * 1024 * 1024),
            max_parallel: (cpus / 2).clamp(1, 2),
            recorder_secs: Some(60 * 60),
            watermark: false,
            ocr_pages: Some(100),
            hardware_encoding: true,
            capture_ocr: true,
            annotate_full: true,
            ai: false,
            daily: None,
        }
    }

    /// Pro and Lifetime: no limits, AI features.
    pub fn paid() -> Self {
        let cpus = std::thread::available_parallelism().map_or(2, |n| n.get());
        Self {
            max_files: None,
            max_input_bytes: None,
            max_parallel: (cpus / 2).clamp(1, 4),
            recorder_secs: None,
            watermark: false,
            ocr_pages: None,
            hardware_encoding: true,
            capture_ocr: true,
            annotate_full: true,
            ai: true,
            daily: None,
        }
    }

    pub fn for_tier(t: Tier) -> Self {
        match t {
            Tier::Basic => Self::basic(),
            Tier::Pro => Self::paid(),
        }
    }

    /// Rejects a batch that is over the file-count or file-size limit.
    pub fn check_batch(&self, sizes: &[u64]) -> AppResult<()> {
        if let Some(max) = self.max_files
            && sizes.len() > max
        {
            return Err(AppError::Limit(format!("your plan converts up to {max} files at a time")));
        }
        if let Some(max) = self.max_input_bytes
            && sizes.iter().any(|s| *s > max)
        {
            return Err(AppError::Limit(format!("your plan handles files up to {} MB", max / (1024 * 1024))));
        }
        Ok(())
    }
}

/// The license as the app currently sees it. Kept in Tauri state.
pub struct LicenseManager {
    device_id: String,
    current: RwLock<Option<LicenseData>>,
    ended: RwLock<Option<Ended>>,
    /// Shown to the user when a stored license could not be used (e.g. needs validation).
    problem: RwLock<Option<String>>,
    /// License time never runs backwards: the latest time seen (stored between runs), moved
    /// forward by how long this run has lasted, whatever the computer clock says.
    seen: RwLock<(DateTime<Utc>, std::time::Instant)>,
}

/// The time license checks use: never before what was already seen, nor before the license was
/// signed. Pure.
pub fn trusted_now(now: DateTime<Utc>, seen: DateTime<Utc>, issued_at: Option<DateTime<Utc>>) -> DateTime<Utc> {
    now.max(seen).max(issued_at.unwrap_or(now))
}

/// Sent to the UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseInfo {
    pub active: bool,
    pub plan: Option<String>,
    /// "basic", "pro" or "lifetime" (pro without an end date); None for Free.
    pub tier: Option<String>,
    pub products: Vec<String>,
    pub expires_at: Option<DateTime<Utc>>,
    /// "ABAY-****-****-2M7P"
    pub key_hint: Option<String>,
    pub problem: Option<String>,
    /// Set when the stored subscription has ended (not renewed yet): the UI offers Renew and
    /// "Check my subscription". The app runs as the free version meanwhile.
    pub ended: Option<Ended>,
    /// Limits for each tool, so the UI can explain them.
    pub limits: std::collections::BTreeMap<String, Limits>,
}

/// A subscription that ran out. Signature and device were verified; only the date failed.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ended {
    pub plan: String,
    pub key_hint: String,
    pub ended_at: Option<DateTime<Utc>>,
}

pub fn mask_key(key: &str) -> String {
    let parts: Vec<&str> = key.split('-').collect();
    if parts.len() < 2 {
        return "****".into();
    }
    parts.iter().enumerate().map(|(i, p)| if i == 0 || i == parts.len() - 1 { p.to_string() } else { "****".into() }).collect::<Vec<_>>().join("-")
}

pub fn unlocks(d: &LicenseData, tool: ToolId) -> bool {
    d.products.iter().any(|p| p == "*" || p == tool.as_str())
}

impl LicenseManager {
    #[cfg(test)]
    pub fn new(device_id: String) -> Self {
        Self::with_seen(device_id, DateTime::<Utc>::MIN_UTC)
    }

    /// `seen` = the latest time remembered from earlier runs (see `store::load_seen`).
    pub fn with_seen(device_id: String, seen: DateTime<Utc>) -> Self {
        Self {
            device_id,
            current: RwLock::new(None),
            ended: RwLock::new(None),
            problem: RwLock::new(None),
            seen: RwLock::new((seen, std::time::Instant::now())),
        }
    }

    /// `now` corrected so that turning the clock back does not help (see `trusted_now`).
    pub fn clock(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        let (seen, since) = *self.seen.read().unwrap();
        let ran = Duration::from_std(since.elapsed()).unwrap_or_default();
        let issued = self.current.read().unwrap().as_ref().map(|d| d.issued_at);
        let t = trusted_now(now, seen.checked_add_signed(ran).unwrap_or(seen), issued);
        *self.seen.write().unwrap() = (t, std::time::Instant::now());
        t
    }

    /// The latest trusted time, to store between runs.
    pub fn seen(&self) -> DateTime<Utc> {
        self.seen.read().unwrap().0
    }

    pub fn device_id(&self) -> &str {
        &self.device_id
    }

    /// Accepts a signed license if it verifies for this device; otherwise records why not.
    pub fn apply(&self, s: &SignedLicense, now: DateTime<Utc>) -> Result<LicenseData, LicenseError> {
        // A license signed "in the future" of a clock that was turned back moves time forward.
        let issued = serde_json::from_str::<LicenseData>(&s.license).ok().map(|d| d.issued_at);
        let now = trusted_now(self.clock(now), DateTime::<Utc>::MIN_UTC, issued);
        match verify(s, public_key::public_key_b64(), &self.device_id, now) {
            Ok(d) => {
                *self.ended.write().unwrap() = None;
                let overdue = validation(&d, now) == Validation::Overdue;
                *self.problem.write().unwrap() =
                    overdue.then(|| "Connect to the internet so the app can confirm your license. Paid features resume after that.".into());
                *self.current.write().unwrap() = Some(d.clone());
                Ok(d)
            }
            Err(LicenseError::Expired) => {
                // `verify` checks the date last, so this data is signed and for this device.
                *self.current.write().unwrap() = None;
                *self.problem.write().unwrap() = None;
                *self.ended.write().unwrap() = serde_json::from_str::<LicenseData>(&s.license)
                    .ok()
                    .map(|d| Ended { plan: d.plan, key_hint: mask_key(&d.key), ended_at: d.expires_at });
                Err(LicenseError::Expired)
            }
            Err(e) => {
                *self.current.write().unwrap() = None;
                *self.ended.write().unwrap() = None;
                *self.problem.write().unwrap() = Some(format!("Your license could not be used: {e}."));
                Err(e)
            }
        }
    }

    pub fn set_problem(&self, msg: String) {
        *self.problem.write().unwrap() = Some(msg);
    }

    pub fn clear(&self) {
        *self.current.write().unwrap() = None;
        *self.ended.write().unwrap() = None;
        *self.problem.write().unwrap() = None;
    }

    pub fn current(&self) -> Option<LicenseData> {
        self.current.read().unwrap().clone()
    }

    /// True if `tool` gets paid limits right now.
    pub fn is_unlocked(&self, tool: ToolId, now: DateTime<Utc>) -> bool {
        let now = self.clock(now);
        self.current().is_some_and(|d| unlocks(&d, tool) && d.expires_at.is_none_or(|e| now < e) && validation(&d, now) != Validation::Overdue)
    }

    /// The Trading Journal is its own product (not a ToolId): "*" or "journal" unlocks it.
    pub fn journal_unlocked(&self, now: DateTime<Utc>) -> bool {
        let now = self.clock(now);
        self.current()
            .is_some_and(|d| d.products.iter().any(|p| p == "*" || p == "journal") && d.expires_at.is_none_or(|e| now < e) && validation(&d, now) != Validation::Overdue)
    }

    pub fn limits_for(&self, tool: ToolId, now: DateTime<Utc>) -> Limits {
        match self.current.read().unwrap().as_ref() {
            Some(d) if self.is_unlocked(tool, now) => Limits::for_tier(d.tier()),
            _ => Limits { daily: Some(daily::free_daily(tool)), ..Limits::free() },
        }
    }

    /// Parallel jobs for the whole queue: paid if any tool is unlocked.
    pub fn max_parallel(&self, now: DateTime<Utc>) -> usize {
        ToolId::ALL.iter().map(|t| self.limits_for(*t, now).max_parallel).max().unwrap_or(1)
    }

    pub fn info(&self, now: DateTime<Utc>) -> LicenseInfo {
        let now = self.clock(now);
        let d = self.current();
        let active = d.as_ref().is_some_and(|d| ToolId::ALL.iter().any(|t| unlocks(d, *t))) && ToolId::ALL.iter().any(|t| self.is_unlocked(*t, now));
        LicenseInfo {
            active,
            plan: d.as_ref().map(|d| d.plan.clone()),
            tier: d.as_ref().filter(|_| active).map(|d| match (d.tier(), d.expires_at) {
                (Tier::Basic, _) => "basic".into(),
                (Tier::Pro, None) => "lifetime".into(),
                (Tier::Pro, Some(_)) => "pro".into(),
            }),
            products: d.as_ref().map(|d| d.products.clone()).unwrap_or_default(),
            expires_at: d.as_ref().and_then(|d| d.expires_at),
            key_hint: d.as_ref().map(|d| mask_key(&d.key)),
            problem: self.problem.read().unwrap().clone(),
            // Also covers a subscription that ran out while the app was open.
            ended: self.ended.read().unwrap().clone().or_else(|| {
                d.as_ref().filter(|d| d.expires_at.is_some_and(|e| now >= e)).map(|d| Ended { plan: d.plan.clone(), key_hint: mask_key(&d.key), ended_at: d.expires_at })
            }),
            limits: ToolId::ALL.iter().map(|t| (t.as_str().to_string(), self.limits_for(*t, now))).collect(),
        }
    }
}

/// A stable per-machine id: SHA-256 of the OS machine id with an app salt (the raw id never leaves the machine).
pub fn device_id() -> String {
    use sha2::{Digest, Sha256};
    let raw = machine_uid::get().unwrap_or_else(|_| "unknown-machine".into());
    let hash = Sha256::digest(format!("abaytools-device-v1:{raw}").as_bytes());
    hash.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

/// Computer name shown in the customer's device list on the website.
pub fn device_name() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "This computer".into())
}

#[cfg(test)]
mod tests;
