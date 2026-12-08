//! Quick capture: global shortcuts / tray → overlay windows → screenshot or text, then a small
//! preview in the corner. Works with the main window hidden (background mode).

use crate::engines::ocr::OcrLang;
use crate::engines::screenshot::{self, CaptureSession, Mode, MonitorShot, Rect};
use crate::error::{AppError, AppResult};
use crate::jobs::ToolId;
use crate::license::LicenseManager;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

/// Settings that background capture needs without the UI: kept in the app config folder.
/// Global shortcuts, as accelerator strings ("CommandOrControl+Shift+X", "PrintScreen", ...).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcuts {
    pub image: String,
    pub text: String,
    pub record: String,
    pub color: String,
}

impl Default for Shortcuts {
    fn default() -> Self {
        Self {
            image: "CommandOrControl+Shift+X".into(),
            text: "CommandOrControl+Shift+Alt+T".into(),
            record: "CommandOrControl+Shift+Alt+R".into(),
            color: "CommandOrControl+Shift+Alt+C".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CaptureSettings {
    pub shortcuts: Shortcuts,
    /// Seconds to wait before freezing the screen (0, 3, 5, 10).
    pub delay: u32,
    pub screenshot_dir: Option<PathBuf>,
    pub ocr_languages: Vec<OcrLang>,
    /// Autostart is switched on once on first launch; after that the user's choice stands.
    pub autostart_initialized: bool,
    /// The "still running in the tray" notice was shown once.
    pub tray_notice_shown: bool,
}

impl Default for CaptureSettings {
    fn default() -> Self {
        Self { shortcuts: Shortcuts::default(), delay: 0, screenshot_dir: None, ocr_languages: vec![OcrLang::Eng, OcrLang::Amh], autostart_initialized: false, tray_notice_shown: false }
    }
}

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("capture.json"))
}

pub fn load_settings(app: &AppHandle) -> CaptureSettings {
    settings_path(app).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_settings(app: &AppHandle, s: &CaptureSettings) -> AppResult<()> {
    let p = settings_path(app).ok_or_else(|| AppError::Other("no settings folder".into()))?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(p, serde_json::to_vec_pretty(s).map_err(|e| AppError::Other(e.to_string()))?)?;
    Ok(())
}

pub fn screenshot_dir(app: &AppHandle) -> PathBuf {
    load_settings(app).screenshot_dir.unwrap_or_else(screenshot::default_dir)
}

/// What the corner preview shows.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Preview {
    Image { path: PathBuf, width: u32, height: u32 },
    Text { text: String },
    Color { hex: String },
    Video { path: PathBuf },
    /// `upgrade`: the feature is part of the paid version (shows an Upgrade button).
    Error { message: String, upgrade: bool },
    /// Information. `action` names a button: "shortcuts" opens the shortcut settings.
    Notice { message: String, action: Option<String> },
}

/// Shows an information notice in the corner (works with no main window).
pub fn notice(app: &AppHandle, message: &str, action: Option<&str>) {
    show_preview(app, Preview::Notice { message: message.into(), action: action.map(Into::into) });
}

fn err(message: impl ToString) -> Preview {
    Preview::Error { message: message.to_string(), upgrade: false }
}

#[derive(Default)]
pub struct Capture {
    session: Mutex<Option<CaptureSession>>,
    preview: Mutex<Option<Preview>>,
}

const OVERLAY: &str = "overlay-";
const PREVIEW: &str = "preview";

/// Starts a capture: freezes every monitor and opens one overlay per monitor.
/// `from_app`: the main window is hidden first (so it is not in the picture) and shown after.
/// The delay setting (screenshots only) gives time to open a menu before the screen freezes.
pub async fn start(app: AppHandle, mode: Mode, from_app: bool) -> AppResult<()> {
    let state = app.state::<Capture>();
    if state.session.lock().unwrap().is_some() {
        return Ok(()); // already selecting
    }
    // Paid feature, enforced here (not just in the UI).
    let limits = app.state::<LicenseManager>().limits_for(ToolId::Screenshot, chrono::Utc::now());
    if mode == Mode::Text && !limits.capture_ocr {
        show_preview(&app, Preview::Error { message: "Screenshot → text is part of the paid version.".into(), upgrade: true });
        return Ok(());
    }
    // The record shortcut toggles: pressing it while recording stops the recording.
    if matches!(mode, Mode::Record | Mode::Gif) && super::recorder::is_recording(&app).await {
        let _ = super::recorder::stop(&app).await;
        return Ok(());
    }
    let delay = if matches!(mode, Mode::Image | Mode::Text) { load_settings(&app).delay.min(30) } else { 0 };
    let main = app.get_webview_window("main");
    let restore = from_app && main.as_ref().is_some_and(|w| w.is_visible().unwrap_or(false));
    if restore && let Some(w) = &main {
        let _ = w.hide();
        tokio::time::sleep(std::time::Duration::from_millis(250)).await; // let it disappear
    }
    if delay > 0 {
        let _ = app.emit("capture://countdown", delay);
        tokio::time::sleep(std::time::Duration::from_secs(delay as u64)).await;
    }
    if let Some(w) = app.get_webview_window(PREVIEW) {
        let _ = w.close();
    }
    let session = tauri::async_runtime::spawn_blocking(move || screenshot::capture_all(mode, restore))
        .await
        .map_err(|e| AppError::Other(format!("capture crashed: {e}")))??;
    for m in &session.monitors {
        let _ = app.asset_protocol_scope().allow_file(&m.image);
        let win = WebviewWindowBuilder::new(&app, format!("{OVERLAY}{}", m.index), WebviewUrl::App("index.html".into()))
            .title("Abay capture")
            .decorations(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .visible(false)
            .build()
            .map_err(|e| AppError::Other(e.to_string()))?;
        let _ = win.set_position(PhysicalPosition::new(m.x, m.y));
        let _ = win.set_size(PhysicalSize::new(m.width, m.height));
    }
    *state.session.lock().unwrap() = Some(session);
    Ok(())
}

/// Closes overlays, ends the session and restores the main window if we hid it.
fn end(app: &AppHandle) -> Option<CaptureSession> {
    for (label, w) in app.webview_windows() {
        if label.starts_with(OVERLAY) {
            let _ = w.close();
        }
    }
    let s = app.state::<Capture>().session.lock().unwrap().take();
    if s.as_ref().is_some_and(|s| s.restore_main)
        && let Some(w) = app.get_webview_window("main")
    {
        let _ = w.show();
    }
    s
}

/// The small window in the bottom-right corner of the primary screen.
fn show_preview(app: &AppHandle, p: Preview) {
    *app.state::<Capture>().preview.lock().unwrap() = Some(p.clone());
    if let Some(w) = app.get_webview_window(PREVIEW) {
        let _ = app.emit_to(PREVIEW, "preview://update", p);
        let _ = w.show();
        return;
    }
    let Ok(w) = WebviewWindowBuilder::new(app, PREVIEW, WebviewUrl::App("index.html".into()))
        .title("Abay capture")
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .inner_size(340.0, 250.0)
        .visible(false)
        .build()
    else {
        return;
    };
    if let Ok(Some(m)) = w.primary_monitor() {
        let (area, scale) = (m.work_area(), m.scale_factor());
        let (pw, ph) = ((340.0 * scale) as i32, (250.0 * scale) as i32);
        let margin = (16.0 * scale) as i32;
        let _ = w.set_position(PhysicalPosition::new(area.position.x + area.size.width as i32 - pw - margin, area.position.y + area.size.height as i32 - ph - margin));
    }
    let _ = w.show();
}

/// Overlay → what it needs to draw: the frozen picture, its size and the windows on it.
#[tauri::command]
pub fn capture_info(app: AppHandle, index: usize) -> AppResult<(Mode, MonitorShot)> {
    let s = app.state::<Capture>();
    let guard = s.session.lock().unwrap();
    let session = guard.as_ref().ok_or_else(|| AppError::Other("no capture in progress".into()))?;
    let m = session.monitors.iter().find(|m| m.index == index).ok_or_else(|| AppError::Other("unknown screen".into()))?;
    Ok((session.mode, m.clone()))
}

/// The overlay finished: crop, then save + copy (image) or read + copy (text).
#[tauri::command]
pub async fn capture_finish(app: AppHandle, index: usize, rect: Rect) -> AppResult<()> {
    let Some(session) = end(&app) else { return Ok(()) };
    let shot = session.monitors.iter().find(|m| m.index == index).cloned().ok_or_else(|| AppError::Other("unknown screen".into()))?;
    let mode = session.mode;
    let dir = screenshot_dir(&app);
    let langs = load_settings(&app).ocr_languages;
    if mode == Mode::Color {
        let hex = screenshot::pixel_hex(&shot, rect.x.max(0) as u32, rect.y.max(0) as u32);
        drop(session);
        let p = match hex.and_then(|h| screenshot::copy_text(&h).map(|_| h)) {
            Ok(hex) => Preview::Color { hex },
            Err(e) => err(e),
        };
        show_preview(&app, p);
        return Ok(());
    }
    if mode == Mode::Pick {
        // Desktop coordinates of the chosen area, for the Recorder page's "Part of the screen".
        let (x, y, w, h) = screenshot::clamp(rect, shot.width, shot.height).ok_or_else(|| AppError::InvalidOptions("the selected area is empty".into()))?;
        let picked = Rect { x: shot.x + x as i32, y: shot.y + y as i32, width: w, height: h };
        let _ = app.emit_to("main", "capture://picked", picked);
        return Ok(());
    }
    if matches!(mode, Mode::Record | Mode::Gif) {
        drop(session);
        return start_quick_recording(app, &shot, rect, mode == Mode::Gif).await;
    }
    // Free plan: screenshots (and screen text) per day.
    if let Err(e) = super::settings::take_daily(&app, ToolId::Screenshot, 1) {
        drop(session);
        show_preview(&app, Preview::Error { message: e.to_string(), upgrade: true });
        return Ok(());
    }
    if mode == Mode::Scroll {
        // The overlay is gone; scroll the real screen and stitch one long picture.
        let (x, y, w, h) = screenshot::clamp(rect, shot.width, shot.height).ok_or_else(|| AppError::InvalidOptions("the selected area is empty".into()))?;
        let index = shot.index;
        drop(session);
        let saved = tauri::async_runtime::spawn_blocking(move || {
            let img = crate::engines::scroll_capture::capture(index, x, y, w, h, &|_| {})?;
            let path = screenshot::save_png(&img, &dir)?;
            let _ = screenshot::copy_image(&img);
            AppResult::Ok((path, img.width(), img.height()))
        })
        .await
        .map_err(|e| AppError::Other(e.to_string()))?;
        let preview = match saved {
            Ok((path, width, height)) => {
                let _ = app.asset_protocol_scope().allow_file(&path);
                Preview::Image { path, width, height }
            }
            Err(e) => err(e),
        };
        show_preview(&app, preview);
        return Ok(());
    }
    let img = tauri::async_runtime::spawn_blocking(move || screenshot::crop(&shot, rect))
        .await
        .map_err(|e| AppError::Other(e.to_string()))??;
    drop(session); // frozen pictures are deleted with the session
    let preview = match mode {
        Mode::Image => {
            let (width, height) = img.dimensions();
            let saved = tauri::async_runtime::spawn_blocking(move || {
                let path = screenshot::save_png(&img, &dir)?;
                // Copy even if saving worked but the clipboard is busy: report only the copy failure.
                let copied = screenshot::copy_image(&img);
                AppResult::Ok((path, copied))
            })
            .await
            .map_err(|e| AppError::Other(e.to_string()))?;
            match saved {
                Ok((path, _)) => {
                    let _ = app.asset_protocol_scope().allow_file(&path);
                    Preview::Image { path, width, height }
                }
                Err(e) => err(e),
            }
        }
        Mode::Color | Mode::Record | Mode::Gif | Mode::Pick | Mode::Scroll => unreachable!("handled above"),
        Mode::Text => match screenshot::read_text(&img, if langs.is_empty() { &[OcrLang::Eng] } else { &langs }).await {
            Ok(text) if text.is_empty() => err("No text was found in that area."),
            Ok(text) => match screenshot::copy_text(&text) {
                Ok(()) => Preview::Text { text },
                Err(e) => err(e),
            },
            Err(e) => err(e),
        },
    };
    show_preview(&app, preview);
    Ok(())
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle) {
    end(&app);
}

#[tauri::command]
pub async fn capture_start(app: AppHandle, mode: Mode) -> AppResult<()> {
    start(app, mode, true).await
}

#[tauri::command]
pub fn preview_info(app: AppHandle) -> Option<Preview> {
    app.state::<Capture>().preview.lock().unwrap().clone()
}

const RECBAR: &str = "recbar";

/// Quick recording of the area chosen in the overlay, with a small floating control bar.
async fn start_quick_recording(app: AppHandle, shot: &MonitorShot, rect: Rect, gif: bool) -> AppResult<()> {
    use crate::engines::recorder::{RecordOptions, Source};
    let (x, y, w, h) = screenshot::clamp(rect, shot.width, shot.height).ok_or_else(|| AppError::InvalidOptions("the selected area is empty".into()))?;
    let opts = RecordOptions {
        source: Source::Region { x: shot.x + x as i32, y: shot.y + y as i32, width: w.max(16), height: h.max(16) },
        fps: 30,
        cursor: true,
        cursor_ring: false,
        camera: None,
        mic: None,
        system_audio: !gif, // a GIF has no sound
    };
    let dir = screenshot_dir(&app);
    if let Err(e) = super::recorder::start_session(app.clone(), opts, dir, Some(gif)).await {
        show_preview(&app, err(e));
        return Ok(());
    }
    // Floating bar at the top centre of the monitor; hidden from screen capture.
    if let Ok(bar) = WebviewWindowBuilder::new(&app, RECBAR, WebviewUrl::App("index.html".into()))
        .title("Abay recording")
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .inner_size(300.0, 52.0)
        .visible(false)
        .build()
    {
        let scale = bar.scale_factor().unwrap_or(1.0);
        let bw = (300.0 * scale) as i32;
        let _ = bar.set_position(PhysicalPosition::new(shot.x + (shot.width as i32 - bw) / 2, shot.y + (12.0 * scale) as i32));
        exclude_from_capture(&bar);
        let _ = bar.show();
    }
    Ok(())
}

/// Keeps a window out of screenshots and recordings (Windows 10 2004+).
fn exclude_from_capture(w: &tauri::WebviewWindow) {
    #[cfg(windows)]
    if let Ok(hwnd) = w.hwnd() {
        // SAFETY: a valid window handle owned by this process.
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::SetWindowDisplayAffinity(hwnd.0 as _, 0x11) }; // WDA_EXCLUDEFROMCAPTURE
    }
    #[cfg(not(windows))]
    let _ = w;
}

/// After a quick recording: close the bar, make the GIF if asked, show the result in the corner.
pub async fn after_recording(app: AppHandle, result: Result<PathBuf, String>, gif: bool, hit_limit: bool) {
    if let Some(w) = app.get_webview_window(RECBAR) {
        let _ = w.close();
    }
    let preview = match result {
        Err(e) => err(e),
        Ok(mp4) if gif => match make_gif(&mp4).await {
            Ok(path) => {
                let _ = app.asset_protocol_scope().allow_file(&path);
                let (width, height) = image::image_dimensions(&path).unwrap_or((0, 0));
                Preview::Image { path, width, height }
            }
            Err(e) => err(e),
        },
        Ok(path) => Preview::Video { path },
    };
    show_preview(&app, preview);
    if hit_limit {
        let _ = app.emit("capture://hit-limit", ());
    }
}

/// MP4 → GIF next to it ("<name>.gif"); the MP4 is removed (it was only the source).
async fn make_gif(mp4: &std::path::Path) -> AppResult<PathBuf> {
    let dir = mp4.parent().ok_or_else(|| AppError::Other("no folder".into()))?;
    let stem = crate::fs_utils::stem_of(mp4);
    let tmp = crate::fs_utils::TempOutput::new(dir, &stem);
    let cmd = crate::engines::sidecar::command("ffmpeg", &screenshot::gif_args(mp4, tmp.path()))?;
    crate::engines::sidecar::run_with_timeout(cmd, "ffmpeg", crate::engines::sidecar::ENGINE_TIMEOUT).await?;
    let gif = tmp.persist(dir, &stem, "gif")?;
    let _ = std::fs::remove_file(mp4);
    Ok(gif)
}

/// Saves the annotate editor's result next to the original and copies it.
#[tauri::command]
pub fn save_annotated(app: AppHandle, original: PathBuf, png_base64: String) -> AppResult<PathBuf> {
    use base64::Engine as _;
    crate::fs_utils::validate_input(&original)?;
    let png = base64::engine::general_purpose::STANDARD.decode(png_base64.as_bytes()).map_err(|_| AppError::InvalidOptions("the edited picture is damaged".into()))?;
    let path = screenshot::save_edited(&original, &png)?;
    if let Ok(img) = image::load_from_memory(&png) {
        let _ = screenshot::copy_image(&img.to_rgba8());
    }
    let _ = app.asset_protocol_scope().allow_file(&path);
    Ok(path)
}

/// The annotate editor draws on a canvas; a picture loaded from a file URL would make the canvas
/// unexportable ("tainted"), so the editor gets the picture as a data URL instead.
#[tauri::command]
pub fn image_data_url(path: PathBuf) -> AppResult<String> {
    use base64::Engine as _;
    crate::fs_utils::validate_input(&path)?;
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => return Err(AppError::Unsupported("the editor opens PNG, JPG, WebP, GIF and BMP pictures".into())),
    };
    if std::fs::metadata(&path)?.len() > 60 * 1024 * 1024 {
        return Err(AppError::Unsupported("this picture is too large to edit".into()));
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(std::fs::read(&path)?)))
}

