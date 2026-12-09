//! Screenshots: capture every monitor (xcap), let the overlay pick a region or window,
//! then crop, save as PNG and copy to the clipboard, or OCR the region to text.

use super::ocr::{self, OcrLang};
use super::sidecar::{self, ENGINE_TIMEOUT};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{write_output, WorkDir};
use image::{imageops, DynamicImage, RgbaImage};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Save + copy the picture.
    Image,
    /// Read the text in the region (OCR) and copy it.
    Text,
    /// Copy the colour of the clicked pixel.
    Color,
    /// Record the selected area (quick recording).
    Record,
    /// Record the selected area, saved as an animated GIF.
    Gif,
    /// Only choose an area and hand it back to the Recorder page.
    Pick,
    /// Scroll the chosen area and stitch one long picture (web pages, chats, documents).
    Scroll,
}

/// A rectangle in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowRect {
    pub title: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// One monitor's frozen picture, as shown in its overlay.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorShot {
    pub index: usize,
    /// Position and size on the virtual desktop, physical pixels.
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub image: PathBuf,
    /// Visible windows on this monitor, top first, relative to the monitor.
    pub windows: Vec<WindowRect>,
}

/// A capture in progress: the frozen pictures live in `work` until the overlay finishes.
pub struct CaptureSession {
    pub mode: Mode,
    pub monitors: Vec<MonitorShot>,
    /// Hide-and-restore the main window around the capture.
    pub restore_main: bool,
    _work: WorkDir,
}

fn xerr(e: impl std::fmt::Display) -> AppError {
    AppError::Other(format!("screen capture failed: {e}"))
}

/// Windows relative to a monitor, top first, that overlap it.
pub fn windows_on(all: &[WindowRect], mx: i32, my: i32, mw: u32, mh: u32) -> Vec<WindowRect> {
    all.iter()
        .filter(|w| w.x < mx + mw as i32 && w.x + w.width as i32 > mx && w.y < my + mh as i32 && w.y + w.height as i32 > my)
        .map(|w| WindowRect { x: w.x - mx, y: w.y - my, ..w.clone() })
        .collect()
}

/// Captures every monitor to PNG files (blocking; call off the UI thread).
pub fn capture_all(mode: Mode, restore_main: bool) -> AppResult<CaptureSession> {
    let work = WorkDir::new()?;
    let mut windows: Vec<(i32, WindowRect)> = xcap::Window::all()
        .map_err(xerr)?
        .into_iter()
        .filter_map(|w| {
            let title = w.title().ok()?;
            if title.trim().is_empty() || w.is_minimized().ok()? {
                return None;
            }
            let (width, height) = (w.width().ok()?, w.height().ok()?);
            if width <= 1 || height <= 1 {
                return None;
            }
            Some((w.z().unwrap_or(0), WindowRect { title, x: w.x().ok()?, y: w.y().ok()?, width, height }))
        })
        .collect();
    windows.sort_by_key(|(z, _)| std::cmp::Reverse(*z)); // top first
    let windows: Vec<WindowRect> = windows.into_iter().map(|(_, w)| w).collect();

    let mut monitors = Vec::new();
    for (index, m) in xcap::Monitor::all().map_err(xerr)?.into_iter().enumerate() {
        let (x, y) = (m.x().map_err(xerr)?, m.y().map_err(xerr)?);
        let img = m.capture_image().map_err(xerr)?;
        let (width, height) = img.dimensions();
        let image = work.path().join(format!("monitor{index}.png"));
        img.save(&image).map_err(xerr)?;
        monitors.push(MonitorShot { index, x, y, width, height, image, windows: windows_on(&windows, x, y, width, height) });
    }
    if monitors.is_empty() {
        return Err(AppError::Other("no screen found to capture".into()));
    }
    Ok(CaptureSession { mode, monitors, restore_main, _work: work })
}

/// Clamps `r` to the image; None if nothing is left.
pub fn clamp(r: Rect, w: u32, h: u32) -> Option<(u32, u32, u32, u32)> {
    let x = r.x.max(0) as u32;
    let y = r.y.max(0) as u32;
    let right = ((r.x as i64 + r.width as i64).max(0) as u32).min(w);
    let bottom = ((r.y as i64 + r.height as i64).max(0) as u32).min(h);
    (right > x && bottom > y).then(|| (x, y, right - x, bottom - y))
}

