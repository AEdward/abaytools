//! Video Converter engine: probe with ffprobe, convert with ffmpeg into a temp file,
//! report progress from `-progress pipe:1`, then move the result to its final name.

use super::ffmpeg::{self, EncodeEnv, H264Encoder, MediaInfo, VideoOptions};
use super::sidecar;
use crate::error::{AppError, AppResult};
use crate::license::Limits;
use crate::fs_utils::{stem_of, TempOutput};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::OnceCell;

pub async fn probe(input: &Path) -> AppResult<MediaInfo> {
    let out = sidecar::run_capture("ffprobe", &ffmpeg::probe_args(input))
        .await
        .map_err(|_| AppError::Unsupported(format!("not a media file ffmpeg can read: {}", input.display())))?;
    ffmpeg::parse_probe(&out)
}

/// The best H.264 encoder that works on this machine, tested once per app run.
pub async fn h264_encoder() -> H264Encoder {
    static CHOSEN: OnceCell<H264Encoder> = OnceCell::const_new();
    *CHOSEN
        .get_or_init(|| async {
            for &enc in H264Encoder::hardware_candidates() {
                let args = ffmpeg::encoder_test_args(enc);
                if let Ok(Ok(_)) = tokio::time::timeout(Duration::from_secs(10), sidecar::run_capture("ffmpeg", &args)).await {
                    return enc;
                }
            }
            H264Encoder::OpenH264
        })
        .await
}

/// Runs ffmpeg, streaming progress. Dropping this future kills ffmpeg (`kill_on_drop`).
pub async fn run_ffmpeg(args: &[String], duration: Option<f64>, progress: &(dyn Fn(f32) + Sync)) -> AppResult<()> {
    let mut child = sidecar::command("ffmpeg", args)?.spawn()?;
    let stdout = child.stdout.take().expect("piped");
    let stderr = child.stderr.take().expect("piped");
    // Drain stderr concurrently so a full pipe can never stall ffmpeg.
    let err_tail = tokio::spawn(sidecar::tail_lines(stderr, 30));
    let mut lines = BufReader::new(stdout).lines();
    while let Some(line) = lines.next_line().await? {
        if let (Some(us), Some(d)) = (ffmpeg::parse_progress_us(&line), duration) {
            progress(ffmpeg::progress_fraction(us, d));
        }
    }
    let status = child.wait().await?;
    let tail = err_tail.await.unwrap_or_default();
    if status.success() {
        Ok(())
    } else {
        Err(AppError::Other(sidecar::error_text("ffmpeg", &tail)))
    }
}

/// Converts one input. Hardware H.264 failures (driver quirks, odd sizes) retry once in software.
pub async fn convert(input: &Path, output_dir: &Path, opts: &VideoOptions, limits: &Limits, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    let info = probe(input).await?;
    if opts.format.is_audio_only() && info.audio.is_none() {
        return Err(AppError::Unsupported("this file has no audio track".into()));
    }
    if !opts.format.is_audio_only() && info.video.is_none() {
        return Err(AppError::Unsupported("this file has no video track; choose an audio format".into()));
    }
    let duration = ffmpeg::output_duration(&info, &opts.trim);
    let stem = stem_of(input);
    let tmp = TempOutput::new(output_dir, &stem);

    // Hardware encoding is a paid feature (spec §7.3).
    let mut enc = if opts.format.uses_h264() && limits.hardware_encoding { h264_encoder().await } else { H264Encoder::OpenH264 };
    loop {
        let args = ffmpeg::build_convert_args(input, tmp.path(), opts, &EncodeEnv { h264: enc, info: &info });
        match run_ffmpeg(&args, duration, progress).await {
            Ok(()) => break,
            Err(_) if opts.format.uses_h264() && enc.is_hardware() => enc = H264Encoder::OpenH264,
            Err(e) => return Err(e),
        }
    }
    progress(1.0);
    Ok(vec![tmp.persist(output_dir, &stem, opts.format.ext())?])
}

#[cfg(all(test, feature = "integration"))]
mod tests;
