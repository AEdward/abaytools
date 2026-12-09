//! Scrolling capture: the user picks an area (e.g. a web page); the app scrolls it with the
//! mouse wheel, takes a picture after each scroll, finds where the new picture continues the
//! last one, and stitches everything into one tall image. Stops at the end of the page (nothing
//! new twice), at a height limit, or after a number of steps.

use crate::error::{AppError, AppResult};
use image::{imageops, RgbaImage};

/// The tallest picture we make (beyond this, image viewers and clipboards struggle).
pub const MAX_HEIGHT: u32 = 20_000;
pub const MAX_STEPS: u32 = 60;

/// One number per row (a few sampled pixels), so rows compare quickly. Pure.
fn row_sig(img: &RgbaImage, y: u32) -> u64 {
    let w = img.width();
    let step = (w / 64).max(1);
    let mut h: u64 = 1469598103934665603;
    let mut x = 0;
    while x < w {
        let p = img.get_pixel(x, y).0;
        // Drop the lowest bits: tiny anti-aliasing differences must not break a match.
        for c in &p[..3] {
            h = (h ^ u64::from(c >> 3)).wrapping_mul(1099511628211);
        }
        x += step;
    }
    h
}

/// How many new rows `next` adds below `prev` after a scroll: `next` is `prev` moved up by the
/// returned amount. Looks for a band near the bottom of `prev` inside `next`. Pure.
/// None = no overlap found (the content changed too much to stitch safely).
pub fn new_rows(prev: &RgbaImage, next: &RgbaImage) -> Option<u32> {
    let h = prev.height().min(next.height());
    if prev.width() != next.width() || h < 40 {
        return None;
    }
    let a: Vec<u64> = (0..h).map(|y| row_sig(prev, y)).collect();
    let b: Vec<u64> = (0..h).map(|y| row_sig(next, y)).collect();
    if a == b {
        return Some(0); // nothing moved: the end of the page
    }
    // The band: rows from just above the bottom of `prev`, skipping plain rows that match anywhere.
    let band = (h / 6).clamp(12, 80);
    let start = h.saturating_sub(band + h / 10);
    let probe = &a[start as usize..(start + band) as usize];
    if probe.windows(2).all(|w| w[0] == w[1]) {
        return None; // a blank band (e.g. white space) cannot be placed reliably
    }
    // Smallest shift first: the band found highest in `next` means the most new content.
    for pos in 0..=(start as usize) {
        if b[pos..pos + band as usize] == *probe {
            return Some(start - pos as u32);
        }
    }
    None
}

/// Glues `next` under `whole`: only its last `rows` rows are new. Pure.
pub fn append(whole: &RgbaImage, next: &RgbaImage, rows: u32) -> RgbaImage {
    let rows = rows.min(next.height());
    let mut out = RgbaImage::new(whole.width(), whole.height() + rows);
    imageops::replace(&mut out, whole, 0, 0);
    let tail = imageops::crop_imm(next, 0, next.height() - rows, next.width(), rows).to_image();
    imageops::replace(&mut out, &tail, 0, whole.height() as i64);
    out
}

/// Runs the capture on monitor `monitor` (index), area in that monitor's pixels. Blocking.
pub fn capture(monitor: usize, x: u32, y: u32, w: u32, h: u32, progress: &dyn Fn(u32)) -> AppResult<RgbaImage> {
    let xerr = |e: xcap::XCapError| AppError::Other(format!("screen capture failed: {e}"));
    let mon = xcap::Monitor::all().map_err(xerr)?.into_iter().nth(monitor).ok_or_else(|| AppError::Other("that screen is gone".into()))?;
    let (mx, my) = (mon.x().map_err(xerr)?, mon.y().map_err(xerr)?);
    let (cx, cy) = (mx + (x + w / 2) as i32, my + (y + h / 2) as i32);
    let shot = || -> AppResult<RgbaImage> {
        let full = mon.capture_image().map_err(xerr)?;
        Ok(imageops::crop_imm(&full, x, y, w.min(full.width() - x), h.min(full.height() - y)).to_image())
    };
    let wheel = || wheel_down(cx, cy);
    wheel_available()?;

    let mut whole = shot()?;
    let mut last = whole.clone();
    let mut still = 0;
    for step in 0..MAX_STEPS {
        wheel();
        std::thread::sleep(std::time::Duration::from_millis(450)); // let smooth scrolling settle
        let next = shot()?;
        match new_rows(&last, &next) {
            Some(0) => {
                still += 1;
                if still >= 2 {
                    break; // the end of the page
                }
            }
            Some(rows) => {
                still = 0;
                whole = append(&whole, &next, rows);
                progress(step + 1);
                if whole.height() >= MAX_HEIGHT {
                    break;
                }
            }
            None => break, // could not line the pictures up (e.g. a video played): keep what we have
        }
        last = next;
    }
    Ok(whole)
}

