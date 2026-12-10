//! PDF Toolkit runner: qpdf (sidecar) for structure changes, PDFium (bundled library) for
//! rendering pages, the image engine for Images → PDF.

use super::ocr;
use super::pdf_stamp::StampSpec;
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
            return Err(AppError::Limit(format!("your plan reads up to {max} pages per run; this PDF has {n}")));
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

/// The form fields of a PDF, in page order; radio buttons with one name are one field. Radio
/// choices are read with qpdf (PDFium's checked state is unreliable for them).
pub async fn form_fields(path: &Path) -> AppResult<Vec<super::pdf_form::FormField>> {
    let p = path.to_path_buf();
    let mut fields = tauri::async_runtime::spawn_blocking(move || read_form_fields(&p))
        .await
        .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
    if fields.iter().any(|f| f.kind == "radio") {
        let work = WorkDir::new()?;
        let json = work.path().join("doc.json");
        run_qpdf(&qpdf::json_args(path, &json)).await?;
        let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(&json)?).map_err(|e| AppError::Other(format!("PDF form read failed: {e}")))?;
        let chosen = super::pdf_form::radio_choices(&doc);
        for f in fields.iter_mut().filter(|f| f.kind == "radio") {
            if let Some(v) = chosen.get(&f.name) {
                f.value = v.clone();
            }
        }
    }
    Ok(fields)
}

/// PDFium's view of the form fields. Blocking.
fn read_form_fields(path: &Path) -> AppResult<Vec<super::pdf_form::FormField>> {
    use super::pdf_form::FormField;
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(path, None).map_err(open_err)?;
    let mut out: Vec<FormField> = Vec::new();
    for (i, page) in doc.pages().iter().enumerate() {
        for annotation in page.annotations().iter() {
            let Some(field) = annotation.as_form_field() else { continue };
            let Some(name) = field.name() else { continue };
            let (kind, value, option) = match field.field_type() {
                PdfFormFieldType::Text => ("text", field.as_text_field().and_then(|f| f.value()), None),
                PdfFormFieldType::Checkbox => ("checkbox", field.as_checkbox_field().map(|f| f.is_checked().unwrap_or(false).to_string()), None),
                PdfFormFieldType::RadioButton => {
                    let r = field.as_radio_button_field();
                    let opt = r.map(|r| super::pdf_form::radio_label(r.index_in_group() as usize));
                    let on = r.is_some_and(|r| r.is_checked().unwrap_or(false));
                    ("radio", if on { opt.clone() } else { None }, opt)
                }
                PdfFormFieldType::ComboBox => ("choice", field.as_combo_box_field().and_then(|f| f.value()), None),
                PdfFormFieldType::ListBox => ("choice", field.as_list_box_field().and_then(|f| f.value()), None),
                _ => continue, // buttons and signature fields
            };
            if let Some(existing) = out.iter_mut().find(|f| f.name == name) {
                // More widgets of the same field (radio options, or the same field on another page).
                if let Some(o) = option.filter(|o| !existing.options.contains(o)) {
                    existing.options.push(o);
                }
                if existing.value.is_none() {
                    existing.value = value;
                }
                continue;
            }
            let mut options: Vec<String> = option.into_iter().collect();
            if kind == "choice" {
                let opts = field.as_combo_box_field().map(|f| f.options()).or_else(|| field.as_list_box_field().map(|f| f.options()));
                if let Some(opts) = opts {
                    options = opts.iter().filter_map(|o| o.label().cloned()).collect();
                }
            }
            out.push(FormField { name, kind: kind.into(), value, options, page: i + 1 });
        }
    }
    Ok(out)
}

/// Writes form values into `input` (with qpdf, on the fields themselves) as `out`; a plain copy
/// when there are none or the PDF has no matching fields.
async fn fill_values(input: &Path, values: &std::collections::BTreeMap<String, String>, work: &Path, out: &Path) -> AppResult<()> {
    let update = if values.is_empty() {
        None
    } else {
        let json = work.join("doc.json");
        run_qpdf(&qpdf::json_args(input, &json)).await?;
        let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(&json)?).map_err(|e| AppError::Other(format!("PDF form read failed: {e}")))?;
        super::pdf_form::form_update(&doc, values)
    };
    match update {
        Some(update) => {
            let file = work.join("update.json");
            std::fs::write(&file, serde_json::to_vec(&update).map_err(|e| AppError::Other(e.to_string()))?)?;
            run_qpdf(&qpdf::update_json_args(input, &file, out)).await.map(|_| ())
        }
        None => std::fs::copy(input, out).map(|_| ()).map_err(Into::into),
    }
}

