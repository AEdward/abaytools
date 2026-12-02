//! PDF Toolkit runner: qpdf (sidecar) for structure changes, PDFium (bundled library) for
//! rendering pages, the image engine for Images → PDF.

use super::ocr;
use super::qpdf::{self, ImageFormat, PdfOptions};
use super::sidecar::{self, ENGINE_TIMEOUT};
use crate::engines::image::{self as img_engine, ImageOptions};
use crate::error::{AppError, AppResult};
use crate::license::Limits;
use crate::fs_utils::{stem_of, write_output, TempOutput, WorkDir};
use base64::Engine as _;
use pdfium_render::prelude::*;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// PDFium is not safe to use from two threads at once; every use goes through this lock.
static PDFIUM: Mutex<()> = Mutex::new(());

/// The bundled PDFium library, bound once per process (pdfium-render keeps its bindings
/// global and refuses a second bind). Use with `PDFIUM` held.
fn pdfium() -> AppResult<&'static Pdfium> {
    static INSTANCE: OnceLock<Result<Pdfium, String>> = OnceLock::new();
    INSTANCE
        .get_or_init(|| {
            let lib = sidecar::engine_file("pdfium", &Pdfium::pdfium_platform_library_name().to_string_lossy()).map_err(|e| e.to_string())?;
            let bindings = Pdfium::bind_to_library(&lib).map_err(|e| format!("could not load PDFium: {e}"))?;
            Ok(Pdfium::new(bindings))
        })
        .as_ref()
        .map_err(|e| AppError::Other(e.clone()))
}

fn open_err(e: PdfiumError) -> AppError {
    match e {
        PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
            AppError::Unsupported("this PDF is password-protected; unlock it first".into())
        }
        other => AppError::Unsupported(format!("could not open the PDF: {other}")),
    }
}

/// Small JPEG previews of every page (data URLs) for the page editor. Blocking.
pub fn thumbnails(path: &Path, width: u16, max_pages: usize) -> AppResult<Vec<String>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let pdfium = pdfium()?;
    let doc = pdfium.load_pdf_from_file(path, None).map_err(open_err)?;
    let count = doc.pages().len() as usize;
    if count > max_pages {
        return Err(AppError::Unsupported(format!("this PDF has {count} pages; the page editor handles up to {max_pages}")));
    }
    let cfg = PdfRenderConfig::new().set_target_width(width as i32);
    let mut out = Vec::with_capacity(count);
    for page in doc.pages().iter() {
        let image = page.render_with_config(&cfg).and_then(|b| b.as_image()).map_err(|e| AppError::Other(e.to_string()))?;
        let mut jpg = Vec::new();
        image.to_rgb8().write_to(&mut std::io::Cursor::new(&mut jpg), image::ImageFormat::Jpeg).map_err(|e| AppError::Other(e.to_string()))?;
        out.push(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(jpg)));
    }
    Ok(out)
}

/// PDF → one image per page at `dpi`. Blocking; checks `cancelled` between pages.
fn to_images(input: &Path, out_dir: &Path, format: ImageFormat, dpi: u32, progress: &dyn Fn(f32), cancelled: &dyn Fn() -> bool) -> AppResult<Vec<PathBuf>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let pdfium = pdfium()?;
    let doc = pdfium.load_pdf_from_file(input, None).map_err(open_err)?;
    let count = doc.pages().len() as usize;
    let stem = stem_of(input);
    let digits = count.to_string().len().max(2);
    let cfg = PdfRenderConfig::new().scale_page_by_factor(dpi as f32 / 72.0);
    let mut outs = Vec::with_capacity(count);
    for (i, page) in doc.pages().iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        let image = page.render_with_config(&cfg).and_then(|b| b.as_image()).map_err(|e| AppError::Other(e.to_string()))?;
        let mut bytes = Vec::new();
        let mut cur = std::io::Cursor::new(&mut bytes);
        let (ext, res) = match format {
            ImageFormat::Png => ("png", image.write_to(&mut cur, image::ImageFormat::Png)),
            ImageFormat::Jpg => ("jpg", image::codecs::jpeg::JpegEncoder::new_with_quality(&mut cur, 90).encode_image(&image.to_rgb8())),
        };
        res.map_err(|e| AppError::Other(e.to_string()))?;
        outs.push(write_output(out_dir, &format!("{stem} p{:0digits$}", i + 1), ext, &bytes, cancelled)?);
        progress((i + 1) as f32 / count as f32);
    }
    Ok(outs)
}