/// Points at (x, y) on the desktop and turns the wheel three notches down.
#[cfg(windows)]
fn wheel_down(x: i32, y: i32) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT};
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;
    // SAFETY: plain input calls with a fully initialised INPUT.
    unsafe {
        SetCursorPos(x, y);
        let input = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: (-360i32) as u32, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } },
        };
        SendInput(1, &input, std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(windows)]
fn wheel_available() -> AppResult<()> {
    Ok(())
}

/// Linux (X11): `xdotool mousemove x y click --repeat 3 5` (button 5 = wheel down).
#[cfg(not(windows))]
fn wheel_down(x: i32, y: i32) {
    let _ = std::process::Command::new("xdotool").args(xdotool_args(x, y)).status();
}

#[cfg(not(windows))]
fn wheel_available() -> AppResult<()> {
    let wayland = std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t.eq_ignore_ascii_case("wayland"));
    let ok = !wayland && std::process::Command::new("xdotool").arg("version").output().is_ok_and(|o| o.status.success());
    if ok {
        Ok(())
    } else {
        Err(AppError::Unsupported("scrolling capture on Linux needs an X11 session and the \"xdotool\" program (install it from your system's software store)".into()))
    }
}

/// Arguments for one scroll step with xdotool. Pure.
#[cfg_attr(windows, allow(dead_code))]
pub fn xdotool_args(x: i32, y: i32) -> Vec<String> {
    ["mousemove", &x.to_string(), &y.to_string(), "click", "--repeat", "3", "5"].map(String::from).to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tall "web page" with distinct rows; a window of it at an offset.
    fn page(height: u32) -> RgbaImage {
        RgbaImage::from_fn(200, height, |x, y| image::Rgba([(y * 7 % 251) as u8, (y * 13 % 241) as u8, (x as u8).wrapping_add((y / 3) as u8), 255]))
    }

    fn window(p: &RgbaImage, top: u32, h: u32) -> RgbaImage {
        imageops::crop_imm(p, 0, top, p.width(), h).to_image()
    }

    #[test]
    fn finds_how_far_the_page_moved_and_stitches_it_back() {
        let p = page(900);
        let (a, b) = (window(&p, 0, 300), window(&p, 120, 300));
        assert_eq!(new_rows(&a, &b), Some(120));
        let joined = append(&a, &b, 120);
        assert_eq!(joined.height(), 420);
        assert_eq!(joined, window(&p, 0, 420), "stitched picture equals the real page");
        assert_eq!(new_rows(&b, &b), Some(0), "nothing moved = end of page");
    }

    #[test]
    fn refuses_when_it_cannot_line_up() {
        let p = page(900);
        let blank = RgbaImage::from_pixel(200, 300, image::Rgba([255, 255, 255, 255]));
        assert_eq!(new_rows(&window(&p, 0, 300), &blank), None);
        assert_eq!(new_rows(&blank, &window(&p, 0, 300)), None, "a blank band cannot be placed");
    }

    #[test]
    fn xdotool_scroll_step() {
        assert_eq!(xdotool_args(640, -20), ["mousemove", "640", "-20", "click", "--repeat", "3", "5"]);
    }
}