/// Fills form fields and places new text on pages, writing a new PDF to `out`. Blocking.
fn fill(input: &Path, out: &Path, spec: &super::pdf_form::FillSpec) -> AppResult<()> {
    use super::pdf_form::text_origin;
    use super::pdf_stamp::{needs_unicode_font, unicode_font};
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let mut doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let fail = |e: PdfiumError| AppError::Other(format!("PDF edit failed: {e}"));
    let total = doc.pages().len() as usize;
    let max_page = spec.texts.iter().map(|t| t.page).chain(spec.images.iter().map(|i| i.page)).chain(spec.shapes.iter().map(|s| s.page)).max().unwrap_or(0);
    if max_page > total {
        return Err(AppError::InvalidOptions(format!("page {max_page} does not exist; this PDF has {total} pages")));
    }
    let pictures: Vec<image::DynamicImage> = spec
        .images
        .iter()
        .map(|i| image::open(&i.path).map_err(|e| AppError::Unsupported(format!("picture {}: {e}", i.path.display()))))
        .collect::<AppResult<_>>()?;
    let font = if spec.texts.iter().any(|t| needs_unicode_font(&t.text)) {
        let path = unicode_font().ok_or_else(|| AppError::Unsupported("no font found for this text".into()))?;
        doc.fonts_mut().load_true_type_from_file(&path, true).map_err(fail)?
    } else {
        doc.fonts_mut().helvetica()
    };
    for (i, mut page) in doc.pages().iter().enumerate() {
        // Form values are written afterwards with qpdf (fill_values): PDFium puts them on the
        // widget instead of the field, and writes checkbox states as text.
        let (pw, ph) = (page.width().value, page.height().value);
        // Shapes first, so text and pictures added in the same go sit on top.
        for s in spec.shapes.iter().filter(|s| s.page == i + 1) {
            use super::pdf_form::{page_rect, ShapeKind};
            let [r, g, b] = crate::engines::image::parse_hex_color(&s.color)?;
            let (l, bt, rt, tp) = page_rect(s.x, s.y, s.w, s.h, (pw, ph));
            let rect = PdfRect::new_from_values(bt, l, tp, rt);
            let solid = PdfColor::new(r, g, b, 255);
            let width = Some(PdfPoints::new(s.stroke));
            let objects = page.objects_mut();
            match s.kind {
                ShapeKind::Rect => objects.create_path_object_rect(rect, Some(solid), width, s.filled.then_some(solid)).map(|_| ()),
                ShapeKind::Ellipse => objects.create_path_object_ellipse(rect, Some(solid), width, s.filled.then_some(solid)).map(|_| ()),
                ShapeKind::Line => objects.create_path_object_line(PdfPoints::new(l), PdfPoints::new(tp), PdfPoints::new(rt), PdfPoints::new(bt), solid, PdfPoints::new(s.stroke)).map(|_| ()),
                ShapeKind::Highlight => objects.create_path_object_rect(rect, None, None, Some(PdfColor::new(r, g, b, 90))).map(|_| ()),
            }
            .map_err(fail)?;
        }
        for (img_box, pic) in spec.images.iter().zip(&pictures).filter(|(b, _)| b.page == i + 1) {
            let w = img_box.width * pw;
            let h = w * pic.height() as f32 / pic.width().max(1) as f32;
            let (x, top) = (img_box.x * pw, ph - img_box.y * ph);
            page.objects_mut().create_image_object(PdfPoints::new(x), PdfPoints::new(top - h), pic, Some(PdfPoints::new(w)), Some(PdfPoints::new(h))).map_err(fail)?;
        }
        for t in spec.texts.iter().filter(|t| t.page == i + 1) {
            let [r, g, b] = crate::engines::image::parse_hex_color(&t.color)?;
            // One text object per line, so multi-line notes keep their line breaks.
            for (n, line) in t.text.lines().enumerate() {
                if line.trim().is_empty() {
                    continue;
                }
                let mut obj = page.objects_mut().create_text_object(PdfPoints::ZERO, PdfPoints::ZERO, line, font, PdfPoints::new(t.size)).map_err(fail)?;
                obj.set_fill_color(PdfColor::new(r, g, b, 255)).map_err(fail)?;
                let (x, y) = text_origin(t.x, t.y, (pw, ph), t.size * 0.8);
                obj.translate(PdfPoints::new(x), PdfPoints::new(y - n as f32 * t.size * 1.25)).map_err(fail)?;
            }
        }
    }
    doc.save_to_file(out).map_err(fail)?;
    Ok(())
}

