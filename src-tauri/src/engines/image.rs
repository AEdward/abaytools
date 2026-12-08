//! Image Converter engine (spec §6.1). Pure Rust (`image` + `webp` crates).
//! `plan_resize` and the option helpers are pure and unit-tested; `convert_job` does the I/O.

use super::pdf_write::{write_pdf, PdfPage};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, write_output};
use image::codecs::avif::AvifEncoder;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::codecs::png::PngEncoder;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageFormat, ImageReader, Rgb, RgbImage};
use serde::{Deserialize, Serialize};
use std::io::Cursor;
use std::path::{Path, PathBuf};

/// Largest width/height we accept in options (guards against absurd allocations).
pub const MAX_DIMENSION: u32 = 20_000;
/// ICO images cannot be larger than 256×256.
const ICO_MAX: u32 = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutFormat {
    Jpg,
    Png,
    Webp,
    Avif,
    Bmp,
    Tiff,
    Ico,
    Pdf,
}

impl OutFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Jpg => "jpg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Avif => "avif",
            Self::Bmp => "bmp",
            Self::Tiff => "tiff",
            Self::Ico => "ico",
            Self::Pdf => "pdf",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    Stretch,
    Contain,
    Cover,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Resize {
    None,
    Percent { percent: f32 },
    Max { width: Option<u32>, height: Option<u32> },
    Exact { width: u32, height: u32, fit: Fit },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfMode {
    PerImage,
    Combined,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageOptions {
    pub format: OutFormat,
    #[serde(default = "default_quality")]
    pub quality: u8,
    #[serde(default = "default_resize")]
    pub resize: Resize,
    #[serde(default = "default_background")]
    pub background: String,
    #[serde(default = "default_pdf_mode")]
    pub pdf_mode: PdfMode,
    #[serde(default = "yes")]
    pub auto_orient: bool,
    /// Keep the photo's EXIF (camera, date, GPS). Off by default for privacy.
    /// Written for JPG, PNG and AVIF; other formats cannot carry it here.
    #[serde(default)]
    pub keep_metadata: bool,
    /// Text or logo drawn on every image.
    #[serde(default)]
    pub watermark: Option<mark::Watermark>,
    /// Output name pattern, e.g. "holiday-{n}" (see `mark::rename`).
    #[serde(default)]
    pub rename: Option<String>,
    /// Crop to this part of the picture (shares of width/height, chosen on the first image and
    /// applied to every image). After auto-rotation, before rotate/resize.
    #[serde(default)]
    pub crop: Option<CropBox>,
    /// Turn clockwise by 0, 90, 180 or 270 degrees.
    #[serde(default)]
    pub rotate: u16,
    #[serde(default)]
    pub flip_h: bool,
    #[serde(default)]
    pub flip_v: bool,
    /// Blur every face found (Pro, needs the downloaded face model).
    #[serde(default)]
    pub blur_faces: bool,
    /// Make the picture 2× or 4× bigger with AI (Pro, needs the upscaling model).
    #[serde(default)]
    pub upscale: Option<u8>,
    /// Cut out the main subject (Pro, needs the downloaded background model). Formats without
    /// transparency (JPG, BMP, PDF) get `background` as the new background colour.
    #[serde(default)]
    pub remove_background: bool,
}

pub mod mark;

/// A crop as shares (0..1) of the picture: left, top, width, height.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CropBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl CropBox {
    pub fn valid(&self) -> bool {
        let ok = |v: f32| v.is_finite() && (0.0..=1.0).contains(&v);
        ok(self.x) && ok(self.y) && ok(self.w) && ok(self.h) && self.w >= 0.01 && self.h >= 0.01 && self.x + self.w <= 1.001 && self.y + self.h <= 1.001
    }

    /// Pixel rectangle for a picture of this size (at least 1×1, inside the picture). Pure.
    pub fn pixels(&self, w: u32, h: u32) -> (u32, u32, u32, u32) {
        let x = ((self.x * w as f32).round() as u32).min(w.saturating_sub(1));
        let y = ((self.y * h as f32).round() as u32).min(h.saturating_sub(1));
        let cw = ((self.w * w as f32).round() as u32).clamp(1, w - x);
        let ch = ((self.h * h as f32).round() as u32).clamp(1, h - y);
        (x, y, cw, ch)
    }
}

/// Crop, then rotate, then flip (the order the editor shows them). Pure on the picture.
pub fn apply_edits(img: DynamicImage, crop: Option<CropBox>, rotate: u16, flip_h: bool, flip_v: bool) -> DynamicImage {
    let mut img = match crop {
        Some(c) => {
            let (x, y, w, h) = c.pixels(img.width(), img.height());
            img.crop_imm(x, y, w, h)
        }
        None => img,
    };
    img = match rotate {
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => img,
    };
    if flip_h {
        img = img.fliph();
    }
    if flip_v {
        img = img.flipv();
    }
    img
}

fn default_quality() -> u8 {
    85
}
fn default_resize() -> Resize {
    Resize::None
}
fn default_background() -> String {
    "#ffffff".into()
}
fn default_pdf_mode() -> PdfMode {
    PdfMode::PerImage
}
fn yes() -> bool {
    true
}

impl ImageOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        o.validate()?;
        Ok(o)
    }

    fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if !(1..=100).contains(&self.quality) {
            return bad("quality must be 1-100");
        }
        let dim_ok = |d: u32| (1..=MAX_DIMENSION).contains(&d);
        match self.resize {
            Resize::Percent { percent } if !(1.0..=1000.0).contains(&percent) => return bad("percent must be 1-1000"),
            Resize::Max { width: None, height: None } => return bad("max size needs a width or a height"),
            Resize::Max { width, height } if !width.is_none_or(dim_ok) || !height.is_none_or(dim_ok) => {
                return bad("size out of range");
            }
            Resize::Exact { width, height, .. } if !dim_ok(width) || !dim_ok(height) => return bad("size out of range"),
            _ => {}
        }
        if self.upscale.is_some_and(|f| f != 2 && f != 4) {
            return bad("upscale by 2 or 4");
        }
        if !matches!(self.rotate, 0 | 90 | 180 | 270) {
            return bad("rotate by 90, 180 or 270 degrees");
        }
        if self.crop.is_some_and(|c| !c.valid()) {
            return bad("the crop area is outside the picture");
        }
        parse_hex_color(&self.background)?;
        if let Some(w) = &self.watermark {
            w.validate()?;
        }
        if let Some(p) = &self.rename {
            mark::validate_pattern(p)?;
        }
        Ok(())
    }

    /// Combined PDF = one job and one output file for all inputs.
    pub fn combines_inputs(&self) -> bool {
        self.format == OutFormat::Pdf && self.pdf_mode == PdfMode::Combined
    }
}

