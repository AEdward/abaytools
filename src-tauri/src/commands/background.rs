//! Background mode: tray icon, global shortcuts, start with Windows, close-to-tray.

use super::capture;
use crate::engines::screenshot::Mode;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};


/// Launched by "start with Windows": stay in the tray.
pub const MINIMIZED_ARG: &str = "--minimized";

/// Where the main window should go when it opens: a page, optionally with a file to edit.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Intent {
    pub route: String,
    pub edit: Option<std::path::PathBuf>,
}

/// The intent waiting for the main window (it may still be loading after being re-created).
#[derive(Default)]
pub struct PendingIntent(std::sync::Mutex<Option<Intent>>);

pub fn show_main(app: &AppHandle) {
    open_main(app, None);
}

/// Shows the main window, re-creating it if it was destroyed in background mode. An intent is
/// stored and announced; the page takes it when it is ready (`take_intent`), so nothing is lost
/// while a new window is still loading.
pub fn open_main(app: &AppHandle, intent: Option<Intent>) {
    if let Some(i) = intent {
        *app.state::<PendingIntent>().0.lock().unwrap() = Some(i);
    }
    let w = match app.get_webview_window("main") {
        Some(w) => w,
        None => match app.config().app.windows.iter().find(|c| c.label == "main").map(|c| tauri::WebviewWindowBuilder::from_config(app, c).and_then(|b| b.build())) {
            Some(Ok(w)) => w,
            Some(Err(e)) => return eprintln!("could not open the main window: {e}"),
            None => return,
        },
    };
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    let _ = app.emit_to("main", "app://intent", ());
}

/// Called by the main window when it loads and on every `app://intent` event.
#[tauri::command]
pub fn take_intent(app: AppHandle) -> Option<Intent> {
    app.state::<PendingIntent>().0.lock().unwrap().take()
}

/// Closing the main window destroys it (frees about 100+ MB) unless work needs it: a running
/// job or a recording started from the Recorder page. Then it is only hidden.
pub fn main_busy(app: &AppHandle) -> bool {
    let jobs = app.state::<crate::jobs::JobQueue>().list().iter().any(|j| !j.status.is_finished());
    jobs || super::recorder::recording_in_main(app)
}

/// First close: a corner notice explains the app is still in the tray.
pub fn first_close_notice(app: &AppHandle) {
    let mut s = capture::load_settings(app);
    if !s.tray_notice_shown {
        s.tray_notice_shown = true;
        let _ = capture::save_settings(app, &s);
        let name = &app.package_info().name;
        capture::notice(app, &format!("{name} is still running in the tray near the clock, so your shortcuts keep working. Right-click the tray icon to quit."), None);
    }
}

fn capture(app: &AppHandle, mode: Mode) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = capture::start(app.clone(), mode, false).await {
            eprintln!("capture failed: {e}");
        }
    });
}

fn bindings(s: &capture::Shortcuts) -> [(String, Mode); 4] {
    [(s.image.clone(), Mode::Image), (s.text.clone(), Mode::Text), (s.record.clone(), Mode::Record), (s.color.clone(), Mode::Color)]
}

/// Every shortcut must parse and be unique.
pub fn validate_shortcuts(s: &capture::Shortcuts) -> crate::error::AppResult<()> {
    use std::str::FromStr;
    let all = bindings(s);
    for (keys, _) in &all {
        tauri_plugin_global_shortcut::Shortcut::from_str(keys)
            .map_err(|_| crate::error::AppError::InvalidOptions(format!("\"{keys}\" is not a valid shortcut")))?;
    }
    for (i, (a, _)) in all.iter().enumerate() {
        if all[i + 1..].iter().any(|(b, _)| b.eq_ignore_ascii_case(a)) {
            return Err(crate::error::AppError::InvalidOptions(format!("\"{a}\" is used twice")));
        }
    }
    Ok(())
}

/// Registers the global shortcuts from the settings. Ones another app already owns are reported
/// to the UI (`capture://shortcut-failed`) instead of failing startup.
pub fn register_shortcuts(app: &AppHandle) -> Vec<String> {
    let mut failed = Vec::new();
    for (keys, mode) in bindings(&capture::load_settings(app).shortcuts) {
        let res = app.global_shortcut().on_shortcut(keys.as_str(), move |app, _, event| {
            if event.state == ShortcutState::Pressed {
                capture(app, mode);
            }
        });
        if res.is_err() {
            failed.push(keys);
        }
    }
    if !failed.is_empty() {
        let _ = app.emit("capture://shortcut-failed", failed.clone());
    }
    failed
}

/// After the user changed shortcuts: drop the old ones, register the new ones.
/// At startup: tell the user (even with no window open) which shortcuts another app owns.
pub fn register_shortcuts_at_startup(app: &AppHandle) {
    let failed = register_shortcuts(app);
    if !failed.is_empty() {
        let keys = failed.iter().map(|k| k.replace("CommandOrControl", "Ctrl").replace("PrintScreen", "PrtScn")).collect::<Vec<_>>().join(", ");
        capture::notice(app, &format!("Another app is already using {keys}. Choose a different shortcut so it works."), Some("shortcuts"));
    }
}

