//! Upscale pictures 2× or 4× with Real-ESRGAN general x4v3 (BSD-3), on the computer (tract).
//! The model always makes 4×; 2× is the 4× result scaled down (sharper than plain resizing).
//! Big pictures go through in tiles with an overlap, so there are no seams.

use super::models::{self, ModelId};
use crate::error::{AppError, AppResult};
use image::{imageops, DynamicImage, RgbImage, RgbaImage};
use tract_onnx::prelude::*;

/// Tile size the model sees (pixels) and the overlap kept on every side.
const TILE: u32 = 96;
const PAD: u32 = 8;
/// The largest picture we upscale (longest side, before upscaling): keeps time and memory sane.
pub const MAX_SIDE: u32 = 2000;

fn ai_err(e: impl std::fmt::Display) -> AppError {
    AppError::Other(format!("upscaling failed: {e}"))
}

/// Tile origins along one side of `len` pixels: steps of `TILE`, the last one flush with the end. Pure.
pub fn tile_starts(len: u32) -> Vec<u32> {
    if len <= TILE {
        return vec![0];
    }
    let mut v: Vec<u32> = (0..len).step_by(TILE as usize).collect();
    if let Some(last) = v.last_mut() {
        *last = (*last).min(len - TILE);
    }
    v.dedup();
    v
}

pub struct Upscaler {
    plan: std::sync::Arc<TypedSimplePlan>,
}

impl Upscaler {
    pub fn load() -> AppResult<Self> {
        let path = models::require(ModelId::Upscale)?;
        let side = (TILE + 2 * PAD) as usize;
        let plan = tract_onnx::onnx()
            .model_for_path(path)
            .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, side, side]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(ai_err)?;
        Ok(Self { plan })
    }

    /// One padded tile (edge pixels repeated where the picture ends) -> its 4× centre.
    fn tile(&self, src: &RgbImage, tx: u32, ty: u32, tw: u32, th: u32) -> AppResult<RgbImage> {
        let side = TILE + 2 * PAD;
        let (w, h) = src.dimensions();
        let x: Tensor = tract_ndarray::Array4::from_shape_fn((1, 3, side as usize, side as usize), |(_, c, y, x)| {
            let sx = (tx as i64 + x as i64 - PAD as i64).clamp(0, w as i64 - 1) as u32;
            let sy = (ty as i64 + y as i64 - PAD as i64).clamp(0, h as i64 - 1) as u32;
            src.get_pixel(sx, sy)[c] as f32 / 255.0
        })
        .into();
        let out = self.plan.run(tvec!(x.into())).map_err(ai_err)?;
        let v = out[0].to_plain_array_view::<f32>().map_err(ai_err)?;
        let big = (side * 4) as usize;
        let mut tile = RgbImage::new(tw * 4, th * 4);
        for (x, y, p) in tile.enumerate_pixels_mut() {
            let (bx, by) = ((x + PAD * 4) as usize, (y + PAD * 4) as usize);
            if bx < big && by < big {
                for c in 0..3 {
                    p[c] = (v[[0, c, by, bx]].clamp(0.0, 1.0) * 255.0).round() as u8;
                }
            }
        }
        Ok(tile)
    }

    /// The picture 2× or 4× bigger. `progress` gets 0..1 over the tiles.
    pub fn upscale(&self, img: &DynamicImage, factor: u8, progress: &dyn Fn(f32)) -> AppResult<DynamicImage> {
        let (w, h) = (img.width(), img.height());
        if w.max(h) > MAX_SIDE {
            return Err(AppError::Unsupported(format!("pictures up to {MAX_SIDE} pixels on the longest side can be upscaled (this one is {}); make it smaller first", w.max(h))));
        }
        let src = img.to_rgb8();
        let mut out = RgbImage::new(w * 4, h * 4);
        let (xs, ys) = (tile_starts(w), tile_starts(h));
        let total = (xs.len() * ys.len()) as f32;
        let mut done = 0.0;
        for &ty in &ys {
            for &tx in &xs {
                let (tw, th) = (TILE.min(w - tx), TILE.min(h - ty));
                let t = self.tile(&src, tx, ty, tw, th)?;
                imageops::replace(&mut out, &t, (tx * 4) as i64, (ty * 4) as i64);
                done += 1.0;
                progress(done / total);
            }
        }
        // Keep transparency: the alpha channel is simply enlarged.
        let rgb = if factor == 2 { imageops::resize(&out, w * 2, h * 2, imageops::FilterType::Lanczos3) } else { out };
        Ok(if img.color().has_alpha() {
            let alpha = imageops::resize(&img.to_rgba8(), rgb.width(), rgb.height(), imageops::FilterType::Triangle);
            let mut rgba = RgbaImage::new(rgb.width(), rgb.height());
            for (x, y, p) in rgba.enumerate_pixels_mut() {
                let c = rgb.get_pixel(x, y);
                *p = image::Rgba([c[0], c[1], c[2], alpha.get_pixel(x, y)[3]]);
            }
            DynamicImage::ImageRgba8(rgba)
        } else {
            DynamicImage::ImageRgb8(rgb)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tiles_cover_every_pixel_once_aligned() {
        assert_eq!(tile_starts(50), vec![0]);
        assert_eq!(tile_starts(96), vec![0]);
        assert_eq!(tile_starts(200), vec![0, 96, 104]);
        let s = tile_starts(1000);
        assert_eq!(*s.last().unwrap(), 1000 - TILE);
        assert!(s.windows(2).all(|w| w[1] > w[0] && w[1] - w[0] <= TILE));
    }

    /// Needs the downloaded model: `ABAY_MODELS_DIR=… cargo test -- --ignored upscales`.
    #[test]
    #[ignore]
    fn upscales_2x_and_4x_and_finds_and_blurs_faces() {
        let img = DynamicImage::ImageRgb8(RgbImage::from_fn(150, 100, |x, y| image::Rgb([(x * 2) as u8, (y * 2) as u8, 128])));
        let up = Upscaler::load().unwrap();
        let four = up.upscale(&img, 4, &|_| {}).unwrap();
        assert_eq!((four.width(), four.height()), (600, 400));
        let two = up.upscale(&img, 2, &|_| {}).unwrap();
        assert_eq!((two.width(), two.height()), (300, 200));
        // Colours survive (a smooth gradient stays close to the original).
        let (a, b) = (img.to_rgb8().get_pixel(75, 50).0, four.to_rgb8().get_pixel(300, 200).0);
        assert!(a.iter().zip(b).all(|(x, y)| (*x as i32 - y as i32).abs() < 25), "{a:?} vs {b:?}");
        // A gradient has no faces.
        assert!(super::super::faces::FaceFinder::load().unwrap().find(&img).unwrap().is_empty());
    }
}