/// What to do to the pixels, decided from options + source size. Pure.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResizeOp {
    Keep,
    /// Shrink/grow to fit inside the box, keeping aspect ratio.
    Fit(u32, u32),
    /// Exactly this size (may distort).
    Exact(u32, u32),
    /// Fill the box, keeping aspect ratio, cropping the overflow.
    Fill(u32, u32),
}

pub fn plan_resize(resize: &Resize, w: u32, h: u32, format: OutFormat) -> ResizeOp {
    let op = match *resize {
        Resize::None => ResizeOp::Keep,
        Resize::Percent { percent } => {
            let s = |v: u32| ((v as f32 * percent / 100.0).round() as u32).clamp(1, MAX_DIMENSION);
            if (percent - 100.0).abs() < f32::EPSILON { ResizeOp::Keep } else { ResizeOp::Exact(s(w), s(h)) }
        }
        Resize::Max { width, height } => {
            let (mw, mh) = (width.unwrap_or(u32::MAX), height.unwrap_or(u32::MAX));
            if w <= mw && h <= mh { ResizeOp::Keep } else { ResizeOp::Fit(mw, mh) } // never upscale
        }
        Resize::Exact { width, height, fit } => match fit {
            Fit::Stretch => ResizeOp::Exact(width, height),
            Fit::Contain => ResizeOp::Fit(width, height),
            Fit::Cover => ResizeOp::Fill(width, height),
        },
    };
    if format != OutFormat::Ico {
        return op;
    }
    // ICO: cap at 256×256 after the user's resize.
    let (rw, rh) = result_size(op, w, h);
    if rw > ICO_MAX || rh > ICO_MAX {
        match op {
            ResizeOp::Exact(..) | ResizeOp::Fill(..) => ResizeOp::Exact(rw.min(ICO_MAX), rh.min(ICO_MAX)),
            _ => ResizeOp::Fit(ICO_MAX, ICO_MAX),
        }
    } else {
        op
    }
}

