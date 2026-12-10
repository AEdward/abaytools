//! Real qpdf + PDFium runs on PDFs we generate. `cargo test --features integration`.
use super::*;
use crate::license::Limits;
use crate::engines::pdf_write::{write_pdf, PdfPage};
use serde_json::json;

/// A PDF whose page i is `widths[i]` px wide (so pages are tellable apart) and 100 px high.
fn sample_pdf(dir: &Path, name: &str, widths: &[u32]) -> PathBuf {
    let pages = widths
        .iter()
        .map(|&w| {
            let img = image::RgbImage::from_pixel(w, 100, image::Rgb([200, 30, 30]));
            let mut jpeg = Vec::new();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 80).encode_image(&img).unwrap();
            PdfPage { jpeg, width_px: w, height_px: 100 }
        })
        .collect::<Vec<_>>();
    let p = dir.join(name);
    std::fs::write(&p, write_pdf(&pages)).unwrap();
    p
}

/// (width, height) in points of every page, as PDFium sees them (rotation applied).
fn page_sizes(path: &Path, password: Option<&str>) -> Vec<(i32, i32)> {
    let _g = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let p = pdfium().unwrap();
    let doc = p.load_pdf_from_file(path, password).unwrap();
    doc.pages().iter().map(|pg| (pg.width().value.round() as i32, pg.height().value.round() as i32)).collect()
}

fn opts(v: serde_json::Value) -> PdfOptions {
    PdfOptions::from_json(&v).unwrap()
}

async fn go(inputs: &[PathBuf], dir: &Path, v: serde_json::Value) -> AppResult<Vec<PathBuf>> {
    run(inputs, dir, &opts(v), &Limits::paid(), &|_| {}, || false).await
}

#[tokio::test]
async fn merge_split_and_count() {
    let d = tempfile::tempdir().unwrap();
    let a = sample_pdf(d.path(), "a.pdf", &[100, 200]);
    let b = sample_pdf(d.path(), "b.pdf", &[300]);
    let merged = go(&[a.clone(), b], d.path(), json!({ "op": "merge" })).await.unwrap();
    assert_eq!(merged, vec![d.path().join("a (merged).pdf")]);
    assert_eq!(page_count(&merged[0]).await.unwrap(), 3);
    // 100 px at 96 dpi = 75 pt.
    assert_eq!(page_sizes(&merged[0], None), vec![(75, 75), (150, 75), (225, 75)]);

    let parts = go(&merged, d.path(), json!({ "op": "split", "mode": { "kind": "ranges", "ranges": "1-2, 3" } })).await.unwrap();
    assert_eq!(parts.len(), 2);
    assert!(parts[0].ends_with("a (merged) (pages 1-2).pdf"));
    assert_eq!(page_count(&parts[1]).await.unwrap(), 1);
    let every = go(&merged, d.path(), json!({ "op": "split", "mode": { "kind": "every" } })).await.unwrap();
    assert_eq!(every.len(), 3);
}

#[tokio::test]
async fn reorder_delete_rotate() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_pdf(d.path(), "doc.pdf", &[100, 200, 300]);
    // Keep page 3 then page 1 (delete 2); turn the new first page 90°.
    let out = go(&[src], d.path(), json!({ "op": "pages", "pages": [{ "page": 3, "rotate": 90 }, { "page": 1, "rotate": 0 }] })).await.unwrap();
    assert_eq!(page_sizes(&out[0], None), vec![(75, 225), (75, 75)], "old page 3 first and turned, old page 1 second");
}

#[tokio::test]
async fn protect_unlock_and_wrong_password() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_pdf(d.path(), "secret.pdf", &[100]);
    let locked = go(&[src], d.path(), json!({ "op": "protect", "password": "pa ss" })).await.unwrap();
    assert_eq!(page_sizes(&locked[0], Some("pa ss")).len(), 1);
    let thumbs = tauri::async_runtime::spawn_blocking({
        let p = locked[0].clone();
        move || thumbnails(&p, 120, 500)
    })
    .await
    .unwrap();
    assert!(thumbs.unwrap_err().to_string().contains("password-protected"));
    let wrong = go(&locked, d.path(), json!({ "op": "unlock", "password": "nope" })).await.unwrap_err();
    assert_eq!(wrong.to_string(), AppError::Unsupported("wrong password".into()).to_string());
    let open = go(&locked, d.path(), json!({ "op": "unlock", "password": "pa ss" })).await.unwrap();
    assert_eq!(page_sizes(&open[0], None).len(), 1);
    // No argument file with the password is left in the output folder.
    assert!(std::fs::read_dir(d.path()).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().contains("args")));
}

