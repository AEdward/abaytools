use super::*;
use image::{Rgba, RgbaImage};
use serde_json::json;

fn opts(v: serde_json::Value) -> ImageOptions {
    ImageOptions::from_json(&v).unwrap()
}

// ---- option -> operation mapping (pure) ----

#[test]
fn options_parse_with_defaults() {
    let o = opts(json!({ "format": "webp" }));
    assert_eq!(o.quality, 85);
    assert_eq!(o.resize, Resize::None);
    assert!(o.auto_orient);
    assert!(!o.combines_inputs());
    let o = opts(json!({ "format": "pdf", "pdfMode": "combined", "resize": { "mode": "max", "width": 1600 } }));
    assert!(o.combines_inputs());
    assert_eq!(o.resize, Resize::Max { width: Some(1600), height: None });
}

#[test]
fn invalid_options_are_rejected() {
    for bad in [
        json!({ "format": "gifx" }),
        json!({ "format": "jpg", "quality": 0 }),
        json!({ "format": "jpg", "quality": 101 }),
        json!({ "format": "jpg", "resize": { "mode": "max" } }),
        json!({ "format": "jpg", "resize": { "mode": "exact", "width": 0, "height": 10, "fit": "cover" } }),
        json!({ "format": "jpg", "resize": { "mode": "percent", "percent": 0 } }),
        json!({ "format": "jpg", "background": "red" }),
    ] {
        assert!(ImageOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn resize_none_and_percent() {
    assert_eq!(plan_resize(&Resize::None, 400, 300, OutFormat::Png), ResizeOp::Keep);
    assert_eq!(plan_resize(&Resize::Percent { percent: 50.0 }, 400, 300, OutFormat::Png), ResizeOp::Exact(200, 150));
    assert_eq!(plan_resize(&Resize::Percent { percent: 100.0 }, 400, 300, OutFormat::Png), ResizeOp::Keep);
    assert_eq!(plan_resize(&Resize::Percent { percent: 1.0 }, 10, 10, OutFormat::Png), ResizeOp::Exact(1, 1));
}

#[test]
fn resize_max_never_upscales() {
    let max = Resize::Max { width: Some(1600), height: Some(1600) };
    assert_eq!(plan_resize(&max, 800, 600, OutFormat::Jpg), ResizeOp::Keep);
    let op = plan_resize(&max, 4000, 3000, OutFormat::Jpg);
    assert_eq!(op, ResizeOp::Fit(1600, 1600));
    assert_eq!(result_size(op, 4000, 3000), (1600, 1200));
    let only_h = Resize::Max { width: None, height: Some(500) };
    assert_eq!(result_size(plan_resize(&only_h, 4000, 1000, OutFormat::Jpg), 4000, 1000), (2000, 500));
}

#[test]
fn resize_exact_fit_modes() {
    let ex = |fit| Resize::Exact { width: 100, height: 100, fit };
    assert_eq!(plan_resize(&ex(Fit::Stretch), 400, 200, OutFormat::Png), ResizeOp::Exact(100, 100));
    assert_eq!(plan_resize(&ex(Fit::Contain), 400, 200, OutFormat::Png), ResizeOp::Fit(100, 100));
    assert_eq!(result_size(ResizeOp::Fit(100, 100), 400, 200), (100, 50));
    assert_eq!(plan_resize(&ex(Fit::Cover), 400, 200, OutFormat::Png), ResizeOp::Fill(100, 100));
}

#[test]
fn ico_is_capped_at_256() {
    assert_eq!(plan_resize(&Resize::None, 1024, 512, OutFormat::Ico), ResizeOp::Fit(256, 256));
    assert_eq!(result_size(ResizeOp::Fit(256, 256), 1024, 512), (256, 128));
    assert_eq!(plan_resize(&Resize::None, 64, 64, OutFormat::Ico), ResizeOp::Keep);
}

#[test]
fn hex_colors() {
    assert_eq!(parse_hex_color("#ff8000").unwrap(), [255, 128, 0]);
    assert!(parse_hex_color("#fff").is_err());
}

#[test]
fn flatten_blends_over_background() {
    let mut img = RgbaImage::new(2, 1);
    img.put_pixel(0, 0, Rgba([0, 0, 0, 0])); // fully transparent -> background
    img.put_pixel(1, 0, Rgba([0, 0, 0, 255])); // opaque black stays black
    let out = flatten(&DynamicImage::ImageRgba8(img), [255, 255, 255]);
    assert_eq!(out.get_pixel(0, 0).0, [255, 255, 255]);
    assert_eq!(out.get_pixel(1, 0).0, [0, 0, 0]);
}

// ---- real conversions on tiny generated images ----

fn sample_png(dir: &Path, name: &str, w: u32, h: u32) -> PathBuf {
    let img = RgbaImage::from_fn(w, h, |x, y| Rgba([(x * 10) as u8, (y * 10) as u8, 128, if x == 0 { 0 } else { 255 }]));
    let p = dir.join(name);
    img.save(&p).unwrap();
    p
}

#[test]
fn converts_to_every_format() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_png(d.path(), "src.png", 40, 20);
    let out_dir = d.path().join("out");
    std::fs::create_dir(&out_dir).unwrap();
    for fmt in ["jpg", "png", "webp", "avif", "bmp", "tiff", "ico", "pdf"] {
        let o = opts(json!({ "format": fmt, "quality": 70, "resize": { "mode": "percent", "percent": 50 } }));
        let outs = convert_job(std::slice::from_ref(&src), &out_dir, &o, &|_| {}, &|| false).unwrap();
        assert_eq!(outs.len(), 1);
        assert_eq!(outs[0].extension().unwrap(), fmt);
        let bytes = std::fs::read(&outs[0]).unwrap();
        assert!(!bytes.is_empty(), "{fmt}");
        // Formats the image crate can read back must have the resized size.
        if !matches!(fmt, "avif" | "pdf") {
            let back = image::load_from_memory(&bytes).unwrap();
            assert_eq!((back.width(), back.height()), (20, 10), "{fmt}");
        }
    }
}

#[test]
fn batch_progress_and_combined_pdf() {
    let d = tempfile::tempdir().unwrap();
    let a = sample_png(d.path(), "a.png", 10, 10);
    let b = sample_png(d.path(), "b.png", 20, 10);
    let seen = std::cell::RefCell::new(Vec::new());
    let o = opts(json!({ "format": "pdf", "pdfMode": "combined" }));
    let outs = convert_job(&[a, b], d.path(), &o, &|p| seen.borrow_mut().push(p), &|| false).unwrap();
    assert_eq!(outs, vec![d.path().join("a.pdf")]);
    assert!(String::from_utf8_lossy(&std::fs::read(&outs[0]).unwrap()).contains("/Count 2"));
    assert_eq!(*seen.borrow().last().unwrap(), 1.0);
}

#[test]
fn cancelled_and_damaged_inputs() {
    let d = tempfile::tempdir().unwrap();
    let a = sample_png(d.path(), "a.png", 4, 4);
    let o = opts(json!({ "format": "jpg" }));
    assert!(matches!(convert_job(&[a], d.path(), &o, &|_| {}, &|| true), Err(AppError::Cancelled)));
    let junk = d.path().join("junk.png");
    std::fs::write(&junk, b"not an image").unwrap();
    assert!(matches!(convert_job(&[junk], d.path(), &o, &|_| {}, &|| false), Err(AppError::Unsupported(_))));
}

/// AVIF input goes through the ffmpeg sidecar. Make one with our own encoder, then read it back.
#[cfg(feature = "integration")]
#[test]
fn avif_input_via_ffmpeg() {
    let d = tempfile::tempdir().unwrap();
    let src = sample_png(d.path(), "src.png", 40, 20);
    let avif = convert_job(&[src], d.path(), &opts(json!({ "format": "avif" })), &|_| {}, &|| false).unwrap();
    let outs = convert_job(&avif, d.path(), &opts(json!({ "format": "png" })), &|_| {}, &|| false).unwrap();
    let back = image::open(&outs[0]).unwrap();
    assert_eq!((back.width(), back.height()), (40, 20));
    assert_eq!(outs[0], d.path().join("src (1).png"), "never overwrites the original PNG");
}