pub fn crop(shot: &MonitorShot, r: Rect) -> AppResult<RgbaImage> {
    let img = image::open(&shot.image).map_err(xerr)?.to_rgba8();
    let (x, y, w, h) = clamp(r, img.width(), img.height()).ok_or_else(|| AppError::InvalidOptions("the selected area is empty".into()))?;
    Ok(imageops::crop_imm(&img, x, y, w, h).to_image())
}

pub fn save_png(img: &RgbaImage, dir: &Path) -> AppResult<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let mut bytes = Vec::new();
    DynamicImage::ImageRgba8(img.clone()).write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png).map_err(xerr)?;
    let name = format!("Screenshot {}", chrono::Local::now().format("%Y-%m-%d %H-%M-%S"));
    write_output(dir, &name, "png", &bytes, || false)
}

pub fn copy_image(img: &RgbaImage) -> AppResult<()> {
    let mut cb = arboard::Clipboard::new().map_err(|e| AppError::Other(format!("clipboard unavailable: {e}")))?;
    cb.set_image(arboard::ImageData { width: img.width() as usize, height: img.height() as usize, bytes: std::borrow::Cow::Borrowed(img.as_raw()) })
        .map_err(|e| AppError::Other(format!("could not copy the image: {e}")))
}

pub fn copy_text(text: &str) -> AppResult<()> {
    let mut cb = arboard::Clipboard::new().map_err(|e| AppError::Other(format!("clipboard unavailable: {e}")))?;
    cb.set_text(text.to_string()).map_err(|e| AppError::Other(format!("could not copy the text: {e}")))
}

/// Screen text is small (about 96 dpi): enlarge 2-3x before OCR so Tesseract sees print-sized letters.
pub fn upscale_factor(height: u32) -> u32 {
    match height {
        0..=400 => 3,
        401..=1200 => 2,
        _ => 1,
    }
}

/// `tesseract --tessdata-dir <d> <image> stdout -l eng+amh --dpi 300`: text on stdout.
pub fn text_args(image: &Path, langs: &[OcrLang], tessdata: &Path) -> Vec<String> {
    vec![
        "--tessdata-dir".into(),
        tessdata.to_string_lossy().into_owned(),
        image.to_string_lossy().into_owned(),
        "stdout".into(),
        "-l".into(),
        ocr::lang_arg(langs),
        "--dpi".into(),
        "300".into(),
    ]
}

/// OCRs a region and returns the text, trimmed.
pub async fn read_text(img: &RgbaImage, langs: &[OcrLang]) -> AppResult<String> {
    let tessdata = ocr::tessdata_dir(langs)?;
    let work = WorkDir::new()?;
    let f = upscale_factor(img.height());
    let big = if f > 1 { imageops::resize(img, img.width() * f, img.height() * f, imageops::FilterType::CatmullRom) } else { img.clone() };
    let path = work.path().join("region.png");
    big.save(&path).map_err(xerr)?;
    let cmd = sidecar::command("tesseract", &text_args(&path, langs, &tessdata))?;
    let out = sidecar::run_with_timeout(cmd, "Tesseract", ENGINE_TIMEOUT).await?;
    Ok(String::from_utf8_lossy(&out).trim().to_string())
}

/// "#RRGGBB" of one pixel of a frozen monitor picture.
pub fn pixel_hex(shot: &MonitorShot, x: u32, y: u32) -> AppResult<String> {
    let img = image::open(&shot.image).map_err(xerr)?.to_rgba8();
    let p = img.get_pixel_checked(x, y).ok_or_else(|| AppError::InvalidOptions("outside the screen".into()))?;
    Ok(format!("#{:02X}{:02X}{:02X}", p[0], p[1], p[2]))
}

/// Recording → GIF: 12 fps, at most 960 px wide, one palette for the whole clip, loops forever.
pub fn gif_args(input: &Path, output: &Path) -> Vec<String> {
    let s = |x: &str| x.to_string();
    vec![
        s("-hide_banner"),
        s("-nostdin"),
        s("-v"),
        s("error"),
        s("-y"),
        s("-i"),
        input.to_string_lossy().into_owned(),
        s("-vf"),
        s("fps=12,scale='min(960,iw)':-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4"),
        s("-loop"),
        s("0"),
        s("-f"),
        s("gif"),
        output.to_string_lossy().into_owned(),
    ]
}

/// Saves an edited screenshot next to the original as "<name> (edited).png" (never overwrites).
pub fn save_edited(original: &Path, png: &[u8]) -> AppResult<PathBuf> {
    image::load_from_memory_with_format(png, image::ImageFormat::Png).map_err(|_| AppError::InvalidOptions("the edited picture is damaged".into()))?;
    let dir = original.parent().ok_or_else(|| AppError::Other("no folder for the edited picture".into()))?;
    let stem = crate::fs_utils::stem_of(original);
    write_output(dir, &format!("{stem} (edited)"), "png", png, || false)
}