#[tokio::test]
async fn images_both_ways_compress_and_thumbnails() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_pdf(d.path(), "pics.pdf", &[100, 200]);
    let pngs = go(std::slice::from_ref(&src), d.path(), json!({ "op": "toImages", "format": "png", "dpi": 144 })).await.unwrap();
    assert_eq!(pngs.len(), 2);
    assert!(pngs[0].ends_with("pics p01.png"));
    // 75 pt at 144 dpi = 150 px.
    assert_eq!(image::image_dimensions(&pngs[0]).unwrap(), (150, 150));

    let back = go(&pngs, d.path(), json!({ "op": "fromImages" })).await.unwrap();
    assert_eq!(page_count(&back[0]).await.unwrap(), 2);

    let small = go(std::slice::from_ref(&src), d.path(), json!({ "op": "compress", "level": "low" })).await.unwrap();
    assert_eq!(page_count(&small[0]).await.unwrap(), 2);

    let thumbs = tauri::async_runtime::spawn_blocking(move || thumbnails(&src, 120, 500)).await.unwrap().unwrap();
    assert_eq!(thumbs.len(), 2);
    assert!(thumbs[0].starts_with("data:image/jpeg;base64,"));
}

#[tokio::test]
async fn not_a_pdf() {
    let d = tempfile::tempdir().unwrap();
    let junk = d.path().join("junk.pdf");
    std::fs::write(&junk, b"hello").unwrap();
    let e = go(&[junk], d.path(), json!({ "op": "split", "mode": { "kind": "every" } })).await.unwrap_err();
    assert!(matches!(e, AppError::Unsupported(_)), "{e}");
}

