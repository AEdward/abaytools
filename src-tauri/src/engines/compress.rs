//! Video Compressor: shrink to a target size or a quality level. Output is always MP4
//! (H.264 + AAC), the format every platform accepts.
//!
//! Target size: OpenH264 has no two-pass mode, so we encode at a bitrate computed from the
//! duration, measure the file, and re-encode with a corrected bitrate if it missed
//! (at most 3 encodes). If the target is too small for the resolution, we step the
//! resolution down instead of producing mush.

use super::ffmpeg::{self, H264Encoder, Level, MediaInfo};
use super::video;
use crate::error::{AppError, AppResult};
use crate::license::Limits;
use crate::fs_utils::{stem_of, TempOutput};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Mode {
    /// Final file size in megabytes (1 MB = 1,000,000 bytes, as platforms count it).
    Target { mb: f64 },
    Quality { level: Level },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressOptions {
    pub mode: Mode,
    /// Output height cap (e.g. 720). None = keep.
    #[serde(default)]
    pub max_height: Option<u32>,
    /// Frame-rate cap. None = keep.
    #[serde(default)]
    pub max_fps: Option<f64>,
    #[serde(default = "default_audio")]
    pub audio_kbps: u32,
    /// AV1: same size, sharper picture (slower to make).
    #[serde(default)]
    pub codec: super::ffmpeg::Codec,
}

fn default_audio() -> u32 {
    128
}

impl CompressOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if let Mode::Target { mb } = o.mode
            && !(mb.is_finite() && (0.5..=100_000.0).contains(&mb))
        {
            return bad("target size must be between 0.5 MB and 100 GB");
        }
        if o.max_height.is_some_and(|h| !(144..=4320).contains(&h)) {
            return bad("max resolution must be between 144p and 4320p");
        }
        if o.max_fps.is_some_and(|f| !(1.0..=120.0).contains(&f)) {
            return bad("fps cap must be between 1 and 120");
        }
        if !(32..=320).contains(&o.audio_kbps) {
            return bad("audio bitrate must be between 32 and 320 kbps");
        }
        Ok(o)
    }
}

/// What the encode will do; also shown to the user as the size estimate.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressPlan {
    pub width: u32,
    pub height: u32,
    /// Applied frame-rate cap, if the source is faster.
    pub fps: Option<f64>,
    pub video_kbps: u32,
    pub audio_kbps: u32,
    /// Encode with AV1 instead of H.264.
    #[serde(default)]
    pub av1: bool,
    pub est_bytes: u64,
    /// The source size, for "% saved".
    pub source_bytes: Option<u64>,
    /// True if the resolution was lowered to fit the target size.
    pub downscaled: bool,
}

/// Steps tried when a target size is too small for the current resolution.
const HEIGHT_STEPS: [u32; 5] = [1080, 720, 540, 480, 360];
/// Below this many bits per pixel, H.264 looks bad; step the resolution down.
const MIN_BPP: f64 = 0.04;
const MIN_VIDEO_KBPS: u32 = 80;
/// Share of the target given to audio+video; the rest is MP4 overhead and safety margin.
const TARGET_FILL: f64 = 0.96;

/// Scales to `max_h` keeping aspect, never upscaling, even dimensions.
pub fn fit_height(src: (u32, u32), max_h: Option<u32>) -> (u32, u32) {
    let (w, h) = src;
    match max_h {
        Some(t) if h > t && h > 0 => (((w as f64 * t as f64 / h as f64) / 2.0).round() as u32 * 2, t & !1),
        _ => (w & !1, h & !1),
    }
}

fn bpp(kbps: u32, size: (u32, u32), fps: f64) -> f64 {
    kbps as f64 * 1000.0 / (size.0 as f64 * size.1 as f64 * fps)
}

pub fn plan(info: &MediaInfo, o: &CompressOptions) -> AppResult<CompressPlan> {
    let v = info.video.as_ref().ok_or_else(|| AppError::Unsupported("this file has no video track".into()))?;
    let src_fps = v.fps.unwrap_or(30.0);
    let fps_cap = o.max_fps.filter(|cap| *cap < src_fps);
    let fps = fps_cap.unwrap_or(src_fps);
    let mut size = fit_height((v.width, v.height), o.max_height);
    let has_audio = info.audio.is_some();
    let mut audio = if has_audio { o.audio_kbps } else { 0 };
    let mut downscaled = false;

    let video_kbps = match o.mode {
        Mode::Quality { level } => ffmpeg::h264_kbps(level, size, fps),
        Mode::Target { mb } => {
            let dur = info.duration.ok_or_else(|| AppError::Unsupported("the length of this video is unknown, so a target size cannot be used".into()))?;
            let total = (mb * 8000.0 * TARGET_FILL / dur) as u32; // kbps for everything
            // Tight budgets: audio gives way first (but never below 48 kbps).
            if has_audio && total < audio * 4 {
                audio = (total / 4).clamp(48, audio);
            }
            let vk = total.saturating_sub(audio);
            if vk < MIN_VIDEO_KBPS {
                return Err(AppError::InvalidOptions(format!("{mb} MB is too small for a video this long; try at least {:.0} MB", ((MIN_VIDEO_KBPS + audio) as f64 * dur / 8000.0 / TARGET_FILL).ceil())));
            }
            // Never spend more than the source needs at "high" quality.
            let vk = vk.min(ffmpeg::h264_kbps(Level::High, size, fps).max(MIN_VIDEO_KBPS));
            while bpp(vk, size, fps) < MIN_BPP {
                let Some(&next) = HEIGHT_STEPS.iter().find(|&&h| h < size.1) else { break };
                size = fit_height((v.width, v.height), Some(next));
                downscaled = true;
            }
            vk
        }
    };
    let est_bytes = info.duration.map_or(0, |d| ((video_kbps + audio) as f64 * d * 125.0 * 1.01) as u64);
    Ok(CompressPlan { width: size.0, height: size.1, fps: fps_cap, video_kbps, audio_kbps: audio, av1: o.codec == super::ffmpeg::Codec::Av1, est_bytes, source_bytes: info.size, downscaled })
}