/// Output size for an op (aspect-preserving math for Fit). Pure.
pub fn result_size(op: ResizeOp, w: u32, h: u32) -> (u32, u32) {
    match op {
        ResizeOp::Keep => (w, h),
        ResizeOp::Exact(a, b) | ResizeOp::Fill(a, b) => (a, b),
        ResizeOp::Fit(mw, mh) => {
            let r = (mw as f64 / w as f64).min(mh as f64 / h as f64);
            (((w as f64 * r).round() as u32).max(1), ((h as f64 * r).round() as u32).max(1))
        }
    }
}

pub fn parse_hex_color(s: &str) -> AppResult<[u8; 3]> {
    let hex = s.strip_prefix('#').unwrap_or(s);
    let err = || AppError::InvalidOptions(format!("bad color {s:?}"));
    if hex.len() != 6 || !hex.is_ascii() {
        return Err(err());
    }
    let ch = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|_| err());
    Ok([ch(0)?, ch(2)?, ch(4)?])
}

/// Composite transparent pixels over `bg`.
pub fn flatten(img: &DynamicImage, bg: [u8; 3]) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let rgba = img.to_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let p = rgba.get_pixel(x, y).0;
        let a = p[3] as u32;
        Rgb(std::array::from_fn(|i| ((p[i] as u32 * a + bg[i] as u32 * (255 - a) + 127) / 255) as u8))
    })
}

fn apply_resize(img: DynamicImage, op: ResizeOp) -> DynamicImage {
    let f = FilterType::Lanczos3;
    match op {
        ResizeOp::Keep => img,
        ResizeOp::Fit(..) => {
            // Use our own aspect math (shared with result_size) so tests and output agree.
            let (tw, th) = result_size(op, img.width(), img.height());
            if (tw, th) == (img.width(), img.height()) { img } else { img.resize_exact(tw, th, f) }
        }
        ResizeOp::Exact(w, h) => img.resize_exact(w, h, f),
        ResizeOp::Fill(w, h) => img.resize_to_fill(w, h, f),
    }
}

/// Inputs the image crate cannot decode; the ffmpeg sidecar turns them into PNG first.
pub const FFMPEG_DECODED: &[&str] = &["avif", "heic", "heif"];

fn needs_ffmpeg(path: &Path) -> bool {
    path.extension().is_some_and(|e| FFMPEG_DECODED.contains(&e.to_string_lossy().to_lowercase().as_str()))
}

