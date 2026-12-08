//! Video Converter engine: probe with ffprobe, convert with ffmpeg into a temp file,
//! report progress from `-progress pipe:1`, then move the result to its final name.

use super::ffmpeg::{self, EncodeEnv, H264Encoder, MediaInfo, VideoOptions};
use super::sidecar;
use super::subtitles::{self, SubsMode};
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
    run_ffmpeg_in(args, None, duration, progress).await
}

/// [`run_ffmpeg`] with a working folder (relative paths in filters resolve there).
pub async fn run_ffmpeg_in(args: &[String], cwd: Option<&Path>, duration: Option<f64>, progress: &(dyn Fn(f32) + Sync)) -> AppResult<()> {
    let mut cmd = sidecar::command("ffmpeg", args)?;
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    let mut child = cmd.spawn()?;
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
    let srt_only = opts.auto_subtitles.as_ref().is_some_and(|a| a.mode == SubsMode::File);
    if srt_only {
        // Only the .srt is written: the output format does not matter.
    } else if opts.format.is_audio_only() && info.audio.is_none() {
        return Err(AppError::Unsupported("this file has no audio track".into()));
    }
    if !srt_only && !opts.format.is_audio_only() && info.video.is_none() {
        return Err(AppError::Unsupported("this file has no video track; choose an audio format".into()));
    }
    let duration = ffmpeg::output_duration(&info, &opts.trim);
    let stem = stem_of(input);

    // Automatic subtitles first: the .srt alone, or kept for burning in below.
    let mut outputs = Vec::new();
    let mut burn = None;
    if let Some(auto) = &opts.auto_subtitles {
        if info.audio.is_none() {
            return Err(AppError::Unsupported("this file has no audio, so there is no speech to turn into subtitles".into()));
        }
        let w = crate::fs_utils::WorkDir::new()?;
        let share = if auto.mode == SubsMode::File { 1.0 } else { 0.5 };
        let srt = subtitles::transcribe(input, &opts.trim, auto, w.path(), &|p| progress(p * share)).await?;
        let tmp = TempOutput::new(output_dir, &stem);
        std::fs::write(tmp.path(), &srt)?;
        outputs.push(tmp.persist(output_dir, &stem, "srt")?);
        if auto.mode == SubsMode::File {
            progress(1.0);
            return Ok(outputs);
        }
        // The burn filter works on the source timeline, so times move back by the trim start.
        std::fs::write(w.path().join("subs.srt"), subtitles::shift_srt(&srt, opts.trim.start.unwrap_or(0.0)))?;
        burn = Some(w);
    }
    let base = if burn.is_some() { 0.5 } else { 0.0 };
    let progress = &|p: f32| progress(base + p * (1.0 - base));
    let burned_opts;
    let opts = match &burn {
        Some(w) => {
            burned_opts = VideoOptions { subtitles: Some(w.path().join("subs.srt")), ..opts.clone() };
            &burned_opts
        }
        None => opts,
    };

    let tmp = TempOutput::new(output_dir, &stem);
    // Subtitles: copied into a work folder ffmpeg runs in (see ffmpeg::subtitles_filter).
    let work = match &opts.subtitles {
        _ if burn.is_some() => burn,
        Some(subs) => {
            crate::fs_utils::validate_input(subs)?;
            let w = crate::fs_utils::WorkDir::new()?;
            let ext = ffmpeg::subtitle_ext(subs).ok_or_else(|| AppError::InvalidOptions("unsupported subtitle file".into()))?;
            std::fs::copy(subs, w.path().join(format!("subs.{ext}")))?;
            Some(w)
        }
        None => None,
    };

    // Hardware encoding is a paid feature (spec §7.3).
    let mut enc = if opts.format.uses_h264() && limits.hardware_encoding { h264_encoder().await } else { H264Encoder::OpenH264 };
    loop {
        let args = ffmpeg::build_convert_args(input, tmp.path(), opts, &EncodeEnv { h264: enc, info: &info });
        match run_ffmpeg_in(&args, work.as_ref().map(|w| w.path()), duration, progress).await {
            Ok(()) => break,
            Err(_) if opts.format.uses_h264() && enc.is_hardware() => enc = H264Encoder::OpenH264,
            Err(e) => return Err(e),
        }
    }
    progress(1.0);
    outputs.insert(0, tmp.persist(output_dir, &stem, opts.format.ext())?);
    Ok(outputs)
}

/// Joins all inputs into one file, in order: "<first name> (joined).<ext>".
pub async fn merge(inputs: &[PathBuf], output_dir: &Path, opts: &VideoOptions, limits: &Limits, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    if inputs.len() < 2 {
        return Err(AppError::InvalidOptions("choose at least two files to join".into()));
    }
    let mut infos = Vec::with_capacity(inputs.len());
    for input in inputs {
        let info = probe(input).await?;
        if !opts.format.is_audio_only() && info.video.is_none() {
            return Err(AppError::Unsupported(format!("{} has no video; join it as audio instead", input.display())));
        }
        if opts.format.is_audio_only() && info.audio.is_none() {
            return Err(AppError::Unsupported(format!("{} has no audio track", input.display())));
        }
        infos.push(info);
    }
    let duration = infos.iter().map(|i| i.duration).sum::<Option<f64>>();
    let stem = format!("{} (joined)", stem_of(&inputs[0]));
    let tmp = TempOutput::new(output_dir, &stem);
    let pairs: Vec<(&Path, &MediaInfo)> = inputs.iter().map(PathBuf::as_path).zip(infos.iter()).collect();
    let mut enc = if opts.format.uses_h264() && limits.hardware_encoding { h264_encoder().await } else { H264Encoder::OpenH264 };
    loop {
        match run_ffmpeg(&ffmpeg::build_merge_args(&pairs, tmp.path(), opts, enc), duration, progress).await {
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