/// Renders every page to `dir/p0001.jpg`... at `dpi` for OCR. Blocking.
fn render_pages(input: &Path, dir: &Path, dpi: u32, progress: &dyn Fn(f32), cancelled: &dyn Fn() -> bool) -> AppResult<Vec<PathBuf>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let count = doc.pages().len() as usize;
    let cfg = PdfRenderConfig::new().scale_page_by_factor(dpi as f32 / 72.0);
    let mut out = Vec::with_capacity(count);
    for (i, page) in doc.pages().iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        let image = page.render_with_config(&cfg).and_then(|b| b.as_image()).map_err(|e| AppError::Other(e.to_string()))?;
        let path = dir.join(format!("p{:04}.jpg", i + 1));
        let mut f = std::io::BufWriter::new(std::fs::File::create(&path)?);
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 85).encode_image(&image.to_rgb8()).map_err(|e| AppError::Other(e.to_string()))?;
        out.push(path);
        progress((i + 1) as f32 / count as f32);
    }
    Ok(out)
}

/// OCR: PDF pages (or one image) -> Tesseract per page -> qpdf joins -> "<name> (searchable).pdf".
async fn ocr(input: &Path, out_dir: &Path, langs: &[ocr::OcrLang], also_text: bool, max_pages: Option<u32>, progress: &(dyn Fn(f32) + Sync), cancelled: impl Fn() -> bool + Send + Sync + 'static) -> AppResult<Vec<PathBuf>> {
    let tessdata = ocr::tessdata_dir(langs)?;
    let stem = stem_of(input);
    let work = WorkDir::new()?;
    let is_pdf = input.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if let (true, Some(max)) = (is_pdf, max_pages) {
        let n = page_count(input).await?;
        if n > max {
            return Err(AppError::Limit(format!("the free version reads up to {max} pages per run; this PDF has {n}")));
        }
    }
    let images = if is_pdf {
        let (src, dir) = (input.to_path_buf(), work.path().to_path_buf());
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<f32>();
        let job = tauri::async_runtime::spawn_blocking(move || {
            render_pages(&src, &dir, ocr::OCR_DPI, &|p| {
                let _ = tx.send(p);
            }, &cancelled)
        });
        let mut job = std::pin::pin!(job);
        loop {
            tokio::select! {
                Some(p) = rx.recv() => progress(0.15 * p),
                res = &mut job => break res.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??,
            }
        }
    } else {
        vec![input.to_path_buf()]
    };
    let mut pdfs = Vec::with_capacity(images.len());
    let mut text = String::new();
    for (i, img) in images.iter().enumerate() {
        let base = work.path().join(format!("o{:04}", i + 1));
        ocr::ocr_image(img, &base, langs, &tessdata, also_text).await?;
        pdfs.push(base.with_extension("pdf"));
        if also_text {
            text.push_str(&std::fs::read_to_string(base.with_extension("txt")).unwrap_or_default());
        }
        progress(0.15 + 0.8 * (i + 1) as f32 / images.len() as f32);
    }
    let name = format!("{stem} (searchable)");
    let mut outs = if pdfs.len() == 1 {
        let tmp = TempOutput::new(out_dir, &name);
        std::fs::copy(&pdfs[0], tmp.path())?;
        vec![tmp.persist(out_dir, &name, "pdf")?]
    } else {
        vec![one(out_dir, &name, |t| qpdf::merge_args(&pdfs, t)).await?]
    };
    if also_text {
        outs.push(write_output(out_dir, &format!("{stem} (text)"), "txt", text.as_bytes(), || false)?);
    }
    Ok(outs)
}

async fn run_qpdf(args: &[String]) -> AppResult<Vec<u8>> {
    let cmd = sidecar::command("qpdf", args)?;
    sidecar::run_with_timeout(cmd, "qpdf", ENGINE_TIMEOUT).await.map_err(|e| match qpdf::friendly_error(&e.to_string()) {
        Some(msg) => AppError::Unsupported(msg.into()),
        None => e,
    })
}

/// Runs qpdf with arguments from a private file (for passwords), deleted afterwards.
async fn run_qpdf_argfile(content: &str) -> AppResult<()> {
    let work = WorkDir::new()?;
    let file = work.path().join("args");
    std::fs::write(&file, content)?;
    run_qpdf(&[format!("@{}", file.to_string_lossy())]).await.map(|_| ())
}