/// Pixel size an image needs to show `points` wide at `dpi`, or None if it is already small enough
/// (within 20%). Pure.
pub fn downsample_width(pixels: u32, points: f32, dpi: u32) -> Option<u32> {
    if points <= 0.0 {
        return None;
    }
    let target = (points / 72.0 * dpi as f32).round().max(1.0) as u32;
    (pixels as f32 > target as f32 * 1.2).then_some(target)
}

/// Re-samples every image shown above `dpi` down to `dpi`; text and vector content are untouched.
/// Blocking.
fn downsample(input: &Path, out: &Path, dpi: u32) -> AppResult<()> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let fail = |e: PdfiumError| AppError::Other(format!("PDF image resize failed: {e}"));
    for mut page in doc.pages().iter() {
        let mut changed = false;
        for mut obj in page.objects().iter() {
            let shown_w = match obj.bounds() {
                Ok(b) => b.width().value,
                Err(_) => continue,
            };
            let Some(img) = obj.as_image_object_mut() else { continue };
            let Ok(raw) = img.get_raw_image() else { continue };
            let Some(w) = downsample_width(raw.width(), shown_w, dpi) else { continue };
            let h = ((raw.height() as f32 * w as f32 / raw.width() as f32).round() as u32).max(1);
            let resized = raw.resize_exact(w, h, image::imageops::FilterType::Lanczos3);
            // Opaque images become RGB (much smaller); transparent ones keep their alpha.
            let resized = if resized.color().has_alpha() { resized } else { image::DynamicImage::ImageRgb8(resized.to_rgb8()) };
            img.set_image(&resized).map_err(fail)?;
            changed = true;
        }
        if changed {
            // New image data only reaches the saved file once the page content is rewritten.
            page.regenerate_content().map_err(fail)?;
        }
    }
    doc.save_to_file(out).map_err(|e| AppError::Other(format!("could not save the PDF: {e}")))?;
    Ok(())
}

