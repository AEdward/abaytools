//! Blur faces automatically: UltraFace RFB-320 (MIT) finds faces on a 320×240 copy of the picture;
//! each face is blurred strongly enough that it cannot be recognised. Runs on the computer (tract).

use super::models::{self, ModelId};
use crate::error::{AppError, AppResult};
use image::{imageops, DynamicImage, RgbaImage};
use tract_onnx::prelude::*;

const W: usize = 320;
const H: usize = 240;
/// How sure the model must be that a box is a face.
const THRESHOLD: f32 = 0.6;

fn ai_err(e: impl std::fmt::Display) -> AppError {
    AppError::Other(format!("face blurring failed: {e}"))
}

/// The model's anchor boxes for 320×240 (cx, cy, w, h as shares of the picture): 4420 of them. Pure.
pub fn priors() -> Vec<[f32; 4]> {
    let strides = [8.0f32, 16.0, 32.0, 64.0];
    let min_boxes: [&[f32]; 4] = [&[10.0, 16.0, 24.0], &[32.0, 48.0], &[64.0, 96.0], &[128.0, 192.0, 256.0]];
    let mut out = Vec::with_capacity(4420);
    for (k, s) in strides.iter().enumerate() {
        let (scale_w, scale_h) = (W as f32 / s, H as f32 / s);
        let (fw, fh) = (scale_w.ceil() as usize, scale_h.ceil() as usize);
        for j in 0..fh {
            for i in 0..fw {
                for m in min_boxes[k] {
                    let c = |v: f32| v.clamp(0.0, 1.0);
                    out.push([c((i as f32 + 0.5) / scale_w), c((j as f32 + 0.5) / scale_h), c(m / W as f32), c(m / H as f32)]);
                }
            }
        }
    }
    out
}

/// Model output -> face boxes (x0, y0, x1, y1 as shares), best first, overlaps merged. Pure.
pub fn decode(scores: &[f32], boxes: &[f32], priors: &[[f32; 4]]) -> Vec<[f32; 4]> {
    let mut found: Vec<(f32, [f32; 4])> = Vec::new();
    for (k, p) in priors.iter().enumerate() {
        let (s0, s1) = (scores[2 * k], scores[2 * k + 1]);
        let prob = 1.0 / (1.0 + (s0 - s1).exp()); // softmax of two classes, "face" one
        if prob < THRESHOLD {
            continue;
        }
        let l = &boxes[4 * k..4 * k + 4];
        let (cx, cy) = (l[0] * 0.1 * p[2] + p[0], l[1] * 0.1 * p[3] + p[1]);
        let (w, h) = ((l[2] * 0.2).exp() * p[2], (l[3] * 0.2).exp() * p[3]);
        found.push((prob, [cx - w / 2.0, cy - h / 2.0, cx + w / 2.0, cy + h / 2.0]));
    }
    found.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut keep: Vec<[f32; 4]> = Vec::new();
    for (_, b) in found {
        if keep.iter().all(|k| iou(k, &b) < 0.3) {
            keep.push(b);
        }
    }
    keep
}

fn iou(a: &[f32; 4], b: &[f32; 4]) -> f32 {
    let ix = (a[2].min(b[2]) - a[0].max(b[0])).max(0.0);
    let iy = (a[3].min(b[3]) - a[1].max(b[1])).max(0.0);
    let inter = ix * iy;
    let area = |r: &[f32; 4]| (r[2] - r[0]).max(0.0) * (r[3] - r[1]).max(0.0);
    inter / (area(a) + area(b) - inter).max(1e-6)
}

/// Blurs each box (shares of the picture), grown a little so hair and chin are covered. Pure.
pub fn blur_boxes(img: &DynamicImage, boxes: &[[f32; 4]]) -> DynamicImage {
    let mut out: RgbaImage = img.to_rgba8();
    let (w, h) = (out.width() as f32, out.height() as f32);
    for b in boxes {
        let grow = 0.15 * (b[2] - b[0]).max(b[3] - b[1]);
        let x0 = ((b[0] - grow) * w).max(0.0) as u32;
        let y0 = ((b[1] - grow) * h).max(0.0) as u32;
        let x1 = (((b[2] + grow) * w).min(w)) as u32;
        let y1 = (((b[3] + grow) * h).min(h)) as u32;
        if x1 <= x0 + 1 || y1 <= y0 + 1 {
            continue;
        }
        let patch = imageops::crop_imm(&out, x0, y0, x1 - x0, y1 - y0).to_image();
        // Strong enough to hide who it is, at any size.
        let sigma = ((x1 - x0).max(y1 - y0) as f32 / 8.0).max(6.0);
        let blurred = imageops::blur(&patch, sigma);
        imageops::replace(&mut out, &blurred, x0 as i64, y0 as i64);
    }
    DynamicImage::ImageRgba8(out)
}