/// Blocking: called from the image job's worker thread, never the UI thread.
fn decode_with_ffmpeg(path: &Path, auto_orient: bool) -> AppResult<DynamicImage> {
    let mut cmd = std::process::Command::new(super::sidecar::sidecar_path("ffmpeg")?);
    cmd.args(super::ffmpeg::still_decode_args(path, auto_orient)).stdin(std::process::Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    let out = cmd.output()?;
    if !out.status.success() || out.stdout.is_empty() {
        return Err(AppError::Unsupported(format!("could not read {}", path.display())));
    }
    image::load_from_memory_with_format(&out.stdout, ImageFormat::Png).map_err(|e| AppError::Unsupported(e.to_string()))
}

/// Formats whose encoder here can embed EXIF.
pub fn keeps_exif(format: OutFormat) -> bool {
    matches!(format, OutFormat::Jpg | OutFormat::Png | OutFormat::Avif)
}

/// Source EXIF to copy into the output, or None. When the pixels were already rotated
/// upright, the orientation tag is reset so viewers do not rotate the image a second time.
pub fn exif_to_keep(mut exif: Vec<u8>, rotated: bool) -> Option<Vec<u8>> {
    if exif.is_empty() {
        return None;
    }
    if rotated {
        let _ = Orientation::remove_from_exif_chunk(&mut exif);
    }
    Some(exif)
}

/// Decode, auto-orient from EXIF, resize. GIF yields its first frame.
pub fn load_and_transform(path: &Path, opts: &ImageOptions) -> AppResult<DynamicImage> {
    load_with_exif(path, opts).map(|(img, _)| img)
}

/// As `load_and_transform`, plus the EXIF to keep when `keep_metadata` is on.
pub fn load_with_exif(path: &Path, opts: &ImageOptions) -> AppResult<(DynamicImage, Option<Vec<u8>>)> {
    if needs_ffmpeg(path) {
        // ffmpeg applies the stored rotation itself (unless told not to). EXIF is not read from these.
        let img = apply_edits(decode_with_ffmpeg(path, opts.auto_orient)?, opts.crop, opts.rotate, opts.flip_h, opts.flip_v);
        let op = plan_resize(&opts.resize, img.width(), img.height(), opts.format);
        return Ok((apply_resize(img, op), None));
    }
    let unsupported = |e: image::ImageError| AppError::Unsupported(e.to_string());
    let reader = ImageReader::open(path)?.with_guessed_format()?;
    let mut decoder = reader.into_decoder().map_err(unsupported)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let exif = if opts.keep_metadata && keeps_exif(opts.format) { decoder.exif_metadata().ok().flatten() } else { None };
    let mut img = DynamicImage::from_decoder(decoder).map_err(unsupported)?;
    if opts.auto_orient {
        img.apply_orientation(orientation);
    }
    let img = apply_edits(img, opts.crop, opts.rotate, opts.flip_h, opts.flip_v);
    let op = plan_resize(&opts.resize, img.width(), img.height(), opts.format);
    Ok((apply_resize(img, op), exif.and_then(|e| exif_to_keep(e, opts.auto_orient))))
}

fn jpeg_bytes(rgb: &RgbImage, quality: u8) -> AppResult<Vec<u8>> {
    jpeg_bytes_exif(rgb, quality, None)
}

fn jpeg_bytes_exif(rgb: &RgbImage, quality: u8, exif: Option<Vec<u8>>) -> AppResult<Vec<u8>> {
    let mut buf = Vec::new();
    let mut enc = JpegEncoder::new_with_quality(&mut buf, quality);
    if let Some(e) = exif {
        let _ = enc.set_exif_metadata(e);
    }
    enc.encode_image(rgb).map_err(|e| AppError::Other(e.to_string()))?;
    Ok(buf)
}

/// Encode one image. EXIF is written only when given (keep-metadata on) and the format supports it.
pub fn encode_with_exif(img: &DynamicImage, opts: &ImageOptions, exif: Option<Vec<u8>>) -> AppResult<Vec<u8>> {
    let bg = parse_hex_color(&opts.background)?;
    let fail = |e: image::ImageError| AppError::Other(e.to_string());
    let alpha = img.color().has_alpha();
    let rgb_or_rgba = || if alpha { DynamicImage::ImageRgba8(img.to_rgba8()) } else { DynamicImage::ImageRgb8(img.to_rgb8()) };
    let mut buf = Cursor::new(Vec::new());
    match opts.format {
        OutFormat::Jpg => return jpeg_bytes_exif(&flatten(img, bg), opts.quality, exif),
        OutFormat::Pdf => {
            let rgb = flatten(img, bg);
            let page = PdfPage { jpeg: jpeg_bytes(&rgb, opts.quality)?, width_px: rgb.width(), height_px: rgb.height() };
            return Ok(write_pdf(&[page]));
        }
        OutFormat::Webp => {
            let src = rgb_or_rgba();
            let enc = webp::Encoder::from_image(&src).map_err(|e| AppError::Other(e.to_string()))?;
            return Ok(enc.encode(opts.quality as f32).to_vec());
        }
        OutFormat::Avif => {
            let mut enc = AvifEncoder::new_with_speed_quality(&mut buf, 8, opts.quality);
            if let Some(e) = exif {
                let _ = enc.set_exif_metadata(e);
            }
            rgb_or_rgba().write_with_encoder(enc).map_err(fail)?;
        }
        OutFormat::Png => {
            let mut enc = PngEncoder::new(&mut buf);
            if let Some(e) = exif {
                let _ = enc.set_exif_metadata(e);
            }
            rgb_or_rgba_16(img).write_with_encoder(enc).map_err(fail)?;
        }
        OutFormat::Tiff => rgb_or_rgba().write_to(&mut buf, ImageFormat::Tiff).map_err(fail)?,
        OutFormat::Ico => DynamicImage::ImageRgba8(img.to_rgba8()).write_to(&mut buf, ImageFormat::Ico).map_err(fail)?,
        OutFormat::Bmp => DynamicImage::ImageRgb8(flatten(img, bg)).write_to(&mut buf, ImageFormat::Bmp).map_err(fail)?,
    }
    Ok(buf.into_inner())
}

/// PNG keeps 16-bit sources at 16 bits; everything else becomes 8-bit RGB(A).
fn rgb_or_rgba_16(img: &DynamicImage) -> DynamicImage {
    use image::ColorType::*;
    match img.color() {
        Rgb16 | Rgba16 | L16 | La16 => img.clone(),
        c if c.has_alpha() => DynamicImage::ImageRgba8(img.to_rgba8()),
        _ => DynamicImage::ImageRgb8(img.to_rgb8()),
    }
}

/// Runs one job. `progress` gets 0..1; `cancelled` is polled between files.
pub fn convert_job(
    inputs: &[PathBuf],
    output_dir: &Path,
    opts: &ImageOptions,
    progress: &dyn Fn(f32),
    cancelled: &dyn Fn() -> bool,
) -> AppResult<Vec<PathBuf>> {
    let n = inputs.len().max(1) as f32;
    let check = || if cancelled() { Err(AppError::Cancelled) } else { Ok(()) };
    if let Some(logo) = opts.watermark.as_ref().and_then(mark::logo_path) {
        crate::fs_utils::validate_input(logo)?;
    }
    // The AI models load once for the whole batch.
    let cutter = if opts.remove_background { Some(super::background::Cutter::load()?) } else { None };
    let faces = if opts.blur_faces { Some(super::faces::FaceFinder::load()?) } else { None };
    let upscaler = match opts.upscale {
        Some(_) => Some(super::upscale::Upscaler::load()?),
        None => None,
    };
    let marked = |img: DynamicImage| {
        let img = match (&upscaler, opts.upscale) {
            (Some(u), Some(f)) => u.upscale(&img, f, &|_| {})?,
            _ => img,
        };
        let img = match &faces {
            Some(f) => f.blur(&img)?,
            None => img,
        };
        let img = match &cutter {
            Some(c) => c.cut(&img)?,
            None => img,
        };
        match &opts.watermark {
            Some(w) => mark::apply(img, w),
            None => Ok(img),
        }
    };
    let name = |i: usize, input: &Path| match &opts.rename {
        Some(p) => mark::rename(p, &stem_of(input), i, inputs.len()),
        None => stem_of(input),
    };

    if opts.combines_inputs() {
        let bg = parse_hex_color(&opts.background)?;
        let mut pages = Vec::with_capacity(inputs.len());
        for (i, input) in inputs.iter().enumerate() {
            check()?;
            let rgb = flatten(&marked(load_and_transform(input, opts)?)?, bg);
            pages.push(PdfPage { jpeg: jpeg_bytes(&rgb, opts.quality)?, width_px: rgb.width(), height_px: rgb.height() });
            progress((i + 1) as f32 / n * 0.95);
        }
        let stem = inputs.first().map(|p| name(0, p)).unwrap_or_else(|| "images".into());
        let out = write_output(output_dir, &stem, "pdf", &write_pdf(&pages), cancelled)?;
        progress(1.0);
        return Ok(vec![out]);
    }

    let mut outputs = Vec::with_capacity(inputs.len());
    for (i, input) in inputs.iter().enumerate() {
        check()?;
        let (img, exif) = load_with_exif(input, opts)?;
        let img = marked(img)?;
        progress((i as f32 + 0.5) / n);
        check()?;
        let bytes = encode_with_exif(&img, opts, exif)?;
        outputs.push(write_output(output_dir, &name(i, input), opts.format.ext(), &bytes, cancelled)?);
        progress((i + 1) as f32 / n);
    }
    Ok(outputs)
}

#[cfg(test)]
mod tests;
