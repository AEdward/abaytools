//! Remove image background: the U²-Netp model (Apache-2.0, via rembg; the small U²-Net: the
//! full-size models took over a minute per photo in tract) finds the main
//! subject; its mask becomes the alpha channel. Runs in pure Rust (tract), on the CPU.

use super::models::{self, ModelId};
use crate::error::{AppError, AppResult};
use image::{imageops::FilterType, DynamicImage, GrayImage, Luma, RgbaImage};
use tract_onnx::prelude::*;

/// The model looks at a 320×320 copy of the picture.
const SIDE: u32 = 320;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];

type Plan = std::sync::Arc<TypedSimplePlan>;

pub struct Cutter {
    plan: Plan,
}

fn ai_err(e: impl std::fmt::Display) -> AppError {
    AppError::Other(format!("background removal failed: {e}"))
}

impl Cutter {
    /// Loads the downloaded model (a few seconds; load once per batch).
    pub fn load() -> AppResult<Self> {
        let path = models::require(ModelId::Background)?;
        let plan = tract_onnx::onnx()
            .model_for_path(path)
            .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, SIDE as usize, SIDE as usize]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(ai_err)?;
        Ok(Self { plan })
    }

    /// The subject's mask at the image's own size (255 = keep).
    pub fn mask(&self, img: &DynamicImage) -> AppResult<GrayImage> {
        let input = to_tensor(img);
        let out = self.plan.run(tvec!(input.into())).map_err(ai_err)?;
        let view = out[0].to_plain_array_view::<f32>().map_err(ai_err)?;
        let raw: Vec<f32> = view.iter().copied().collect();
        if raw.len() != (SIDE * SIDE) as usize {
            return Err(ai_err("unexpected model output"));
        }
        let small = to_mask(&raw);
        Ok(image::imageops::resize(&small, img.width(), img.height(), FilterType::Triangle))
    }

    /// The picture with its background made transparent.
    pub fn cut(&self, img: &DynamicImage) -> AppResult<DynamicImage> {
        Ok(DynamicImage::ImageRgba8(apply_mask(img, &self.mask(img)?)))
    }
}

/// 1×3×320×320, scaled like rembg: divide by the brightest value, then ImageNet mean/std.
fn to_tensor(img: &DynamicImage) -> Tensor {
    let small = image::imageops::resize(&img.to_rgb8(), SIDE, SIDE, FilterType::Triangle);
    let max = small.pixels().flat_map(|p| p.0).max().unwrap_or(1).max(1) as f32;
    let n = SIDE as usize;
    tract_ndarray::Array4::from_shape_fn((1, 3, n, n), |(_, c, y, x)| {
        (small.get_pixel(x as u32, y as u32)[c] as f32 / max - MEAN[c]) / STD[c]
    })
    .into()
}

/// Model output -> 0..255, stretched so the weakest value is 0 and the strongest 255. Pure.
pub fn to_mask(raw: &[f32]) -> GrayImage {
    let (lo, hi) = raw.iter().fold((f32::MAX, f32::MIN), |(lo, hi), &v| (lo.min(v), hi.max(v)));
    let span = (hi - lo).max(1e-6);
    GrayImage::from_fn(SIDE, SIDE, |x, y| Luma([(((raw[(y * SIDE + x) as usize] - lo) / span) * 255.0).round() as u8]))
}

/// RGBA where alpha = mask (multiplied with any alpha the picture already had). Pure.
pub fn apply_mask(img: &DynamicImage, mask: &GrayImage) -> RgbaImage {
    let mut out = img.to_rgba8();
    for (p, m) in out.pixels_mut().zip(mask.pixels()) {
        p[3] = ((p[3] as u16 * m[0] as u16) / 255) as u8;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mask_is_stretched_to_full_range() {
        let mut raw = vec![0.2f32; (SIDE * SIDE) as usize];
        raw[0] = 0.9;
        let m = to_mask(&raw);
        assert_eq!((m.get_pixel(0, 0)[0], m.get_pixel(1, 0)[0]), (255, 0));
    }

    #[test]
    fn alpha_follows_the_mask() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(2, 1, image::Rgb([10, 20, 30])));
        let mask = GrayImage::from_raw(2, 1, vec![255, 0]).unwrap();
        let out = apply_mask(&img, &mask);
        assert_eq!(out.get_pixel(0, 0).0, [10, 20, 30, 255]);
        assert_eq!(out.get_pixel(1, 0)[3], 0);
    }

    /// Needs the downloaded model: `ABAY_MODELS_DIR=<folder with u2netp.onnx> cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn cuts_a_subject_from_a_plain_background() {
        // A dark disc on white: the disc is kept, the corners go transparent.
        let img = image::RgbImage::from_fn(400, 300, |x, y| {
            let (dx, dy) = (x as f32 - 200.0, y as f32 - 150.0);
            if dx * dx + dy * dy < 90.0 * 90.0 { image::Rgb([180, 40, 40]) } else { image::Rgb([255, 255, 255]) }
        });
        let out = Cutter::load().unwrap().cut(&DynamicImage::ImageRgb8(img)).unwrap().to_rgba8();
        assert!(out.get_pixel(200, 150)[3] > 200, "centre kept");
        assert!(out.get_pixel(5, 5)[3] < 60, "corner removed");
    }
}
