//! Cloud backup with one button (Google Drive, Dropbox). Sign-in uses the provider's own page in
//! the browser (OAuth with PKCE and a loopback address); the app never sees the password. Only
//! the refresh token is kept, in the journal database. A backup is the same .zip as a local one,
//! uploaded to an "Abay Trading Journal" place in the user's drive.
//!
//! The client ids are compiled in (ABAY_GDRIVE_CLIENT_ID / _SECRET, ABAY_DROPBOX_APP_KEY): they
//! come from the owner's Google Cloud and Dropbox app registrations. Without them the buttons
//! say the build isn't set up.

use super::backup::write_backup;
use super::{bad, data_dir, db_err, Journal};
use crate::error::{AppError, AppResult};
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Google,
    Dropbox,
}

struct Conf {
    client_id: &'static str,
    /// Google "installed app" clients have a secret that is not secret (it ships in the app).
    secret: Option<&'static str>,
    auth: &'static str,
    token: &'static str,
    scope: &'static str,
}

fn conf(p: Provider) -> Option<Conf> {
    match p {
        Provider::Google => option_env!("ABAY_GDRIVE_CLIENT_ID").filter(|v| !v.is_empty()).map(|id| Conf {
            client_id: id,
            secret: option_env!("ABAY_GDRIVE_CLIENT_SECRET").filter(|v| !v.is_empty()),
            auth: "https://accounts.google.com/o/oauth2/v2/auth",
            token: "https://oauth2.googleapis.com/token",
            scope: "https://www.googleapis.com/auth/drive.file",
        }),
        Provider::Dropbox => option_env!("ABAY_DROPBOX_APP_KEY").filter(|v| !v.is_empty()).map(|id| Conf {
            client_id: id,
            secret: None,
            auth: "https://www.dropbox.com/oauth2/authorize",
            token: "https://api.dropboxapi.com/oauth2/token",
            scope: "files.content.write",
        }),
    }
}

/// Registered as redirect URIs (http://127.0.0.1:<port>/) in the Dropbox App Console.
const DROPBOX_PORTS: [u16; 3] = [53682, 53683, 53684];

fn key(p: Provider) -> &'static str {
    match p {
        Provider::Google => "cloud_google",
        Provider::Dropbox => "cloud_dropbox",
    }
}

#[derive(Serialize, Deserialize)]
struct Saved {
    refresh_token: String,
    #[serde(default)]
    last_backup: Option<String>,
    #[serde(default)]
    folder_id: Option<String>,
}

fn load(conn: &Connection, p: Provider) -> AppResult<Option<Saved>> {
    let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [key(p)], |r| r.get(0)).optional().map_err(db_err)?;
    Ok(raw.and_then(|r| serde_json::from_str(&r).ok()))
}

fn store(conn: &Connection, p: Provider, s: &Saved) -> AppResult<()> {
    let json = serde_json::to_string(s).map_err(|e| AppError::Other(e.to_string()))?;
    conn.execute("INSERT INTO settings(key, value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key(p), json]).map_err(db_err)?;
    Ok(())
}

/// PKCE: a random verifier and its S256 challenge.
pub fn pkce() -> (String, String) {
    let verifier = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// `code` and `state` from the browser's redirect request line ("GET /?code=..&state=.. HTTP/1.1").
pub fn parse_redirect(request: &str) -> Option<(String, String)> {
    let path = request.lines().next()?.split_whitespace().nth(1)?;
    let query = path.split_once('?')?.1;
    let mut code = None;
    let mut state = None;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=')?;
        let v = percent_decode(v);
        match k {
            "code" => code = Some(v),
            "state" => state = Some(v),
            _ => {}
        }
    }
    Some((code?, state?))
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
}

fn net(e: reqwest::Error) -> AppError {
    AppError::Other(format!("Couldn't reach the cloud service: {e}"))
}

fn client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder().timeout(Duration::from_secs(600)).build().map_err(net)
}

async fn token_request(c: &Conf, form: &[(&str, &str)]) -> AppResult<Tokens> {
    let mut all: Vec<(&str, &str)> = form.to_vec();
    all.push(("client_id", c.client_id));
    if let Some(s) = c.secret {
        all.push(("client_secret", s));
    }
    let res = client()?.post(c.token).form(&all).send().await.map_err(net)?;
    if !res.status().is_success() {
        return Err(bad("The cloud service refused the sign-in. Connect again."));
    }
    res.json::<Tokens>().await.map_err(net)
}