/// Adds page numbers, header/footer, a diagonal text watermark and/or a signature image,
/// writing a new PDF to `out`. Blocking.
fn stamp(input: &Path, out: &Path, spec: &StampSpec) -> AppResult<()> {
    use super::pdf_stamp::{edge_point, needs_unicode_font, page_label, signature_box, unicode_font, Edge};
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let mut doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let fail = |e: PdfiumError| AppError::Other(format!("PDF edit failed: {e}"));
    let texts = [spec.header.as_deref(), spec.footer.as_deref(), spec.watermark.as_ref().map(|w| w.text.as_str())];
    let helv = doc.fonts_mut().helvetica();
    let font = if texts.iter().flatten().any(|t| needs_unicode_font(t)) {
        let path = unicode_font().ok_or_else(|| AppError::Unsupported("no font found for this text".into()))?;
        doc.fonts_mut().load_true_type_from_file(&path, true).map_err(fail)?
    } else {
        helv
    };
    let sig = match &spec.signature {
        Some(s) => {
            crate::fs_utils::validate_input(&s.image)?;
            Some(image::open(&s.image).map_err(|e| AppError::Unsupported(format!("signature image: {e}")))?)
        }
        None => None,
    };
    let total = doc.pages().len() as usize;
    let grey = PdfColor::new(90, 90, 90, 255);
    for (i, mut page) in doc.pages().iter().enumerate() {
        let (pw, ph) = (page.width().value, page.height().value);
        let size = (pw.min(ph) / 60.0).clamp(8.0, 12.0);
        let mut put = |text: &str, edge: Edge, font: PdfFontToken| -> AppResult<()> {
            let mut obj = page.objects_mut().create_text_object(PdfPoints::ZERO, PdfPoints::ZERO, text, font, PdfPoints::new(size)).map_err(fail)?;
            obj.set_fill_color(grey).map_err(fail)?;
            let (w, h) = (obj.width().map_err(fail)?.value, obj.height().map_err(fail)?.value);
            let (x, y) = edge_point(edge, (pw, ph), (w, h));
            obj.translate(PdfPoints::new(x), PdfPoints::new(y)).map_err(fail)?;
            Ok(())
        };
        if let Some(h) = &spec.header {
            put(h, Edge::TopCenter, font)?;
        }
        if let Some(f) = &spec.footer {
            put(f, Edge::BottomLeft, font)?;
        }
        if let Some(label) = spec.page_numbers.as_ref().and_then(|p| page_label(p, i, total)) {
            put(&label, spec.page_numbers.as_ref().unwrap().position, helv)?;
        }
        if let Some(w) = &spec.watermark {
            let big = pw.min(ph) / (w.text.chars().count().max(4) as f32) * 1.3;
            let mut obj = page.objects_mut().create_text_object(PdfPoints::ZERO, PdfPoints::ZERO, &w.text, font, PdfPoints::new(big)).map_err(fail)?;
            obj.set_fill_color(PdfColor::new(120, 120, 120, (w.opacity * 255.0).round() as u8)).map_err(fail)?;
            let (tw, th) = (obj.width().map_err(fail)?.value, obj.height().map_err(fail)?.value);
            obj.translate(PdfPoints::new(-tw / 2.0), PdfPoints::new(-th / 2.0)).map_err(fail)?;
            obj.rotate_counter_clockwise_degrees(45.0).map_err(fail)?;
            obj.translate(PdfPoints::new(pw / 2.0), PdfPoints::new(ph / 2.0)).map_err(fail)?;
        }
        if let (Some(s), Some(img)) = (&spec.signature, &sig) {
            let target = if s.page == 0 { total } else { s.page as usize };
            if i + 1 == target {
                let (x, y, w, h) = signature_box(s, (pw, ph), img.height() as f32 / img.width().max(1) as f32);
                page.objects_mut()
                    .create_image_object(PdfPoints::new(x), PdfPoints::new(y), img, Some(PdfPoints::new(w)), Some(PdfPoints::new(h)))
                    .map_err(fail)?;
            }
        }
    }
    if let Some(s) = &spec.signature
        && s.page as usize > total
    {
        return Err(AppError::InvalidOptions(format!("this PDF has only {total} pages")));
    }
    doc.save_to_file(out).map_err(fail)?;
    Ok(())
}

/// True if the first pages carry real text (not only scanned pictures).
pub async fn has_text(path: &Path) -> AppResult<bool> {
    let p = path.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
        let doc = pdfium()?.load_pdf_from_file(&p, None).map_err(open_err)?;
        let mut chars = 0;
        for page in doc.pages().iter().take(5) {
            if let Ok(t) = page.text() {
                chars += t.all().chars().filter(|c| !c.is_whitespace()).count();
            }
            if chars > 30 {
                return Ok(true);
            }
        }
        Ok(chars > 30)
    })
    .await
    .map_err(|e| AppError::Other(format!("worker crashed: {e}")))?
}

/// A PDF rectangle (points, origin bottom-left) as pixel bounds in a picture of the page, with a
/// little padding so no edge of a letter is left. Pure.
pub fn rect_to_pixels(r: (f32, f32, f32, f32), page: (f32, f32), img: (u32, u32), pad: f32) -> (u32, u32, u32, u32) {
    let (left, bottom, right, top) = r;
    let (sx, sy) = (img.0 as f32 / page.0, img.1 as f32 / page.1);
    let x0 = ((left - pad) * sx).floor().clamp(0.0, img.0 as f32) as u32;
    let x1 = ((right + pad) * sx).ceil().clamp(0.0, img.0 as f32) as u32;
    let y0 = ((page.1 - top - pad) * sy).floor().clamp(0.0, img.1 as f32) as u32;
    let y1 = ((page.1 - bottom + pad) * sy).ceil().clamp(0.0, img.1 as f32) as u32;
    (x0, y0, x1, y1)
}

