//! License commands: status, activate, deactivate, and the startup check (spec §7.2).

use crate::error::{AppError, AppResult};
use crate::jobs::JobQueue;
use crate::license::{self, api, store, LicenseInfo, LicenseManager, Validation};
use chrono::Utc;
use tauri::{AppHandle, Emitter, Manager, State};

/// License server base URL. Set `ABAY_LICENSE_API` at build time for production;
/// debug builds default to the mock server.
pub fn api_base() -> &'static str {
    option_env!("ABAY_LICENSE_API").unwrap_or(if cfg!(debug_assertions) { "http://localhost:8787" } else { "https://abaytools.com" })
}

/// Build flavor (spec §5), sent on activation so the server can see which app was used.
fn flavor() -> &'static str {
    option_env!("ABAY_FLAVOR").unwrap_or("suite")
}

/// After any license change: parallel job count follows the license, and the UI hears about it.
fn refresh(app: &AppHandle) {
    let m = app.state::<LicenseManager>();
    let (queue, wanted) = (app.state::<JobQueue>(), m.max_parallel(Utc::now()));
    if queue.max_parallel() != wanted {
        queue.set_max_parallel(wanted);
    }
    let _ = app.emit("license://changed", m.info(Utc::now()));
}

#[tauri::command]
pub fn license_info(m: State<'_, LicenseManager>) -> LicenseInfo {
    m.info(Utc::now())
}

#[tauri::command]
pub async fn activate_license(app: AppHandle, key: String) -> AppResult<LicenseInfo> {
    let key = key.trim().to_uppercase();
    if key.is_empty() || key.len() > 64 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(AppError::InvalidOptions("enter the license key exactly as in your email".into()));
    }
    api::check_base_url(api_base())?;
    let m = app.state::<LicenseManager>();
    let req = api::ActivateRequest { key: &key, device_id: m.device_id(), device_name: &license::device_name(), app_version: env!("CARGO_PKG_VERSION"), flavor: flavor() };
    let signed = api::activate(api_base(), &req).await?;
    m.apply(&signed, Utc::now()).map_err(|e| AppError::Other(format!("The server sent a license this app cannot use: {e}.")))?;
    store::save(&signed)?;
    refresh(&app);
    Ok(m.info(Utc::now()))
}

/// Sign in with the abaytools.com account instead of typing the key.
#[tauri::command]
pub async fn sign_in(app: AppHandle, email: String, password: String) -> AppResult<LicenseInfo> {
    let email = email.trim().to_lowercase();
    if !email.contains('@') || email.len() > 254 || password.is_empty() || password.len() > 1024 {
        return Err(AppError::InvalidOptions("enter the email and password of your Abay account".into()));
    }
    api::check_base_url(api_base())?;
    let m = app.state::<LicenseManager>();
    let req = api::ActivateRequest { key: "", device_id: m.device_id(), device_name: &license::device_name(), app_version: env!("CARGO_PKG_VERSION"), flavor: flavor() };
    let signed = api::login(api_base(), &email, &password, &req).await?;
    m.apply(&signed, Utc::now()).map_err(|e| AppError::Other(format!("The server sent a license this app cannot use: {e}.")))?;
    store::save(&signed)?;
    refresh(&app);
    Ok(m.info(Utc::now()))
}

/// "Check my subscription": asks the server now (e.g. right after renewing on the website).
#[tauri::command]
pub async fn refresh_license(app: AppHandle) -> AppResult<LicenseInfo> {
    let m = app.state::<LicenseManager>();
    let Some(stored) = store::load() else { return Ok(m.info(Utc::now())) };
    let key = serde_json::from_str::<license::LicenseData>(&stored.license).map_err(|_| AppError::Other("the stored license is damaged; activate again".into()))?.key;
    api::check_base_url(api_base())?;
    match api::validate(api_base(), &key, m.device_id()).await {
        Ok(fresh) => {
            // An Expired result here still updates the "ended" state shown to the user.
            if m.apply(&fresh, Utc::now()).is_ok() || m.current().is_none() {
                store::save(&fresh)?;
            }
        }
        Err(api::ApiError::Expired) => {} // still not renewed: keep showing "ended"
        Err(e @ (api::ApiError::Revoked | api::ApiError::InvalidKey)) => {
            store::clear()?;
            m.clear();
            m.set_problem(e.to_string());
        }
        Err(e) => return Err(e.into()),
    }
    refresh(&app);
    Ok(m.info(Utc::now()))
}

#[tauri::command]
pub async fn deactivate_license(app: AppHandle) -> AppResult<LicenseInfo> {
    let m = app.state::<LicenseManager>();
    let key = m.current().map(|d| d.key).or_else(|| store::load().and_then(|s| serde_json::from_str::<license::LicenseData>(&s.license).ok()).map(|d| d.key));
    if let Some(key) = key {
        api::check_base_url(api_base())?;
        // Free the device slot on the server first; if offline, keep the license so nothing is lost.
        api::deactivate(api_base(), &key, m.device_id()).await?;
    }
    store::clear()?;
    m.clear();
    refresh(&app);
    Ok(m.info(Utc::now()))
}

/// Startup: load the stored license, then re-validate in the background when due.
/// Offline is fine within the grace period; revoked/expired answers remove the license.
pub fn start(app: &AppHandle) {
    let m = app.state::<LicenseManager>();
    let Some(signed) = store::load() else { return refresh(app) };
    let applied = m.apply(&signed, Utc::now());
    refresh(app);
    let key = match &applied {
        Ok(data) if license::validation(data, Utc::now()) != Validation::NotNeeded => data.key.clone(),
        // Expired: the customer may have renewed on the website; the server sends the new date.
        Err(license::LicenseError::Expired) => match serde_json::from_str::<license::LicenseData>(&signed.license) {
            Ok(d) => d.key,
            Err(_) => return,
        },
        _ => return,
    };
    if api::check_base_url(api_base()).is_err() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let m = app.state::<LicenseManager>();
        match api::validate(api_base(), &key, m.device_id()).await {
            Ok(fresh) => {
                if m.apply(&fresh, Utc::now()).is_ok() {
                    let _ = store::save(&fresh);
                }
            }
            Err(api::ApiError::Offline) => {} // grace period handles this
            Err(api::ApiError::Expired) => {} // not renewed yet: keep it, keep showing "ended"
            Err(e @ (api::ApiError::Revoked | api::ApiError::InvalidKey)) => {
                let _ = store::clear();
                m.clear();
                m.set_problem(e.to_string());
            }
            Err(_) => {}
        }
        refresh(&app);
    });
}