fn strs(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|s| s.to_string()).collect()
}

/// `skip_frames`: last resort for the final target-size encode; lets OpenH264 drop frames
/// to hold the bitrate on content it cannot otherwise fit (e.g. heavy grain).
/// `watermark`: a drawtext filter added for free-version output.
pub fn build_compress_args(input: &Path, output: &Path, p: &CompressPlan, enc: H264Encoder, skip_frames: bool, watermark: Option<&str>) -> Vec<String> {
    let mut a = strs(&["-hide_banner", "-nostdin", "-y", "-i"]);
    a.push(input.to_string_lossy().into_owned());
    a.extend(strs(&["-map", "0:v:0"]));
    if p.audio_kbps > 0 {
        a.extend(strs(&["-map", "0:a:0"]));
    }
    let mut vf = Vec::new();
    if let Some(f) = p.fps {
        vf.push(format!("fps={f}"));
    }
    vf.push(format!("scale={}:{}", p.width, p.height));
    if let Some(w) = watermark {
        vf.push(w.to_string());
    }
    a.extend(["-vf".into(), vf.join(",")]);
    let v = p.video_kbps;
    if p.av1 {
        // SVT-AV1 in bitrate mode hits the target well; it does not take maxrate/bufsize here.
        a.extend(super::ffmpeg::av1_args(Some(v), 0));
    } else {
        a.extend(strs(&["-c:v", enc.codec(), "-pix_fmt", enc.pix_fmt()]));
        if enc == H264Encoder::OpenH264 {
            // Default rc_mode is quality-driven and largely ignores -b:v.
            a.extend(strs(&["-rc_mode", "bitrate"]));
            if skip_frames {
                a.extend(strs(&["-allow_skip_frames", "1"]));
            }
        }
        a.extend(["-b:v".into(), format!("{v}k"), "-maxrate".into(), format!("{}k", v * 3 / 2), "-bufsize".into(), format!("{}k", v * 2)]);
    }
    if p.audio_kbps > 0 {
        a.extend(["-c:a".into(), "aac".into(), "-b:a".into(), format!("{}k", p.audio_kbps)]);
    } else {
        a.push("-an".into());
    }
    a.extend(strs(&["-movflags", "+faststart", "-sn", "-dn", "-f", "mp4", "-progress", "pipe:1", "-nostats"]));
    a.push(output.to_string_lossy().into_owned());
    a
}

/// After an encode missed the target, the video bitrate for the next try.
/// `None` when the result is close enough (within the target, and at least 90% of it).
pub fn correct_bitrate(p: &CompressPlan, target_bytes: f64, actual_bytes: u64) -> Option<u32> {
    let actual = actual_bytes as f64;
    if actual <= target_bytes && actual >= target_bytes * 0.90 {
        return None;
    }
    let scale = target_bytes * TARGET_FILL / actual;
    let next = ((p.video_kbps + p.audio_kbps) as f64 * scale) as i64 - p.audio_kbps as i64;
    Some((next.max(MIN_VIDEO_KBPS as i64)) as u32)
}

/// Size estimate for the UI before starting.
pub async fn estimate(input: &Path, o: &CompressOptions) -> AppResult<CompressPlan> {
    plan(&video::probe(input).await?, o)
}

pub async fn compress(input: &Path, output_dir: &Path, o: &CompressOptions, limits: &Limits, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    // The free-version watermark is for recordings only (pricing plan 2026-12-07); compressed videos stay clean.
    let watermark: Option<String> = None;
    let wm = watermark.as_deref();
    let info = video::probe(input).await?;
    let mut p = plan(&info, o)?;
    let stem = stem_of(input);
    let tmp = TempOutput::new(output_dir, &stem);

    match o.mode {
        Mode::Quality { .. } => {
            let mut enc = if limits.hardware_encoding { video::h264_encoder().await } else { H264Encoder::OpenH264 };
            loop {
                match video::run_ffmpeg(&build_compress_args(input, tmp.path(), &p, enc, false, wm), info.duration, progress).await {
                    Ok(()) => break,
                    Err(_) if enc.is_hardware() => enc = H264Encoder::OpenH264,
                    Err(e) => return Err(e),
                }
            }
        }
        Mode::Target { mb } => {
            // Software encoder: hardware rate control is too loose to hit a size reliably.
            let target = mb * 1_000_000.0;
            const MAX_ENCODES: usize = 3;
            for pass in 0..MAX_ENCODES {
                // Progress: first encode fills 0..60%, later ones the rest.
                let (from, span) = if pass == 0 { (0.0, 0.6) } else { (0.6 + 0.2 * (pass as f32 - 1.0), 0.2) };
                let scaled = |f: f32| progress(from + span * f);
                video::run_ffmpeg(&build_compress_args(input, tmp.path(), &p, H264Encoder::OpenH264, pass + 1 == MAX_ENCODES, wm), info.duration, &scaled).await?;
                let actual = std::fs::metadata(tmp.path())?.len();
                match correct_bitrate(&p, target, actual) {
                    Some(next) if pass + 1 < MAX_ENCODES => p.video_kbps = next,
                    _ => break,
                }
            }
        }
    }
    progress(1.0);
    Ok(vec![tmp.persist(output_dir, &format!("{stem} (compressed)"), "mp4")?])
}

#[cfg(test)]
mod tests;