/// Redaction that cannot be undone: every page with a match is replaced by a picture of itself
/// with black boxes over the matches (the text, and anything hidden under it, is gone).
/// Pages without matches are copied unchanged. Returns how many matches were blacked out. Blocking.
fn redact(input: &Path, out: &Path, terms: &[String], dpi: u32) -> AppResult<usize> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let pdfium = pdfium()?;
    let src = pdfium.load_pdf_from_file(input, None).map_err(open_err)?;
    let mut dst = pdfium.create_new_pdf().map_err(|e| AppError::Other(e.to_string()))?;
    let fail = |e: PdfiumError| AppError::Other(format!("redaction failed: {e}"));
    let terms: Vec<&str> = terms.iter().map(|t| t.trim()).filter(|t| !t.is_empty()).collect();
    let opts = PdfSearchOptions::new();
    let mut total = 0;
    for (i, page) in src.pages().iter().enumerate() {
        let mut rects = Vec::new();
        if let Ok(text) = page.text() {
            for t in &terms {
                if let Ok(search) = text.search(t, &opts) {
                    for hit in search.iter(PdfSearchDirection::SearchForward) {
                        total += 1;
                        for seg in hit.iter() {
                            let b = seg.bounds();
                            rects.push((b.left().value, b.bottom().value, b.right().value, b.top().value));
                        }
                    }
                }
            }
        }
        let at = dst.pages().len();
        if rects.is_empty() {
            dst.pages_mut().copy_page_from_document(&src, i as _, at).map_err(fail)?;
            continue;
        }
        let (pw, ph) = (page.width().value, page.height().value);
        let cfg = PdfRenderConfig::new().set_target_width((pw * dpi as f32 / 72.0).round() as i32).render_form_data(true);
        let mut img = page.render_with_config(&cfg).and_then(|b| b.as_image()).map_err(fail)?.to_rgb8();
        let size = (img.width(), img.height());
        for r in rects {
            let (x0, y0, x1, y1) = rect_to_pixels(r, (pw, ph), size, 1.5);
            for y in y0..y1 {
                for x in x0..x1 {
                    img.put_pixel(x, y, image::Rgb([0, 0, 0]));
                }
            }
        }
        let mut np = dst.pages_mut().create_page_at_end(PdfPagePaperSize::Custom(PdfPoints::new(pw), PdfPoints::new(ph))).map_err(fail)?;
        np.objects_mut()
            .create_image_object(PdfPoints::ZERO, PdfPoints::ZERO, &image::DynamicImage::ImageRgb8(img), Some(PdfPoints::new(pw)), Some(PdfPoints::new(ph)))
            .map_err(fail)?;
    }
    if total == 0 {
        return Err(AppError::Unsupported("none of those words were found in this PDF (a scanned PDF has no text: make it searchable first)".into()));
    }
    dst.save_to_file(out).map_err(fail)?;
    Ok(total)
}

/// Trims each page by a share of its width/height: margins = [top, right, bottom, left] in %. Blocking.
fn crop(input: &Path, out: &Path, m: [f32; 4]) -> AppResult<()> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let fail = |e: PdfiumError| AppError::Other(format!("crop failed: {e}"));
    for mut page in doc.pages().iter() {
        let b = page.boundaries().media().map_err(fail)?.bounds;
        let (l, bt, r, t) = (b.left().value, b.bottom().value, b.right().value, b.top().value);
        let (w, h) = (r - l, t - bt);
        let rect = PdfRect::new_from_values(bt + h * m[2] / 100.0, l + w * m[3] / 100.0, t - h * m[0] / 100.0, r - w * m[1] / 100.0);
        page.boundaries_mut().set_crop(rect).map_err(fail)?;
        page.boundaries_mut().set_media(rect).map_err(fail)?;
    }
    doc.save_to_file(out).map_err(fail)?;
    Ok(())
}

