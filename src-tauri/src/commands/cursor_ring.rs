//! Cursor highlight ring for recordings (Windows, Linux X11): a small transparent, click-through,
//! always-on-top window that follows the mouse pointer. It is captured with the screen
//! (unlike the recording bar), so the ring shows in the video.

use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "cursor-ring";
/// Window size in logical pixels; the ring is drawn by the page inside it.
const SIZE: f64 = 56.0;

/// Top-left corner that centres a `size`-pixel window on the pointer. Pure.
pub fn ring_origin(cursor: (i32, i32), size: i32) -> (i32, i32) {
    (cursor.0 - size / 2, cursor.1 - size / 2)
}

#[cfg(windows)]
fn cursor_pos() -> Option<(i32, i32)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut p = POINT { x: 0, y: 0 };
    // SAFETY: p is a valid, writable POINT.
    (unsafe { GetCursorPos(&mut p) } != 0).then_some((p.x, p.y))
}

/// Linux X11: QueryPointer on the root window, one connection kept per thread.
#[cfg(target_os = "linux")]
fn cursor_pos() -> Option<(i32, i32)> {
    use x11rb::connection::Connection;
    use x11rb::protocol::xproto::ConnectionExt;
    thread_local! {
        static CONN: Option<(x11rb::rust_connection::RustConnection, u32)> =
            x11rb::connect(None).ok().map(|(c, screen)| { let root = c.setup().roots[screen].root; (c, root) });
    }
    CONN.with(|c| {
        let (conn, root) = c.as_ref()?;
        let r = conn.query_pointer(*root).ok()?.reply().ok()?;
        Some((r.root_x as i32, r.root_y as i32))
    })
}

#[cfg(not(any(windows, target_os = "linux")))]
fn cursor_pos() -> Option<(i32, i32)> {
    None
}

/// Shows the ring and moves it with the pointer (about 60 times a second) until `hide` closes it.
pub fn show(app: &AppHandle) {
    if !(cfg!(windows) || cfg!(target_os = "linux")) || app.get_webview_window(LABEL).is_some() {
        return;
    }
    let Ok(w) = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()))
        .title("Abay cursor")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .inner_size(SIZE, SIZE)
        .visible(false)
        .build()
    else {
        return;
    };
    let _ = w.set_ignore_cursor_events(true);
    let _ = w.show();
    std::thread::spawn(move || {
        let mut last = None;
        loop {
            let size = (SIZE * w.scale_factor().unwrap_or(1.0)) as i32;
            if let Some(c) = cursor_pos()
                && last != Some(c)
            {
                let (x, y) = ring_origin(c, size);
                // Fails once the window is closed: the thread ends with it.
                if w.set_position(PhysicalPosition::new(x, y)).is_err() {
                    return;
                }
                last = Some(c);
            }
            if w.is_visible().is_err() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(16));
        }
    });
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ring_is_centred_on_the_pointer() {
        assert_eq!(ring_origin((100, 200), 56), (72, 172));
        assert_eq!(ring_origin((-1900, 10), 112), (-1956, -46));
    }
}
