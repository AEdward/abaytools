//! Batch extras for the Image Converter: watermark (text or logo) and renaming.

use crate::error::{AppError, AppResult};
use ab_glyph::{point, Font, FontVec, PxScale, ScaleFont};
use image::{imageops, DynamicImage, Rgba, RgbaImage};
use serde::Deserialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Position {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
    Center,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Watermark {
    /// `size`: text height in % of the image width.
    Text { text: String, #[serde(default = "text_size")] size: f32, #[serde(default = "opacity")] opacity: f32, #[serde(default = "corner")] position: Position, #[serde(default = "white")] color: String },
    /// `size`: logo width in % of the image width.
    Image { path: PathBuf, #[serde(default = "logo_size")] size: f32, #[serde(default = "opacity")] opacity: f32, #[serde(default = "corner")] position: Position },
}

fn text_size() -> f32 { 4.0 }
fn logo_size() -> f32 { 20.0 }
fn opacity() -> f32 { 0.6 }
fn corner() -> Position { Position::BottomRight }
fn white() -> String { "#ffffff".into() }

impl Watermark {
    pub fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        let (size, op) = match self {
            Self::Text { text, size, opacity, color, .. } => {
                if text.trim().is_empty() || text.chars().count() > 200 {
                    return bad("watermark text must be 1-200 characters");
                }
                super::parse_hex_color(color)?;
                (*size, *opacity)
            }
            Self::Image { size, opacity, .. } => (*size, *opacity),
        };
        if !(0.5..=100.0).contains(&size) {
            return bad("watermark size must be 0.5-100%");
        }
        if !(0.05..=1.0).contains(&op) {
            return bad("watermark opacity must be 5-100%");
        }
        Ok(())
    }
}

/// Top-left corner for a `w`×`h` mark on a `iw`×`ih` image, with a margin of 3% of the short side. Pure.
pub fn place(pos: Position, (iw, ih): (u32, u32), (w, h): (u32, u32)) -> (i64, i64) {
    let m = (iw.min(ih) as f32 * 0.03).round() as i64;
    let (iw, ih, w, h) = (iw as i64, ih as i64, w as i64, h as i64);
    match pos {
        Position::TopLeft => (m, m),
        Position::TopRight => (iw - w - m, m),
        Position::BottomLeft => (m, ih - h - m),
        Position::BottomRight => (iw - w - m, ih - h - m),
        Position::Center => ((iw - w) / 2, (ih - h) / 2),
    }
}

/// Candidate font files, most preferred first: Arial, then Ebrima (Amharic) and Segoe UI on Windows;
/// Arial on macOS; DejaVu Sans, Noto Sans Ethiopic and Abyssinica SIL (Amharic) on Linux.
fn font_candidates() -> Vec<PathBuf> {
    if cfg!(windows) {
        let Some(dir) = std::env::var_os("WINDIR").map(|w| PathBuf::from(w).join("Fonts")) else { return Vec::new() };
        return ["arial.ttf", "ebrima.ttf", "segoeui.ttf"].iter().map(|n| dir.join(n)).collect();
    }
    [
        "/Library/Fonts/Arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansEthiopic-Regular.ttf",
        "/usr/share/fonts/google-noto/NotoSansEthiopic-Regular.ttf",
        "/usr/share/fonts/truetype/abyssinica/AbyssinicaSIL-Regular.ttf",
        "/usr/share/fonts/sil-abyssinica-fonts/AbyssinicaSIL-Regular.ttf",
        "/usr/share/fonts/sil-abyssinica/AbyssinicaSIL-Regular.ttf",
    ]
    .iter()
    .map(PathBuf::from)
    .collect()
}

/// A system font that has every character of `text` (see [`font_candidates`]).
fn font_for(text: &str) -> AppResult<FontVec> {
    let mut tried = false;
    for path in font_candidates().into_iter().filter(|p| p.is_file()) {
        let Ok(font) = FontVec::try_from_vec(std::fs::read(&path)?) else { continue };
        tried = true;
        if text.chars().filter(|c| !c.is_whitespace()).all(|c| font.glyph_id(c).0 != 0) {
            return Ok(font);
        }
    }
    Err(AppError::Unsupported(if tried { "no installed font can draw this watermark text" } else { "no font found for the watermark" }.into()))
}

/// Alpha-blends `src` (straight alpha × `opacity`) onto `dst` at `(x, y)`, clipping at the edges.
fn blend(dst: &mut RgbaImage, src: &RgbaImage, x: i64, y: i64, opacity: f32) {
    for (sx, sy, p) in src.enumerate_pixels() {
        let (dx, dy) = (x + sx as i64, y + sy as i64);
        if dx < 0 || dy < 0 || dx >= dst.width() as i64 || dy >= dst.height() as i64 {
            continue;
        }
        let a = p[3] as f32 / 255.0 * opacity;
        if a <= 0.0 {
            continue;
        }
        let d = dst.get_pixel_mut(dx as u32, dy as u32);
        for c in 0..3 {
            d[c] = (p[c] as f32 * a + d[c] as f32 * (1.0 - a)).round() as u8;
        }
        d[3] = (d[3] as f32 + (255.0 - d[3] as f32) * a).round() as u8;
    }
}

/// The text as an RGBA image in `color`, with a soft dark shadow for light backgrounds.
fn render_text(text: &str, px: f32, color: [u8; 3]) -> AppResult<RgbaImage> {
    let font = font_for(text)?;
    let sf = font.as_scaled(PxScale::from(px));
    let mut width = 0.0f32;
    let mut prev = None;
    for c in text.chars() {
        let id = sf.glyph_id(c);
        if let Some(p) = prev {
            width += sf.kern(p, id);
        }
        width += sf.h_advance(id);
        prev = Some(id);
    }
    let shadow = (px / 16.0).max(1.0).round();
    let (w, h) = ((width + shadow).ceil().max(1.0) as u32, (sf.height() + shadow).ceil().max(1.0) as u32);
    let mut img = RgbaImage::new(w, h);
    for (offset, rgb, strength) in [(shadow, [0u8, 0, 0], 0.5f32), (0.0, color, 1.0)] {
        let mut x = 0.0f32;
        let mut prev = None;
        for c in text.chars() {
            let id = sf.glyph_id(c);
            if let Some(p) = prev {
                x += sf.kern(p, id);
            }
            let glyph = id.with_scale_and_position(sf.scale(), point(x + offset, sf.ascent() + offset));
            if let Some(o) = font.outline_glyph(glyph) {
                let b = o.px_bounds();
                o.draw(|gx, gy, cov| {
                    let (px_, py_) = (b.min.x as i64 + gx as i64, b.min.y as i64 + gy as i64);
                    if px_ >= 0 && py_ >= 0 && (px_ as u32) < w && (py_ as u32) < h {
                        let p = img.get_pixel_mut(px_ as u32, py_ as u32);
                        let a = (cov * strength * 255.0).round() as u8;
                        if a > p[3] {
                            *p = Rgba([rgb[0], rgb[1], rgb[2], a]);
                        }
                    }
                });
            }
            x += sf.h_advance(id);
            prev = Some(id);
        }
    }
    Ok(img)
}

/// Draws the watermark. The result is RGBA (8-bit).
pub fn apply(img: DynamicImage, mark: &Watermark) -> AppResult<DynamicImage> {
    let mut base = img.to_rgba8();
    let (iw, ih) = base.dimensions();
    let (overlay, pos, op) = match mark {
        Watermark::Text { text, size, opacity, position, color } => {
            let px = (iw as f32 * size / 100.0).max(6.0);
            (render_text(text, px, super::parse_hex_color(color)?)?, *position, *opacity)
        }
        Watermark::Image { path, size, opacity, position } => {
            let logo = image::open(path).map_err(|e| AppError::Unsupported(format!("watermark image: {e}")))?;
            let w = ((iw as f32 * size / 100.0).round() as u32).max(1);
            let h = ((logo.height() as f32 * w as f32 / logo.width().max(1) as f32).round() as u32).max(1);
            (logo.resize_exact(w, h, imageops::FilterType::Lanczos3).to_rgba8(), *position, *opacity)
        }
    };
    let (x, y) = place(pos, (iw, ih), overlay.dimensions());
    blend(&mut base, &overlay, x, y, op);
    Ok(DynamicImage::ImageRgba8(base))
}

/// Output name from a pattern: `{name}` = original name, `{n}` = number in the batch (zero-padded
/// to the batch size). Characters Windows forbids in file names are replaced. Pure.
pub fn rename(pattern: &str, original: &str, index: usize, total: usize) -> String {
    let width = total.max(1).to_string().len();
    let out = pattern.replace("{name}", original).replace("{n}", &format!("{:0width$}", index + 1));
    let clean: String = out.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches('.').to_string();
    if clean.is_empty() { original.to_string() } else { clean }
}

pub fn validate_pattern(p: &str) -> AppResult<()> {
    if p.trim().is_empty() || p.chars().count() > 120 {
        return Err(AppError::InvalidOptions("the name pattern must be 1-120 characters".into()));
    }
    Ok(())
}

pub fn logo_path(mark: &Watermark) -> Option<&Path> {
    match mark {
        Watermark::Image { path, .. } => Some(path),
        Watermark::Text { .. } => None,
    }
}