/// Every page's characters with their positions, for table extraction. Blocking.
fn page_glyphs(path: &Path) -> AppResult<Vec<Vec<super::pdf_tables::Glyph>>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(path, None).map_err(open_err)?;
    let mut pages = Vec::new();
    for page in doc.pages().iter() {
        let Ok(text) = page.text() else {
            pages.push(Vec::new());
            continue;
        };
        let glyphs = text
            .chars()
            .iter()
            .filter_map(|c| {
                let ch = c.unicode_char()?;
                let b = c.loose_bounds().ok()?;
                Some(super::pdf_tables::Glyph { ch, left: b.left().value, right: b.right().value, bottom: b.bottom().value, top: b.top().value })
            })
            .collect();
        pages.push(glyphs);
    }
    Ok(pages)
}

/// PDF -> sheets ("Page 1", ...) rebuilt from the text positions.
pub async fn tables(input: &Path) -> AppResult<Vec<super::sheets::Sheet>> {
    let src = input.to_path_buf();
    let pages = tauri::async_runtime::spawn_blocking(move || page_glyphs(&src)).await.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
    Ok(super::pdf_tables::to_sheets(&pages))
}

/// Pages as JPEGs (at most 2000 px wide) for PowerPoint slides. Blocking.
fn slide_images(input: &Path, progress: &dyn Fn(f32), cancelled: &dyn Fn() -> bool) -> AppResult<Vec<(Vec<u8>, u32, u32)>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let count = doc.pages().len() as usize;
    let mut out = Vec::with_capacity(count);
    for (i, page) in doc.pages().iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        let scale = (150.0 / 72.0f32).min(2000.0 / page.width().value.max(1.0));
        let image = page.render_with_config(&PdfRenderConfig::new().scale_page_by_factor(scale)).and_then(|b| b.as_image()).map_err(|e| AppError::Other(e.to_string()))?;
        let rgb = image.to_rgb8();
        let mut jpg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg, 88).encode_image(&rgb).map_err(|e| AppError::Other(e.to_string()))?;
        out.push((jpg, rgb.width(), rgb.height()));
        progress((i + 1) as f32 / count as f32);
    }
    Ok(out)
}

/// Pages as 200 DPI JPEGs in `dir` plus their text runs, for PDF/A. Blocking.
fn pdfa_pages(input: &Path, dir: &Path, progress: &dyn Fn(f32), cancelled: &dyn Fn() -> bool) -> AppResult<Vec<super::pdfa::Page>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(input, None).map_err(open_err)?;
    let count = doc.pages().len() as usize;
    let cfg = PdfRenderConfig::new().scale_page_by_factor(200.0 / 72.0);
    let mut out = Vec::with_capacity(count);
    for (i, page) in doc.pages().iter().enumerate() {
        if cancelled() {
            return Err(AppError::Cancelled);
        }
        let image = page.render_with_config(&cfg).and_then(|b| b.as_image()).map_err(|e| AppError::Other(e.to_string()))?;
        let name = format!("p{:04}.jpg", i + 1);
        let mut f = std::io::BufWriter::new(std::fs::File::create(dir.join(&name))?);
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut f, 85).encode_image(&image.to_rgb8()).map_err(|e| AppError::Other(e.to_string()))?;
        let (w, h) = (page.width().value, page.height().value);
        let glyphs: Vec<super::pdf_tables::Glyph> = page
            .text()
            .map(|t| {
                t.chars()
                    .iter()
                    .filter_map(|c| {
                        let b = c.loose_bounds().ok()?;
                        Some(super::pdf_tables::Glyph { ch: c.unicode_char()?, left: b.left().value, right: b.right().value, bottom: b.bottom().value, top: b.top().value })
                    })
                    .collect()
            })
            .unwrap_or_default();
        out.push(super::pdfa::Page { width: w, height: h, image: name, runs: super::pdf_tables::runs(&glyphs, h) });
        progress((i + 1) as f32 / count as f32);
    }
    Ok(out)
}