/// A white image with an English line (Arial) and an Amharic line (Ebrima, which has Ge'ez).
/// Drawn by ffmpeg so no fixture files or fonts need to be committed.
async fn text_image(dir: &Path) -> PathBuf {
    // Windows: Arial + Ebrima. Linux: DejaVu + Abyssinica SIL (the CI installs both).
    let fonts = PathBuf::from(std::env::var("WINDIR").unwrap_or(r"C:\Windows".into())).join("Fonts");
    let latin = if cfg!(windows) { fonts.join("arial.ttf") } else { PathBuf::from("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf") };
    let ethiopic = if cfg!(windows) { fonts.join("ebrima.ttf") } else { crate::engines::pdf_stamp::unicode_font().expect("an Ethiopic font (fonts-sil-abyssinica)") };
    // ffmpeg filter syntax: forward slashes, and ':' escaped.
    let esc = |p: PathBuf| p.to_string_lossy().replace('\\', "/").replace(':', r"\:");
    std::fs::write(dir.join("en.txt"), "Hello Abay Tools").unwrap();
    std::fs::write(dir.join("am.txt"), "ሰላም ኢትዮጵያ").unwrap();
    let graph = format!(
        "drawtext=fontfile='{}':textfile='{}':fontsize=72:fontcolor=black:x=60:y=80,drawtext=fontfile='{}':textfile='{}':fontsize=72:fontcolor=black:x=60:y=240",
        esc(latin),
        esc(dir.join("en.txt")),
        esc(ethiopic),
        esc(dir.join("am.txt")),
    );
    let out = dir.join("scan.png");
    let args: Vec<String> = ["-hide_banner", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=white:s=1400x400", "-frames:v", "1", "-vf"]
        .iter()
        .map(|s| s.to_string())
        .chain([graph, out.to_string_lossy().into_owned()])
        .collect();
    sidecar::run_capture("ffmpeg", &args).await.unwrap();
    out
}

/// Spec done-condition: Amharic OCR produces searchable text. Image and PDF input both work.
#[tokio::test]
async fn ocr_english_and_amharic() {
    let d = tempfile::tempdir().unwrap();
    let scan = text_image(d.path()).await;
    let outs = go(std::slice::from_ref(&scan), d.path(), json!({ "op": "ocr", "languages": ["eng", "amh"], "alsoText": true })).await.unwrap();
    assert_eq!(outs[0], d.path().join("scan (searchable).pdf"));
    let text = std::fs::read_to_string(&outs[1]).unwrap();
    assert!(text.contains("Hello") && text.contains("Abay"), "English missing: {text}");
    assert!(text.contains("ሰላም"), "Amharic missing: {text}");

    // From a scanned PDF: the text layer is searchable in the output PDF.
    let pdf = go(std::slice::from_ref(&scan), d.path(), json!({ "op": "fromImages" })).await.unwrap();
    let ocred = go(&pdf, d.path(), json!({ "op": "ocr", "languages": ["eng", "amh"] })).await.unwrap();
    let _g = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium().unwrap().load_pdf_from_file(&ocred[0], None).unwrap();
    let page_text = doc.pages().get(0).unwrap().text().unwrap().all();
    assert!(page_text.contains("Hello"), "no text layer: {page_text}");
    assert!(page_text.contains("ሰላም"), "no Amharic in text layer: {page_text}");
}

/// All text PDFium extracts from each page.
fn page_texts(path: &Path) -> Vec<String> {
    let _g = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium().unwrap().load_pdf_from_file(path, None).unwrap();
    // PDFium reports spaces in added text as no-break spaces.
    doc.pages().iter().map(|pg| pg.text().map(|t| t.all()).unwrap_or_default().replace('\u{a0}', " ")).collect()
}

#[tokio::test]
async fn page_numbers_header_watermark_and_signature() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_pdf(d.path(), "doc.pdf", &[600, 600, 600]);
    let out = go(std::slice::from_ref(&src), d.path(), json!({ "op": "stamp", "spec": {
        "pageNumbers": { "format": "Page {n} of {total}", "skipFirst": true },
        "header": "Annual report ሪፖርት",
        "watermark": { "text": "DRAFT", "opacity": 0.2 }
    } })).await.unwrap();
    assert!(out[0].file_name().unwrap().to_string_lossy().contains("(numbered)"));
    let texts = page_texts(&out[0]);
    assert_eq!(texts.len(), 3);
    assert!(!texts[0].contains("Page"), "cover has no number: {:?}", texts[0]);
    assert!(texts[1].contains("Page 1 of 2") && texts[2].contains("Page 2 of 2"), "{texts:?}");
    assert!(texts.iter().all(|t| t.contains("DRAFT") && t.contains("Annual report")), "{texts:?}");
    assert!(texts[0].contains("ሪፖርት"), "Amharic header kept as text: {:?}", texts[0]);
    assert_eq!(page_sizes(&out[0], None).len(), 3);

    let sig = d.path().join("sig.png");
    image::RgbaImage::from_pixel(200, 80, image::Rgba([0, 0, 200, 255])).save(&sig).unwrap();
    let signed = go(std::slice::from_ref(&src), d.path(), json!({ "op": "stamp", "spec": { "signature": { "image": sig, "x": 0.5, "y": 0.5, "width": 0.3 } } })).await.unwrap();
    assert!(signed[0].file_name().unwrap().to_string_lossy().contains("(signed)"));
    let _g = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium().unwrap().load_pdf_from_file(&signed[0], None).unwrap();
    let images = |i: usize| doc.pages().get(i as i32).unwrap().objects().iter().filter(|o| o.as_image_object().is_some()).count();
    assert_eq!((images(0), images(2)), (1, 2), "signature only on the last page");
}

#[test]
fn downsample_math() {
    assert_eq!(downsample_width(2400, 600.0, 100), Some(833), "288 DPI -> 100 DPI");
    assert_eq!(downsample_width(900, 600.0, 100), None, "already close to 100 DPI");
    assert_eq!(downsample_width(100, 0.0, 100), None);
}