/// Opens the provider's sign-in page and waits (up to 3 minutes) for the redirect.
#[tauri::command]
pub async fn journal_cloud_connect(app: tauri::AppHandle, provider: Provider) -> AppResult<()> {
    use tauri::Manager;
    let c = conf(provider).ok_or_else(|| bad("Cloud backup isn't set up in this build yet."))?;
    // Google takes any loopback port; Dropbox only the exact registered ones.
    let listener = match provider {
        Provider::Google => tokio::net::TcpListener::bind("127.0.0.1:0").await?,
        Provider::Dropbox => {
            let mut found = None;
            for port in DROPBOX_PORTS {
                if let Ok(l) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
                    found = Some(l);
                    break;
                }
            }
            found.ok_or_else(|| bad("Couldn't open a local port for the Dropbox sign-in. Close other apps and try again."))?
        }
    };
    let redirect = format!("http://127.0.0.1:{}/", listener.local_addr()?.port());
    let (verifier, challenge) = pkce();
    let state = uuid::Uuid::new_v4().simple().to_string();
    let mut url = format!(
        "{}?client_id={}&redirect_uri={}&response_type=code&code_challenge={}&code_challenge_method=S256&state={}&scope={}",
        c.auth,
        enc(c.client_id),
        enc(&redirect),
        challenge,
        state,
        enc(c.scope)
    );
    url.push_str(match provider {
        Provider::Google => "&access_type=offline&prompt=consent",
        Provider::Dropbox => "&token_access_type=offline",
    });
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| AppError::Other(e.to_string()))?;

    let (code, got_state) = tokio::time::timeout(Duration::from_secs(180), async {
        loop {
            let (mut sock, _) = listener.accept().await?;
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await?;
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let found = parse_redirect(&req);
            let body = if found.is_some() { "Signed in. You can close this tab and go back to Abay Trading Journal." } else { "Waiting for sign-in…" };
            let _ = sock
                .write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes())
                .await;
            if let Some(f) = found {
                return Ok::<_, std::io::Error>(f);
            }
        }
    })
    .await
    .map_err(|_| bad("Sign-in took too long. Try again."))??;
    if got_state != state {
        return Err(bad("Sign-in answer didn't match. Try again."));
    }
    let tokens = token_request(&c, &[("grant_type", "authorization_code"), ("code", &code), ("redirect_uri", &redirect), ("code_verifier", &verifier)]).await?;
    let refresh = tokens.refresh_token.ok_or_else(|| bad("The cloud service didn't allow offline access. Connect again."))?;
    let j = app.state::<Journal>();
    j.with(|conn| store(conn, provider, &Saved { refresh_token: refresh, last_backup: None, folder_id: None }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    pub provider: Provider,
    /// Client id compiled in.
    pub available: bool,
    pub connected: bool,
    pub last_backup: Option<String>,
}

#[tauri::command]
pub fn journal_cloud_status(j: tauri::State<'_, Journal>) -> AppResult<Vec<CloudStatus>> {
    j.with(|c| {
        [Provider::Google, Provider::Dropbox]
            .into_iter()
            .map(|p| {
                let saved = load(c, p)?;
                Ok(CloudStatus { provider: p, available: conf(p).is_some(), connected: saved.is_some(), last_backup: saved.and_then(|s| s.last_backup) })
            })
            .collect()
    })
}

#[tauri::command]
pub fn journal_cloud_disconnect(j: tauri::State<'_, Journal>, provider: Provider) -> AppResult<()> {
    j.with(|c| {
        c.execute("DELETE FROM settings WHERE key=?1", [key(provider)]).map_err(db_err)?;
        Ok(())
    })
}

async fn google_upload(cl: &reqwest::Client, token: &str, saved: &mut Saved, name: &str, bytes: Vec<u8>) -> AppResult<()> {
    let auth = format!("Bearer {token}");
    // One folder per user, made by the app (drive.file only sees files the app created).
    if saved.folder_id.is_none() {
        let res = cl
            .post("https://www.googleapis.com/drive/v3/files")
            .header("Authorization", &auth)
            .json(&serde_json::json!({ "name": "Abay Trading Journal backups", "mimeType": "application/vnd.google-apps.folder" }))
            .send()
            .await
            .map_err(net)?;
        if !res.status().is_success() {
            return Err(bad("Google Drive refused to make the backup folder."));
        }
        #[derive(Deserialize)]
        struct Id {
            id: String,
        }
        saved.folder_id = Some(res.json::<Id>().await.map_err(net)?.id);
    }
    let start = cl
        .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable")
        .header("Authorization", &auth)
        .json(&serde_json::json!({ "name": name, "parents": [saved.folder_id.as_deref().unwrap_or_default()] }))
        .send()
        .await
        .map_err(net)?;
    let location = start.headers().get("location").and_then(|v| v.to_str().ok()).map(str::to_owned);
    let location = location.ok_or_else(|| bad("Google Drive didn't accept the upload."))?;
    let res = cl.put(location).header("Content-Type", "application/zip").body(bytes).send().await.map_err(net)?;
    if !res.status().is_success() {
        return Err(bad("Google Drive upload failed. Try again."));
    }
    Ok(())
}

async fn dropbox_upload(cl: &reqwest::Client, token: &str, name: &str, bytes: Vec<u8>) -> AppResult<()> {
    if bytes.len() > 150 * 1024 * 1024 {
        return Err(bad("This backup is over 150 MB, too big for a single Dropbox upload. Back up to a folder instead."));
    }
    let arg = serde_json::json!({ "path": format!("/{name}"), "mode": "add", "autorename": true }).to_string();
    let res = cl
        .post("https://content.dropboxapi.com/2/files/upload")
        .header("Authorization", format!("Bearer {token}"))
        .header("Dropbox-API-Arg", arg)
        .header("Content-Type", "application/octet-stream")
        .body(bytes)
        .send()
        .await
        .map_err(net)?;
    if !res.status().is_success() {
        return Err(bad("Dropbox upload failed. Try again."));
    }
    Ok(())
}

/// Makes a backup and uploads it. Returns the file name.
#[tauri::command]
pub async fn journal_cloud_backup(app: tauri::AppHandle, provider: Provider) -> AppResult<String> {
    use tauri::Manager;
    let c = conf(provider).ok_or_else(|| bad("Cloud backup isn't set up in this build yet."))?;
    let j = app.state::<Journal>();
    let mut saved = j.with(|conn| load(conn, provider))?.ok_or_else(|| bad("Connect the cloud account first."))?;
    let name = format!("Abay Trading Journal backup {}.zip", chrono::Local::now().format("%Y-%m-%d %H%M%S"));
    let tmp = std::env::temp_dir().join(format!("abay-journal-{}.zip", uuid::Uuid::new_v4().simple()));
    j.with(|conn| write_backup(conn, &data_dir().join("media"), &tmp))?;
    let bytes = std::fs::read(&tmp);
    let _ = std::fs::remove_file(&tmp);
    let bytes = bytes?;
    let tokens = token_request(&c, &[("grant_type", "refresh_token"), ("refresh_token", &saved.refresh_token)]).await?;
    let cl = client()?;
    match provider {
        Provider::Google => google_upload(&cl, &tokens.access_token, &mut saved, &name, bytes).await?,
        Provider::Dropbox => dropbox_upload(&cl, &tokens.access_token, &name, bytes).await?,
    }
    if let Some(r) = tokens.refresh_token {
        saved.refresh_token = r;
    }
    saved.last_backup = Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true));
    j.with(|conn| store(conn, provider, &saved))?;
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::db;

    #[test]
    fn pkce_challenge_is_s256_of_verifier() {
        let (v, c) = pkce();
        assert_eq!(v.len(), 64);
        assert_eq!(c, base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(v.as_bytes())));
        assert_ne!(pkce().0, v);
    }

    #[test]
    fn reads_the_redirect() {
        let req = "GET /?state=abc&code=4%2F0Ad-x_y&scope=x HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        assert_eq!(parse_redirect(req), Some(("4/0Ad-x_y".into(), "abc".into())));
        assert_eq!(parse_redirect("GET /favicon.ico HTTP/1.1"), None);
        assert_eq!(enc("a b/c"), "a%20b%2Fc");
    }

    #[test]
    fn keeps_and_forgets_the_token() {
        let c = db::memory();
        assert!(load(&c, Provider::Google).unwrap().is_none());
        store(&c, Provider::Google, &Saved { refresh_token: "r".into(), last_backup: None, folder_id: Some("f".into()) }).unwrap();
        assert_eq!(load(&c, Provider::Google).unwrap().unwrap().folder_id.as_deref(), Some("f"));
        assert!(load(&c, Provider::Dropbox).unwrap().is_none());
    }
}