pub struct FaceFinder {
    plan: std::sync::Arc<TypedSimplePlan>,
    priors: Vec<[f32; 4]>,
}

impl FaceFinder {
    pub fn load() -> AppResult<Self> {
        let path = models::require(ModelId::Faces)?;
        let plan = tract_onnx::onnx()
            .model_for_path(path)
            .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, H, W]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(ai_err)?;
        Ok(Self { plan, priors: priors() })
    }

    /// Face boxes as shares of the picture.
    pub fn find(&self, img: &DynamicImage) -> AppResult<Vec<[f32; 4]>> {
        let small = imageops::resize(&img.to_rgb8(), W as u32, H as u32, imageops::FilterType::Triangle);
        let x: Tensor = tract_ndarray::Array4::from_shape_fn((1, 3, H, W), |(_, c, y, x)| (small.get_pixel(x as u32, y as u32)[c] as f32 - 127.0) / 128.0).into();
        let out = self.plan.run(tvec!(x.into())).map_err(ai_err)?;
        let scores: Vec<f32> = out[0].to_plain_array_view::<f32>().map_err(ai_err)?.iter().copied().collect();
        let boxes: Vec<f32> = out[1].to_plain_array_view::<f32>().map_err(ai_err)?.iter().copied().collect();
        if scores.len() != self.priors.len() * 2 || boxes.len() != self.priors.len() * 4 {
            return Err(ai_err("unexpected model output"));
        }
        Ok(decode(&scores, &boxes, &self.priors))
    }

    pub fn blur(&self, img: &DynamicImage) -> AppResult<DynamicImage> {
        let faces = self.find(img)?;
        Ok(if faces.is_empty() { img.clone() } else { blur_boxes(img, &faces) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anchor_count_matches_the_model() {
        assert_eq!(priors().len(), 4420);
    }

    #[test]
    fn decode_keeps_confident_faces_and_merges_overlaps() {
        let p = vec![[0.5, 0.5, 0.2, 0.2], [0.5, 0.5, 0.2, 0.2], [0.1, 0.1, 0.1, 0.1]];
        // Two confident, identical boxes (merged into one); one unsure box (dropped).
        let scores = [-2.0, 2.0, -1.5, 2.5, 2.0, -2.0];
        let boxes = [0.0; 12];
        let faces = decode(&scores, &boxes, &p);
        assert_eq!(faces.len(), 1);
        let f = faces[0];
        assert!((f[0] - 0.4).abs() < 1e-5 && (f[2] - 0.6).abs() < 1e-5, "{f:?}");
    }

    #[test]
    fn blur_changes_only_the_face_area() {
        let img = DynamicImage::ImageRgba8(RgbaImage::from_fn(100, 100, |x, y| image::Rgba([((x * 7 + y * 13) % 256) as u8, 0, 0, 255])));
        let out = blur_boxes(&img, &[[0.4, 0.4, 0.6, 0.6]]).to_rgba8();
        let src = img.to_rgba8();
        assert_eq!(out.get_pixel(5, 5), src.get_pixel(5, 5), "outside untouched");
        assert_ne!(out.get_pixel(50, 50), src.get_pixel(50, 50), "face blurred");
    }
}

#[cfg(test)]
mod real_photo {
    /// Needs the face model and a portrait: `ABAY_MODELS_DIR=…` with lena.jpg beside the model.
    #[test]
    #[ignore]
    fn finds_the_face_in_a_portrait() {
        let dir = std::env::var("ABAY_MODELS_DIR").unwrap();
        let img = image::open(format!("{dir}/lena.jpg")).unwrap();
        let faces = super::FaceFinder::load().unwrap().find(&img).unwrap();
        eprintln!("faces: {faces:?}");
        assert_eq!(faces.len(), 1, "one face");
        let f = faces[0];
        // The face sits roughly in the middle of this portrait.
        let (cx, cy) = ((f[0] + f[2]) / 2.0, (f[1] + f[3]) / 2.0);
        assert!((0.35..0.75).contains(&cx) && (0.3..0.75).contains(&cy), "{f:?}");
        assert!(f[2] - f[0] > 0.1, "a real face size: {f:?}");
    }
}