#[tokio::test]
async fn compress_with_dpi_shrinks_images_and_keeps_pages() {
    let d = tempfile::tempdir().unwrap();
    // One noisy 2400x1600 photo shown at 96 DPI (the writer's page size): 50 DPI halves each side.
    let img = image::RgbImage::from_fn(2400, 1600, |x, y| image::Rgb([(x * 7 % 251) as u8, (y * 13 % 241) as u8, ((x ^ y) % 239) as u8]));
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 92).encode_image(&img).unwrap();
    let src = d.path().join("photo.pdf");
    std::fs::write(&src, write_pdf(&[PdfPage { jpeg, width_px: 2400, height_px: 1600 }])).unwrap();
    let plain = go(std::slice::from_ref(&src), d.path(), json!({ "op": "compress", "level": "medium" })).await.unwrap();
    let strong = go(std::slice::from_ref(&src), d.path(), json!({ "op": "compress", "level": "medium", "dpi": 50 })).await.unwrap();
    let size = |p: &Path| std::fs::metadata(p).unwrap().len();
    assert!(size(&strong[0]) * 2 < size(&plain[0]), "{} vs {}", size(&strong[0]), size(&plain[0]));
    assert_eq!(page_sizes(&strong[0], None), page_sizes(&src, None), "page size unchanged");
    assert!(PdfOptions::from_json(&json!({ "op": "compress", "level": "low", "dpi": 20 })).is_err());
}

#[tokio::test]
async fn fill_form_fields_and_add_text() {
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("form.pdf");
    std::fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/form.pdf"), &src).unwrap();
    let fields = form_fields(&src).await.unwrap();
    let kinds: Vec<(&str, &str)> = fields.iter().map(|f| (f.name.as_str(), f.kind.as_str())).collect();
    assert_eq!(kinds, [("full_name", "text"), ("agree", "checkbox"), ("plan", "radio"), ("country", "choice")]);
    let plan = fields.iter().find(|f| f.name == "plan").unwrap();
    assert_eq!(plan.options.len(), 2, "{:?}", plan.options);
    let pro = plan.options[1].clone();
    assert_eq!(fields.iter().find(|f| f.name == "country").unwrap().options, ["Ethiopia", "Kenya", "Other"]);

    let out = go(std::slice::from_ref(&src), d.path(), json!({ "op": "fill", "spec": {
        "values": { "full_name": "Abebe Kebede", "agree": "true", "plan": pro },
        "texts": [{ "page": 1, "x": 0.1, "y": 0.5, "text": "Approved ሰላም\nsecond line", "size": 14, "color": "#0e4c92" }]
    } })).await.unwrap();
    assert!(out[0].file_name().unwrap().to_string_lossy().contains("(filled)"));
    let after = form_fields(&out[0]).await.unwrap();
    let get = |n: &str| after.iter().find(|f| f.name == n).unwrap().value.clone();
    assert_eq!(get("full_name").as_deref(), Some("Abebe Kebede"));
    assert_eq!(get("agree").as_deref(), Some("true"));
    assert_eq!(get("plan"), Some(pro));
    let text = page_texts(&out[0]).join(" ");
    assert!(text.contains("Approved") && text.contains("ሰላም") && text.contains("second line"), "{text}");
    assert!(go(std::slice::from_ref(&src), d.path(), json!({ "op": "fill", "spec": { "texts": [{ "page": 9, "x": 0.1, "y": 0.1, "text": "x" }] } })).await.is_err());
}

/// A small PDF with real text on every page (made with the stamp tool).
async fn text_pdf(dir: &Path, name: &str, header: &str) -> PathBuf {
    let src = sample_pdf(dir, name, &[600, 600]);
    let out = go(std::slice::from_ref(&src), dir, json!({ "op": "stamp", "spec": { "header": header } })).await.unwrap();
    let named = dir.join(format!("text-{name}"));
    std::fs::rename(&out[0], &named).unwrap();
    named
}

#[tokio::test]
async fn redact_removes_the_words_for_good() {
    let d = tempfile::tempdir().unwrap();
    let src = text_pdf(d.path(), "letter.pdf", "Customer Jane Smith account 4471").await;
    let out = go(std::slice::from_ref(&src), d.path(), json!({ "op": "redact", "terms": ["Jane Smith", "4471"] })).await.unwrap();
    assert!(out[0].file_name().unwrap().to_string_lossy().contains("(redacted)"));
    let texts = page_texts(&out[0]).join(" ");
    assert!(!texts.contains("Jane") && !texts.contains("4471"), "redacted text must be gone: {texts}");
    assert_eq!(page_sizes(&out[0], None).len(), 2, "same number of pages");
    let none = go(std::slice::from_ref(&src), d.path(), json!({ "op": "redact", "terms": ["Nobody here"] })).await;
    assert!(none.unwrap_err().to_string().contains("none of those words"));
}

