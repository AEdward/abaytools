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

/// Little-endian TIFF/EXIF block with one tag: Orientation = 6 (rotate 90°).
fn exif_rotated() -> Vec<u8> {
    let mut e = b"II*\0\x08\0\0\0".to_vec();
    e.extend([1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
    e
}

fn read_exif(p: &Path) -> Option<Vec<u8>> {
    let mut d = ImageReader::open(p).unwrap().with_guessed_format().unwrap().into_decoder().unwrap();
    d.exif_metadata().unwrap()
}

#[test]
fn metadata_is_stripped_unless_kept() {
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("photo.jpg");
    let rgb = RgbImage::from_pixel(40, 20, Rgb([200, 100, 50]));
    std::fs::write(&src, jpeg_bytes_exif(&rgb, 90, Some(exif_rotated())).unwrap()).unwrap();
    let out_dir = d.path().join("out");
    std::fs::create_dir(&out_dir).unwrap();

    let o = opts(json!({ "format": "jpg" }));
    assert!(!o.keep_metadata);
    let out = convert_job(std::slice::from_ref(&src), &out_dir, &o, &|_| {}, &|| false).unwrap();
    assert_eq!(read_exif(&out[0]), None);

    for fmt in ["jpg", "png"] {
        let o = opts(json!({ "format": fmt, "keepMetadata": true }));
        let out = convert_job(std::slice::from_ref(&src), &out_dir, &o, &|_| {}, &|| false).unwrap();
        let exif = read_exif(&out[0]).expect(fmt);
        // Pixels were turned upright, so the tag must no longer ask for a rotation.
        assert_eq!(Orientation::from_exif_chunk(&exif), Some(Orientation::NoTransforms), "{fmt}");
        let back = image::open(&out[0]).unwrap();
        assert_eq!((back.width(), back.height()), (20, 40), "{fmt}");
    }
    assert_eq!(exif_to_keep(Vec::new(), true), None);
    assert!(!keeps_exif(OutFormat::Webp));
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

#[test]
fn watermark_placement_and_rename() {
    use mark::*;
    assert_eq!(place(Position::BottomRight, (1000, 500), (100, 50)), (885, 435));
    assert_eq!(place(Position::TopLeft, (1000, 500), (100, 50)), (15, 15));
    assert_eq!(place(Position::Center, (1000, 500), (100, 50)), (450, 225));
    assert_eq!(rename("holiday-{n}", "IMG_1", 4, 120), "holiday-005");
    assert_eq!(rename("{name} small", "cat", 0, 3), "cat small");
    assert_eq!(rename("a/b:c?{n}", "x", 0, 1), "a_b_c_1");
    assert_eq!(rename("...", "keep", 0, 1), "keep");
    assert!(ImageOptions::from_json(&json!({ "format": "png", "watermark": { "kind": "text", "text": "" } })).is_err());
    assert!(ImageOptions::from_json(&json!({ "format": "png", "watermark": { "kind": "text", "text": "x", "opacity": 2.0 } })).is_err());
}

#[test]
fn watermark_and_rename_in_a_batch() {
    let d = tempfile::tempdir().unwrap();
    let a = d.path().join("a.png");
    RgbaImage::from_pixel(400, 200, Rgba([0, 0, 0, 255])).save(&a).unwrap();
    let b = d.path().join("b.png");
    RgbaImage::from_pixel(400, 200, Rgba([0, 0, 0, 255])).save(&b).unwrap();
    let logo = d.path().join("logo.png");
    RgbaImage::from_pixel(10, 10, Rgba([255, 0, 0, 255])).save(&logo).unwrap();
    let out = d.path().join("out");
    std::fs::create_dir(&out).unwrap();

    let o = opts(json!({ "format": "png", "rename": "trip-{n}", "watermark": { "kind": "text", "text": "© Abay ሰላም", "size": 10, "opacity": 1.0 } }));
    let outs = convert_job(&[a.clone(), b.clone()], &out, &o, &|_| {}, &|| false).unwrap();
    let names: Vec<_> = outs.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert_eq!(names, ["trip-1.png", "trip-2.png"]);
    let img = image::open(&outs[0]).unwrap().to_rgba8();
    let bright = img.pixels().filter(|p| p[0] > 200).count();
    assert!(bright > 50, "white text drawn ({bright} px)");
    assert!(img.get_pixel(5, 5)[0] < 10, "the rest untouched");

    let o = opts(json!({ "format": "png", "watermark": { "kind": "image", "path": logo, "size": 25, "opacity": 1.0, "position": "topLeft" } }));
    let outs = convert_job(std::slice::from_ref(&a), &out, &o, &|_| {}, &|| false).unwrap();
    let img = image::open(&outs[0]).unwrap().to_rgba8();
    assert_eq!(img.get_pixel(20, 20)[0], 255, "logo in the top-left");
    assert!(img.get_pixel(390, 190)[0] < 10);
}

#[test]
fn crop_rotate_flip() {
    let img = DynamicImage::ImageRgb8(image::RgbImage::from_fn(100, 50, |x, _| image::Rgb([x as u8, 0, 0])));
    // Right half, then a quarter turn: 50 wide x 50 high becomes 50 x 50; check the pixel moved.
    let out = apply_edits(img.clone(), Some(CropBox { x: 0.5, y: 0.0, w: 0.5, h: 1.0 }), 90, false, false);
    assert_eq!((out.width(), out.height()), (50, 50));
    let out = apply_edits(img.clone(), None, 270, true, false);
    assert_eq!((out.width(), out.height()), (50, 100));
    assert_eq!(CropBox { x: 0.99, y: 0.99, w: 0.5, h: 0.5 }.pixels(100, 50), (99, 49, 1, 1), "never outside the picture");
    assert!(!CropBox { x: 0.6, y: 0.0, w: 0.6, h: 1.0 }.valid());
    assert!(ImageOptions::from_json(&json!({ "format": "png", "rotate": 45 })).is_err());
}