/// Opens the Windows keyboard settings page (to give PrtScn back from the Snipping Tool).
#[tauri::command]
pub fn open_prtscn_settings(app: AppHandle) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().open_url("ms-settings:easeofaccess-keyboard", None::<&str>).map_err(|e| AppError::Other(e.to_string()))
}

/// Preview buttons. Only ever acts on the file this preview is showing.
#[tauri::command]
pub fn preview_action(app: AppHandle, action: String) -> AppResult<()> {
    let p = app.state::<Capture>().preview.lock().unwrap().clone();
    match (action.as_str(), p) {
        ("edit", Some(Preview::Image { path, .. })) => {
            super::background::open_main(&app, Some(super::background::Intent { route: "/screenshot".into(), edit: Some(path) }));
            preview_close(app);
            Ok(())
        }
        ("edit", Some(Preview::Video { path })) => {
            super::background::open_main(&app, Some(super::background::Intent { route: "/recorder".into(), edit: Some(path) }));
            preview_close(app);
            Ok(())
        }
        ("open", Some(Preview::Notice { action: Some(a), .. })) if a == "shortcuts" => {
            super::background::open_main(&app, Some(super::background::Intent { route: "/settings".into(), edit: None }));
            preview_close(app);
            Ok(())
        }
        ("copy", Some(Preview::Color { hex })) => screenshot::copy_text(&hex),
        ("delete", Some(Preview::Video { path })) => {
            std::fs::remove_file(&path)?;
            preview_close(app);
            Ok(())
        }
        ("copy", Some(Preview::Image { path, .. })) => screenshot::copy_image(&image::open(&path).map_err(|e| AppError::Other(e.to_string()))?.to_rgba8()),
        ("copy", Some(Preview::Text { text })) => screenshot::copy_text(&text),
        ("delete", Some(Preview::Image { path, .. })) => {
            std::fs::remove_file(&path)?;
            preview_close(app);
            Ok(())
        }
        ("close", _) => {
            preview_close(app);
            Ok(())
        }
        _ => Err(AppError::InvalidOptions(format!("unknown preview action {action}"))),
    }
}