#[tokio::test]
async fn crop_repair_and_compare() {
    let d = tempfile::tempdir().unwrap();
    let a = text_pdf(d.path(), "v1.pdf", "Price is 100 birr").await;
    let b = text_pdf(d.path(), "v2.pdf", "Price is 120 birr").await;

    let before = page_sizes(&a, None);
    let cropped = go(std::slice::from_ref(&a), d.path(), json!({ "op": "crop", "margins": [10, 10, 10, 10] })).await.unwrap();
    let after = page_sizes(&cropped[0], None);
    assert!((after[0].0 as f32 - before[0].0 as f32 * 0.8).abs() <= 2.0, "{before:?} -> {after:?}");

    let repaired = go(std::slice::from_ref(&a), d.path(), json!({ "op": "repair" })).await.unwrap();
    assert!(repaired[0].file_name().unwrap().to_string_lossy().contains("(repaired)"));
    assert_eq!(page_sizes(&repaired[0], None).len(), 2);

    let report = go(&[a.clone(), b.clone()], d.path(), json!({ "op": "compare" })).await.unwrap();
    let html = std::fs::read_to_string(&report[0]).unwrap();
    assert!(report[0].extension().unwrap() == "html");
    assert!(html.contains("− Price is 100 birr") && html.contains("+ Price is 120 birr"), "{html}");
    assert!(go(std::slice::from_ref(&a), d.path(), json!({ "op": "compare" })).await.is_err(), "needs two files");
}

#[tokio::test]
async fn pdf_to_word_needs_text_and_uses_libreoffice() {
    let d = tempfile::tempdir().unwrap();
    let scan = sample_pdf(d.path(), "scan.pdf", &[600]);
    assert!(!has_text(&scan).await.unwrap(), "pictures only");
    let Some(_) = super::super::docs::detect_libreoffice(None) else {
        eprintln!("LibreOffice not installed: skipping the conversion itself");
        return;
    };
    let err = go(std::slice::from_ref(&scan), d.path(), json!({ "op": "toOffice", "format": "docx" })).await.unwrap_err().to_string();
    assert!(err.contains("scan"), "{err}");
    let src = text_pdf(d.path(), "report.pdf", "Quarterly report Abay").await;
    let out = go(std::slice::from_ref(&src), d.path(), json!({ "op": "toOffice", "format": "docx" })).await.unwrap();
    assert_eq!(out[0].extension().unwrap(), "docx");
    let bytes = std::fs::read(&out[0]).unwrap();
    assert!(bytes.starts_with(b"PK"), "a real .docx (zip)");
}

#[tokio::test]
async fn scan_photos_to_one_searchable_pdf() {
    let d = tempfile::tempdir().unwrap();
    let page1 = text_image(d.path()).await;
    let page2 = d.path().join("page2.png");
    std::fs::copy(&page1, &page2).unwrap();
    let out = go(&[page1.clone(), page2], d.path(), json!({ "op": "scan", "languages": ["eng"] })).await.unwrap();
    assert_eq!(out.len(), 1);
    assert_eq!(page_sizes(&out[0], None).len(), 2, "both photos, in order");
    let text = page_texts(&out[0]).join(" ");
    assert!(text.contains("Hello"), "searchable: {text}");
}

#[tokio::test]
async fn pdf_to_markdown() {
    if super::super::docs::detect_libreoffice(None).is_none() {
        eprintln!("LibreOffice not installed: skipping");
        return;
    }
    let d = tempfile::tempdir().unwrap();
    let src = text_pdf(d.path(), "notes.pdf", "Meeting notes Abay").await;
    let out = go(std::slice::from_ref(&src), d.path(), json!({ "op": "toOffice", "format": "md" })).await.unwrap();
    assert_eq!(out[0].extension().unwrap(), "md");
    let md = std::fs::read_to_string(&out[0]).unwrap();
    assert!(md.contains("Meeting notes Abay"), "{md}");
}

