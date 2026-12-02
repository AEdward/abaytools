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
    let fonts = PathBuf::from(std::env::var("WINDIR").unwrap_or(r"C:\Windows".into())).join("Fonts");
    // ffmpeg filter syntax: forward slashes, and ':' escaped.
    let esc = |p: PathBuf| p.to_string_lossy().replace('\\', "/").replace(':', r"\:");
    std::fs::write(dir.join("en.txt"), "Hello Abay Tools").unwrap();
    std::fs::write(dir.join("am.txt"), "ሰላም ኢትዮጵያ").unwrap();
    let graph = format!(
        "drawtext=fontfile='{}':textfile='{}':fontsize=72:fontcolor=black:x=60:y=80,drawtext=fontfile='{}':textfile='{}':fontsize=72:fontcolor=black:x=60:y=240",
        esc(fonts.join("arial.ttf")),
        esc(dir.join("en.txt")),
        esc(fonts.join("ebrima.ttf")),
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