fn preview_close(app: AppHandle) {
    // Closed, not hidden: in the background every idle webview costs memory.
    if let Some(w) = app.get_webview_window(PREVIEW) {
        let _ = w.close();
    }
}

#[tauri::command]
pub fn capture_settings(app: AppHandle) -> (CaptureSettings, PathBuf) {
    (load_settings(&app), screenshot_dir(&app))
}

/// Saves settings; if the shortcuts changed, re-registers them and returns which ones work.
#[tauri::command]
pub fn set_capture_settings(app: AppHandle, mut settings: CaptureSettings) -> AppResult<Vec<(String, bool)>> {
    if let Some(d) = &settings.screenshot_dir {
        crate::fs_utils::ensure_output_dir(d)?;
    }
    if ![0, 3, 5, 10].contains(&settings.delay) {
        return Err(AppError::InvalidOptions("delay must be 0, 3, 5 or 10 seconds".into()));
    }
    super::background::validate_shortcuts(&settings.shortcuts)?;
    let stored = load_settings(&app);
    // Internal flags are not the UI's to change.
    settings.autostart_initialized = stored.autostart_initialized;
    settings.tray_notice_shown = stored.tray_notice_shown;
    let old = stored.shortcuts;
    save_settings(&app, &settings)?;
    if old != settings.shortcuts {
        super::background::reregister(&app, &old);
    }
    Ok(super::background::shortcut_status(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notice_and_flags_serialize_for_the_ui() {
        let n = Preview::Notice { message: "hi".into(), action: Some("shortcuts".into()) };
        assert_eq!(serde_json::to_value(&n).unwrap(), serde_json::json!({ "kind": "notice", "message": "hi", "action": "shortcuts" }));
        // Old settings files (without the new flag) still load.
        let s: CaptureSettings = serde_json::from_str(r#"{"delay":3}"#).unwrap();
        assert_eq!(s.delay, 3);
        assert!(!s.tray_notice_shown);
        assert_eq!(serde_json::to_value(Mode::Pick).unwrap(), "pick");
    }
}
