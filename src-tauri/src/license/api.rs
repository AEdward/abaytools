//! License server calls (spec §7.2). HTTPS only, except `localhost` for the mock server.

use super::SignedLicense;
use crate::error::{AppError, AppResult};
use serde::Deserialize;
use std::time::Duration;

/// Errors the server can answer with, mapped to messages for people.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ApiError {
    #[error("That license key was not found. Check it and try again.")]
    InvalidKey,
    #[error("This key is already used on the maximum number of computers. Remove one on the website, then try again.")]
    DeviceLimit { manage_url: Option<String> },
    #[error("This license has expired. Renew it on the website.")]
    Expired,
    #[error("This license has been revoked. Contact support.")]
    Revoked,
    #[error("Wrong email or password.")]
    InvalidCredentials,
    #[error("This account has no active subscription. Buy or renew one on the website.")]
    NoSubscription,
    #[error("This is a Teams key. Sign in with the email your team invited instead of typing the key.")]
    TeamSignIn,
    #[error("Could not reach the license server. Check your internet connection.")]
    Offline,
    #[error("The license server answered unexpectedly: {0}")]
    Unexpected(String),
}

impl From<ApiError> for AppError {
    fn from(e: ApiError) -> Self {
        AppError::Other(e.to_string())
    }
}

#[derive(Deserialize)]
struct ErrorBody {
    error: String,
    manage_url: Option<String>,
}

/// Maps an HTTP error status + body to an [`ApiError`].
pub fn map_error(status: u16, body: &str) -> ApiError {
    match serde_json::from_str::<ErrorBody>(body) {
        Ok(b) => match b.error.as_str() {
            "invalid_key" => ApiError::InvalidKey,
            "device_limit" => ApiError::DeviceLimit { manage_url: b.manage_url },
            "expired" => ApiError::Expired,
            "revoked" => ApiError::Revoked,
            "invalid_credentials" => ApiError::InvalidCredentials,
            "no_subscription" => ApiError::NoSubscription,
            "team_sign_in" => ApiError::TeamSignIn,
            other => ApiError::Unexpected(format!("{status} {other}")),
        },
        Err(_) => ApiError::Unexpected(format!("HTTP {status}")),
    }
}

/// HTTPS required; plain HTTP only for localhost (the mock server in development).
pub fn check_base_url(base: &str) -> AppResult<()> {
    let ok = base.starts_with("https://") || base.starts_with("http://localhost") || base.starts_with("http://127.0.0.1");
    if ok { Ok(()) } else { Err(AppError::Other("the license server address must use HTTPS".into())) }
}

async fn post(base: &str, path: &str, body: serde_json::Value) -> Result<String, ApiError> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(20)).build().map_err(|e| ApiError::Unexpected(e.to_string()))?;
    let res = client.post(format!("{}{path}", base.trim_end_matches('/'))).json(&body).send().await.map_err(|_| ApiError::Offline)?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|_| ApiError::Offline)?;
    if (200..300).contains(&status) { Ok(text) } else { Err(map_error(status, &text)) }
}

fn signed(text: &str) -> Result<SignedLicense, ApiError> {
    serde_json::from_str(text).map_err(|_| ApiError::Unexpected("not a license".into()))
}

pub struct ActivateRequest<'a> {
    pub key: &'a str,
    pub device_id: &'a str,
    pub device_name: &'a str,
    pub app_version: &'a str,
    pub flavor: &'a str,
}

pub async fn activate(base: &str, r: &ActivateRequest<'_>) -> Result<SignedLicense, ApiError> {
    let body = serde_json::json!({ "key": r.key, "device_id": r.device_id, "device_name": r.device_name, "app_version": r.app_version, "flavor": r.flavor });
    signed(&post(base, "/api/activate", body).await?)
}

/// "Sign in with your Abay account": the server finds the account's subscription and returns
/// the same signed license as activating its key. The password is sent once over HTTPS and
/// never stored.
pub async fn login(base: &str, email: &str, password: &str, r: &ActivateRequest<'_>) -> Result<SignedLicense, ApiError> {
    let body = serde_json::json!({ "email": email, "password": password, "device_id": r.device_id, "device_name": r.device_name, "app_version": r.app_version, "flavor": r.flavor });
    signed(&post(base, "/api/login", body).await?)
}

pub async fn validate(base: &str, key: &str, device_id: &str) -> Result<SignedLicense, ApiError> {
    signed(&post(base, "/api/validate", serde_json::json!({ "key": key, "device_id": device_id })).await?)
}

pub async fn deactivate(base: &str, key: &str, device_id: &str) -> Result<(), ApiError> {
    post(base, "/api/deactivate", serde_json::json!({ "key": key, "device_id": device_id })).await.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_errors_map_to_messages() {
        assert_eq!(map_error(404, r#"{"error":"invalid_key"}"#), ApiError::InvalidKey);
        assert_eq!(map_error(401, r#"{"error":"invalid_credentials"}"#), ApiError::InvalidCredentials);
        assert_eq!(map_error(404, r#"{"error":"no_subscription"}"#), ApiError::NoSubscription);
        assert_eq!(map_error(403, r#"{"error":"team_sign_in"}"#), ApiError::TeamSignIn);
        assert_eq!(map_error(403, r#"{"error":"expired"}"#), ApiError::Expired);
        assert_eq!(
            map_error(409, r#"{"error":"device_limit","manage_url":"https://abaytools.com/account/devices"}"#),
            ApiError::DeviceLimit { manage_url: Some("https://abaytools.com/account/devices".into()) }
        );
        assert!(matches!(map_error(500, "<html>"), ApiError::Unexpected(_)));
    }

    #[test]
    fn https_only_except_localhost() {
        assert!(check_base_url("https://abaytools.com").is_ok());
        assert!(check_base_url("http://localhost:8787").is_ok());
        assert!(check_base_url("http://abaytools.com").is_err());
    }
}