pub fn reregister(app: &AppHandle, old: &capture::Shortcuts) {
    for (keys, _) in bindings(old) {
        let _ = app.global_shortcut().unregister(keys.as_str());
    }
    register_shortcuts(app);
}

/// Each shortcut and whether it is active (false = another app owns it).
pub fn shortcut_status(app: &AppHandle) -> Vec<(String, bool)> {
    bindings(&capture::load_settings(app).shortcuts).into_iter().map(|(k, _)| { let ok = app.global_shortcut().is_registered(k.as_str()); (k, ok) }).collect()
}

/// Windows 11 can give PrtScn to the Snipping Tool ("Use the Print screen key to open screen
/// capture"). When that is on, our PrtScn shortcut never fires, so the UI shows a guide.
#[tauri::command]
pub fn snipping_tool_owns_prtscn() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (key, val) = (wide(r"Control Panel\Keyboard"), wide("PrintScreenKeyForSnippingEnabled"));
        let mut data: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: valid null-terminated strings and an out-buffer of the declared size.
        let rc = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), val.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), &mut data as *mut u32 as *mut _, &mut size) };
        // Missing value: Windows 11 22H2+ treats it as on.
        if rc == 0 { data != 0 } else { true }
    }
    #[cfg(not(windows))]
    false
}

/// "Start with Windows": switched on once at first launch (the user can turn it off in the tray
/// menu or the Screenshot page; that choice is kept).
pub fn init_autostart(app: &AppHandle) {
    let mut s = capture::load_settings(app);
    if !s.autostart_initialized {
        let _ = app.autolaunch().enable();
        s.autostart_initialized = true;
        let _ = capture::save_settings(app, &s);
    }
}

pub fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let shot = MenuItem::with_id(app, "shot", "Take screenshot", true, None::<&str>)?;
    let text = MenuItem::with_id(app, "text", "Screenshot → text", true, None::<&str>)?;
    let record = MenuItem::with_id(app, "record", "Record an area", true, None::<&str>)?;
    let gif = MenuItem::with_id(app, "gif", "Record a GIF", true, None::<&str>)?;
    let color = MenuItem::with_id(app, "color", "Pick a colour", true, None::<&str>)?;
    let recorder = MenuItem::with_id(app, "recorder", "Screen Recorder", true, None::<&str>)?;
    let name = app.package_info().name.clone();
    let open = MenuItem::with_id(app, "open", format!("Open {name}"), true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let auto = CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, app.autolaunch().is_enabled().unwrap_or(false), None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let sep = || PredefinedMenuItem::separator(app);
    let (s1, s2, s3) = (sep()?, sep()?, sep()?);
    let mut items: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = vec![&shot, &text, &color, &s1, &record, &gif];
    if crate::flavor::has_recorder_page() {
        items.push(&recorder);
    }
    items.extend([&s2 as &dyn tauri::menu::IsMenuItem<tauri::Wry>, &open, &settings, &auto, &s3, &quit]);
    let menu = Menu::with_items(app, &items)?;
    let auto_item = auto.clone();
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("bundle icon"))
        .tooltip(format!("{name}: running in the background"))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "shot" => capture(app, Mode::Image),
            "text" => capture(app, Mode::Text),
            "record" => capture(app, Mode::Record),
            "gif" => capture(app, Mode::Gif),
            "color" => capture(app, Mode::Color),
            "recorder" => open_main(app, Some(Intent { route: "/recorder".into(), edit: None })),
            "open" => show_main(app),
            "settings" => open_main(app, Some(Intent { route: "/settings".into(), edit: None })),
            "autostart" => {
                let al = app.autolaunch();
                let on = al.is_enabled().unwrap_or(false);
                let _ = if on { al.disable() } else { al.enable() };
                let _ = auto_item.set_checked(al.is_enabled().unwrap_or(!on));
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn autostart_enabled(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> crate::error::AppResult<bool> {
    let al = app.autolaunch();
    let r = if enabled { al.enable() } else { al.disable() };
    r.map_err(|e| crate::error::AppError::Other(format!("could not change start with Windows: {e}")))?;
    Ok(al.is_enabled().unwrap_or(enabled))
}

/// Shortcuts and whether each one is active (taken by another app = false).
#[tauri::command]
pub fn capture_shortcuts(app: AppHandle) -> Vec<(String, bool)> {
    shortcut_status(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shortcut_validation() {
        assert!(validate_shortcuts(&capture::Shortcuts::default()).is_ok());
        let prt = capture::Shortcuts { image: "PrintScreen".into(), ..Default::default() };
        assert!(validate_shortcuts(&prt).is_ok(), "PrtScn is allowed");
        let dup = capture::Shortcuts { text: "CommandOrControl+Shift+X".into(), ..Default::default() };
        assert!(validate_shortcuts(&dup).unwrap_err().to_string().contains("twice"));
        let bad = capture::Shortcuts { color: "Ctrl+Banana".into(), ..Default::default() };
        assert!(validate_shortcuts(&bad).is_err());
    }
}