/// A one-page PDF with a small price table, made by the bundled Typst.
async fn table_pdf(dir: &Path) -> PathBuf {
    let typ = dir.join("t.typ");
    std::fs::write(&typ, "#set page(width: 300pt, height: 200pt)\n#table(columns: 3, stroke: none, [Item], [Qty], [Price], [Tea], [2], [12.50], [Coffee beans], [1], [1,250.00])\n").unwrap();
    let pdf = dir.join("prices.pdf");
    let cmd = sidecar::command("typst", &crate::engines::docs::typst_args(&typ, &pdf, dir)).unwrap();
    sidecar::run_with_timeout(cmd, "Typst", ENGINE_TIMEOUT).await.unwrap();
    pdf
}

#[tokio::test]
async fn pdf_to_excel_powerpoint_and_pdfa() {
    let d = tempfile::tempdir().unwrap();
    let pdf = table_pdf(d.path()).await;

    let x = go(std::slice::from_ref(&pdf), d.path(), json!({ "op": "toSheet", "format": "xlsx" })).await.unwrap();
    let sheets = crate::engines::sheets::read(&x[0]).unwrap();
    use crate::engines::sheets::Cell;
    let rows = &sheets[0].rows;
    assert_eq!(rows[0], [Cell::Text("Item".into()), Cell::Text("Qty".into()), Cell::Text("Price".into())], "{rows:?}");
    assert_eq!(rows[2], [Cell::Text("Coffee beans".into()), Cell::Number(1.0), Cell::Number(1250.0)], "{rows:?}");

    let p = go(std::slice::from_ref(&pdf), d.path(), json!({ "op": "toSlides" })).await.unwrap();
    assert!(p[0].ends_with("prices.pptx"));
    let z = zip::ZipArchive::new(std::fs::File::open(&p[0]).unwrap()).unwrap();
    assert!(z.file_names().any(|n| n.is_ok_and(|n| n == "ppt/slides/slide1.xml")));

    let a = go(std::slice::from_ref(&pdf), d.path(), json!({ "op": "toPdfa" })).await.unwrap();
    assert!(a[0].ends_with("prices (PDF-A).pdf"));
    let bytes = std::fs::read(&a[0]).unwrap();
    assert!(String::from_utf8_lossy(&bytes).contains("pdfaid:part"), "PDF/A metadata");
    let text = page_texts(&a[0]).concat();
    assert!(text.contains("Coffee") && text.contains("1,250.00"), "text kept: {text}");
}

#[tokio::test]
async fn edit_adds_shapes_and_pictures() {
    let d = tempfile::tempdir().unwrap();
    let pdf = sample_pdf(d.path(), "a.pdf", &[400]);
    let logo = d.path().join("logo.png");
    image::RgbaImage::from_pixel(20, 10, image::Rgba([0, 0, 255, 255])).save(&logo).unwrap();
    let out = go(std::slice::from_ref(&pdf), d.path(), json!({ "op": "fill", "spec": {
        "shapes": [{ "page": 1, "kind": "rect", "x": 0.1, "y": 0.1, "w": 0.3, "h": 0.3, "filled": true, "color": "#00ff00" },
                   { "page": 1, "kind": "highlight", "x": 0.5, "y": 0.5, "w": 0.4, "h": 0.2 }],
        "images": [{ "page": 1, "x": 0.6, "y": 0.1, "width": 0.2, "path": logo }]
    } })).await.unwrap();
    // Render and look: the green box and the blue picture are there.
    let _g = PDFIUM.lock().unwrap_or_else(|p| p.into_inner());
    let doc = pdfium().unwrap().load_pdf_from_file(&out[0], None).unwrap();
    let img = doc.pages().get(0).unwrap().render_with_config(&PdfRenderConfig::new().set_target_width(400)).unwrap().as_image().unwrap().to_rgb8();
    let (w, h) = (img.width() as f32, img.height() as f32);
    let px = |fx: f32, fy: f32| *img.get_pixel((w * fx) as u32, (h * fy) as u32);
    assert!(px(0.25, 0.25)[1] > 200 && px(0.25, 0.25)[0] < 80, "green box: {:?}", px(0.25, 0.25));
    assert!(px(0.7, 0.15)[2] > 200 && px(0.7, 0.15)[0] < 80, "blue picture: {:?}", px(0.7, 0.15));
    let _ = (pdf, h);
}