pub async fn page_count(input: &Path) -> AppResult<u32> {
    let out = run_qpdf(&qpdf::npages_args(input)).await?;
    String::from_utf8_lossy(&out).trim().parse().map_err(|_| AppError::Unsupported("this file is not a valid PDF".into()))
}

/// One qpdf step into a temp file, persisted as `<name>.pdf`.
async fn one(out_dir: &Path, name: &str, args: impl FnOnce(&Path) -> Vec<String>) -> AppResult<PathBuf> {
    let tmp = TempOutput::new(out_dir, name);
    run_qpdf(&args(tmp.path())).await?;
    tmp.persist(out_dir, name, "pdf")
}

pub async fn run(
    inputs: &[PathBuf],
    out_dir: &Path,
    opts: &PdfOptions,
    limits: &Limits,
    progress: &(dyn Fn(f32) + Sync),
    cancelled: impl Fn() -> bool + Send + Sync + 'static,
) -> AppResult<Vec<PathBuf>> {
    let first = inputs.first().ok_or_else(|| AppError::Other("no input".into()))?;
    let stem = stem_of(first);
    let outs = match opts {
        PdfOptions::Merge => vec![one(out_dir, &format!("{stem} (merged)"), |t| qpdf::merge_args(inputs, t)).await?],
        PdfOptions::Split { mode } => {
            let plan = qpdf::split_plan(mode, page_count(first).await?)?;
            let mut outs = Vec::with_capacity(plan.len());
            for (i, range) in plan.iter().enumerate() {
                let r = qpdf::range_text(*range);
                outs.push(one(out_dir, &format!("{stem} (pages {r})"), |t| qpdf::select_args(first, &r, t)).await?);
                progress((i + 1) as f32 / plan.len() as f32);
            }
            outs
        }
        PdfOptions::Compress { level } => vec![one(out_dir, &format!("{stem} (compressed)"), |t| qpdf::compress_args(first, *level, t)).await?],
        PdfOptions::Pages { pages } => {
            let n = page_count(first).await?;
            if pages.iter().any(|p| p.page > n) {
                return Err(AppError::InvalidOptions(format!("this PDF has only {n} pages")));
            }
            vec![one(out_dir, &format!("{stem} (edited)"), |t| qpdf::pages_args(first, pages, t)).await?]
        }
        PdfOptions::Protect { password } | PdfOptions::Unlock { password } => {
            let (suffix, protect) = if matches!(opts, PdfOptions::Protect { .. }) { ("protected", true) } else { ("unlocked", false) };
            let name = format!("{stem} ({suffix})");
            let tmp = TempOutput::new(out_dir, &name);
            let args = if protect { qpdf::protect_argfile(first, password, tmp.path()) } else { qpdf::unlock_argfile(first, password, tmp.path()) };
            run_qpdf_argfile(&args).await?;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::Ocr { languages, also_text } => return ocr(first, out_dir, languages, *also_text, limits.ocr_pages, progress, cancelled).await.inspect(|_| progress(1.0)),
        PdfOptions::ToImages { format, dpi } => {
            let (input, dir, format, dpi) = (first.clone(), out_dir.to_path_buf(), *format, *dpi);
            // Rendering is blocking; progress comes back over a channel.
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<f32>();
            let work = tauri::async_runtime::spawn_blocking(move || to_images(&input, &dir, format, dpi, &|p| {
                let _ = tx.send(p);
            }, &cancelled));
            let mut work = std::pin::pin!(work);
            loop {
                tokio::select! {
                    Some(p) = rx.recv() => progress(p),
                    res = &mut work => break res.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??,
                }
            }
        }
        PdfOptions::FromImages => {
            let o = ImageOptions::from_json(&serde_json::json!({ "format": "pdf", "pdfMode": "combined", "quality": 90 }))?;
            let (inputs, dir) = (inputs.to_vec(), out_dir.to_path_buf());
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<f32>();
            let work = tauri::async_runtime::spawn_blocking(move || img_engine::convert_job(&inputs, &dir, &o, &|p| {
                let _ = tx.send(p);
            }, &cancelled));
            let mut work = std::pin::pin!(work);
            loop {
                tokio::select! {
                    Some(p) = rx.recv() => progress(p),
                    res = &mut work => break res.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??,
                }
            }
        }
    };
    progress(1.0);
    Ok(outs)
}

#[cfg(all(test, feature = "integration"))]
mod tests;