/// The text of a PDF (pages separated by blank lines) or of a .txt / .md file.
async fn document_text(input: &Path) -> AppResult<String> {
    let ext = input.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "txt" || ext == "md" {
        let bytes = std::fs::read(input)?;
        return Ok(String::from_utf8_lossy(&bytes).into_owned());
    }
    let src = input.to_path_buf();
    let pages = tauri::async_runtime::spawn_blocking(move || page_texts(&src)).await.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
    Ok(pages.join("\n\n"))
}

/// The text of every page, one entry per page. Blocking.
fn page_texts(path: &Path) -> AppResult<Vec<String>> {
    let _guard = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium()?.load_pdf_from_file(path, None).map_err(open_err)?;
    Ok(doc.pages().iter().map(|p| p.text().map(|t| t.all()).unwrap_or_default()).collect())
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
        PdfOptions::Compress { level, dpi: None } => vec![one(out_dir, &format!("{stem} (compressed)"), |t| qpdf::compress_args(first, *level, t)).await?],
        PdfOptions::Compress { level, dpi: Some(dpi) } => {
            // PDFium shrinks the images into a work copy, then qpdf recompresses and optimizes it.
            let work = WorkDir::new()?;
            let small = work.path().join("small.pdf");
            let (input, out, dpi) = (first.clone(), small.clone(), *dpi);
            tauri::async_runtime::spawn_blocking(move || downsample(&input, &out, dpi))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            progress(0.6);
            vec![one(out_dir, &format!("{stem} (compressed)"), |t| qpdf::compress_args(&small, *level, t)).await?]
        }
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
        PdfOptions::Fill { spec } => {
            let name = format!("{stem} (filled)");
            let tmp = TempOutput::new(out_dir, &name);
            let work = WorkDir::new()?;
            let drawn = work.path().join("drawn.pdf");
            let (input, out, spec2) = (first.clone(), drawn.clone(), spec.clone());
            tauri::async_runtime::spawn_blocking(move || fill(&input, &out, &spec2))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            fill_values(&drawn, &spec.values, work.path(), tmp.path()).await?;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::Stamp { spec } => {
            let suffix = if spec.signature.is_some() { "signed" } else if spec.watermark.is_some() && spec.page_numbers.is_none() { "watermarked" } else { "numbered" };
            let name = format!("{stem} ({suffix})");
            let tmp = TempOutput::new(out_dir, &name);
            let (input, out, spec) = (first.clone(), tmp.path().to_path_buf(), spec.clone());
            tauri::async_runtime::spawn_blocking(move || stamp(&input, &out, &spec))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::ToOffice { format, libreoffice_path } => {
            let soffice = super::docs::detect_libreoffice(libreoffice_path.as_deref()).ok_or_else(|| AppError::Unsupported(super::docs::NEEDS_LIBREOFFICE_PDF.into()))?;
            let tmp = TempOutput::new(out_dir, &stem);
            progress(0.1);
            super::docs::pdf_to_office(&soffice, first, tmp.path(), *format).await?;
            vec![tmp.persist(out_dir, &stem, format.ext())?]
        }
        PdfOptions::ToSheet { format } => {
            let sheets = tables(first).await?;
            progress(0.6);
            return super::docs::write_sheets(sheets, out_dir, &stem, *format).await.inspect(|_| progress(1.0));
        }
        PdfOptions::Summarize { .. } | PdfOptions::Translate { .. } => {
            let text = document_text(first).await?;
            progress(0.05);
            let cancelled = &cancelled;
            let (answer, name, ext) = match opts {
                PdfOptions::Summarize { length } => (super::ai_text::summarize(&text, *length, &|p| progress(0.05 + 0.95 * p), cancelled).await?, format!("{stem} (summary)"), "md"),
                PdfOptions::Translate { to } => (super::ai_text::translate(&text, to, &|p| progress(0.05 + 0.95 * p), cancelled).await?, format!("{stem} ({to})"), "txt"),
                _ => unreachable!("matched above"),
            };
            vec![write_output(out_dir, &name, ext, answer.as_bytes(), || false)?]
        }
        PdfOptions::ToPdfa => {
            let work = WorkDir::new()?;
            let (input, dir) = (first.clone(), work.path().to_path_buf());
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<f32>();
            let job = tauri::async_runtime::spawn_blocking(move || pdfa_pages(&input, &dir, &|p| {
                let _ = tx.send(p);
            }, &cancelled));
            let mut job = std::pin::pin!(job);
            let pages = loop {
                tokio::select! {
                    Some(p) = rx.recv() => progress(0.6 * p),
                    res = &mut job => break res.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??,
                }
            };
            let (typ, pdf) = (work.path().join("doc.typ"), work.path().join("doc.pdf"));
            std::fs::write(&typ, super::pdfa::typst_source(&pages))?;
            let cmd = sidecar::command("typst", &super::pdfa::typst_pdfa_args(&typ, &pdf, work.path()))?;
            sidecar::run_with_timeout(cmd, "Typst", ENGINE_TIMEOUT).await?;
            let name = format!("{stem} (PDF-A)");
            let tmp = TempOutput::new(out_dir, &name);
            std::fs::copy(&pdf, tmp.path())?;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::ToSlides => {
            let input = first.clone();
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<f32>();
            let job = tauri::async_runtime::spawn_blocking(move || slide_images(&input, &|p| {
                let _ = tx.send(p);
            }, &cancelled));
            let mut job = std::pin::pin!(job);
            let pages = loop {
                tokio::select! {
                    Some(p) = rx.recv() => progress(0.9 * p),
                    res = &mut job => break res.map_err(|e| AppError::Other(format!("worker crashed: {e}")))??,
                }
            };
            let tmp = TempOutput::new(out_dir, &stem);
            super::pptx::write(&pages, tmp.path())?;
            vec![tmp.persist(out_dir, &stem, "pptx")?]
        }
        PdfOptions::Redact { terms } => {
            let name = format!("{stem} (redacted)");
            let tmp = TempOutput::new(out_dir, &name);
            let (input, out, terms) = (first.clone(), tmp.path().to_path_buf(), terms.clone());
            tauri::async_runtime::spawn_blocking(move || redact(&input, &out, &terms, 200))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::Repair => vec![one(out_dir, &format!("{stem} (repaired)"), |t| qpdf::repair_args(first, t)).await?],
        PdfOptions::Crop { margins } => {
            let name = format!("{stem} (cropped)");
            let tmp = TempOutput::new(out_dir, &name);
            let (input, out, m) = (first.clone(), tmp.path().to_path_buf(), *margins);
            tauri::async_runtime::spawn_blocking(move || crop(&input, &out, m))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            vec![tmp.persist(out_dir, &name, "pdf")?]
        }
        PdfOptions::Compare => {
            let [a, b] = inputs else {
                return Err(AppError::InvalidOptions("choose exactly two PDFs to compare".into()));
            };
            let (pa, pb) = (a.clone(), b.clone());
            let (ta, tb) = tauri::async_runtime::spawn_blocking(move || Ok::<_, AppError>((page_texts(&pa)?, page_texts(&pb)?)))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            let html = super::pdf_compare::report(&stem_of(a), &stem_of(b), &ta, &tb);
            let name = format!("{} vs {} (comparison)", stem_of(a), stem_of(b));
            vec![write_output(out_dir, &name, "html", html.as_bytes(), || false)?]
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
        PdfOptions::Scan { languages } => {
            // 1. The photos/scans become one PDF (in order); 2. OCR adds the text layer.
            let cancelled = std::sync::Arc::new(cancelled);
            let work = WorkDir::new()?;
            let o = ImageOptions::from_json(&serde_json::json!({ "format": "pdf", "pdfMode": "combined", "quality": 85 }))?;
            let (ins, dir, c1) = (inputs.to_vec(), work.path().to_path_buf(), cancelled.clone());
            let joined = tauri::async_runtime::spawn_blocking(move || img_engine::convert_job(&ins, &dir, &o, &|_| {}, &move || c1()))
                .await
                .map_err(|e| AppError::Other(format!("worker crashed: {e}")))??;
            progress(0.2);
            let c2 = cancelled.clone();
            let outs = ocr(&joined[0], out_dir, languages, false, limits.ocr_pages, &|p| progress(0.2 + 0.8 * p), move || c2()).await?;
            progress(1.0);
            return Ok(outs);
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