/// Default folder: Pictures/Abay Screenshots.
pub fn default_dir() -> PathBuf {
    dirs::picture_dir().or_else(dirs::home_dir).unwrap_or_else(|| PathBuf::from(".")).join("Abay Screenshots")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn w(title: &str, x: i32, y: i32, width: u32, height: u32) -> WindowRect {
        WindowRect { title: title.into(), x, y, width, height }
    }

    #[test]
    fn windows_are_made_relative_to_their_monitor() {
        // Second monitor to the right at x=1920.
        let all = [w("Left app", 10, 10, 500, 500), w("Right app", 2000, 100, 800, 600), w("Spanning", 1800, 0, 400, 300)];
        let right = windows_on(&all, 1920, 0, 1920, 1080);
        assert_eq!(right.iter().map(|w| w.title.as_str()).collect::<Vec<_>>(), ["Right app", "Spanning"]);
        assert_eq!((right[0].x, right[0].y), (80, 100));
        assert_eq!(right[1].x, -120, "kept unclipped; the overlay clips to the screen");
    }

    #[test]
    fn clamp_regions() {
        assert_eq!(clamp(Rect { x: 10, y: 20, width: 100, height: 50 }, 1920, 1080), Some((10, 20, 100, 50)));
        assert_eq!(clamp(Rect { x: -50, y: 1000, width: 200, height: 500 }, 1920, 1080), Some((0, 1000, 150, 80)));
        assert_eq!(clamp(Rect { x: 2000, y: 0, width: 10, height: 10 }, 1920, 1080), None);
        assert_eq!(clamp(Rect { x: 5, y: 5, width: 0, height: 10 }, 1920, 1080), None);
    }

    #[test]
    fn crop_save_and_ocr_args() {
        let d = tempfile::tempdir().unwrap();
        let img = RgbaImage::from_fn(40, 30, |x, _| image::Rgba([x as u8, 0, 0, 255]));
        let path = d.path().join("m.png");
        img.save(&path).unwrap();
        let shot = MonitorShot { index: 0, x: 0, y: 0, width: 40, height: 30, image: path, windows: vec![] };
        let part = crop(&shot, Rect { x: 10, y: 5, width: 20, height: 10 }).unwrap();
        assert_eq!(part.dimensions(), (20, 10));
        assert_eq!(part.get_pixel(0, 0)[0], 10, "crop starts at x=10");
        let saved = save_png(&part, &d.path().join("shots")).unwrap();
        assert!(saved.file_name().unwrap().to_string_lossy().starts_with("Screenshot "));
        assert_eq!(image::image_dimensions(&saved).unwrap(), (20, 10));
        assert!(crop(&shot, Rect { x: 100, y: 100, width: 5, height: 5 }).is_err());

        assert_eq!((upscale_factor(300), upscale_factor(800), upscale_factor(2000)), (3, 2, 1));
        assert_eq!(pixel_hex(&shot, 15, 3).unwrap(), "#0F0000");
        assert!(pixel_hex(&shot, 99, 0).is_err());

        // Edited copy goes next to the original with " (edited)", never over it.
        let mut png = Vec::new();
        DynamicImage::ImageRgba8(part.clone()).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let edited = save_edited(&saved, &png).unwrap();
        assert!(edited.file_name().unwrap().to_string_lossy().ends_with("(edited).png"));
        assert!(saved.exists());
        assert!(save_edited(&saved, b"not a png").is_err());
        assert!(gif_args(Path::new("r.mp4"), Path::new("r.gif")).iter().any(|a| a.contains("palettegen")));
        let a = text_args(Path::new("r.png"), &[OcrLang::Eng, OcrLang::Amh], Path::new("td"));
        assert_eq!(a[2..6], ["r.png", "stdout", "-l", "eng+amh"]);
    }

    /// Linux X11: every monitor is captured (CI: Xvfb 1280x720). `cargo test -- --ignored linux_x11`.
    #[cfg(target_os = "linux")]
    #[test]
    #[ignore]
    fn linux_x11_screenshot_of_every_monitor() {
        let s = capture_all(Mode::Image, false).expect("capture works");
        assert_eq!((s.monitors[0].width, s.monitors[0].height), (1280, 720));
        assert!(s.monitors[0].image.is_file());
    }
}
