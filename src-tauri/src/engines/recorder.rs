//! Screen Recorder + editor: pure argument builders and helpers (unit-tested).
//! `engines::capture` runs the recording; the editor export is a normal job.

use super::ffmpeg::{self, H264Encoder, Level, MediaInfo};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// ---------- recording ----------

/// What to record. Screen and region are rectangles on the virtual desktop (physical pixels).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    Screen { x: i32, y: i32, width: u32, height: u32 },
    Region { x: i32, y: i32, width: u32, height: u32 },
    /// A window, by its exact title (what gdigrab matches on).
    Window { title: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordOptions {
    pub source: Source,
    #[serde(default = "thirty")]
    pub fps: u32,
    #[serde(default = "yes")]
    pub cursor: bool,
    /// Draw a highlight ring around the pointer (only with `cursor`).
    #[serde(default)]
    pub cursor_ring: bool,
    /// Microphone device name (from `recorder_devices`), or None for no mic.
    #[serde(default)]
    pub mic: Option<String>,
    #[serde(default)]
    pub system_audio: bool,
}

fn thirty() -> u32 {
    30
}
fn yes() -> bool {
    true
}

impl RecordOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        if o.fps != 30 && o.fps != 60 {
            return Err(AppError::InvalidOptions("frame rate must be 30 or 60".into()));
        }
        match &o.source {
            Source::Screen { width, height, .. } | Source::Region { width, height, .. } if *width < 16 || *height < 16 => {
                return Err(AppError::InvalidOptions("the recording area is too small".into()));
            }
            Source::Window { title } if title.trim().is_empty() => return Err(AppError::InvalidOptions("choose a window".into())),
            _ => {}
        }
        Ok(o)
    }
}

fn s(x: &str) -> String {
    x.to_string()
}

/// How the screen is grabbed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Grabber {
    /// GDI: works everywhere, any monitor layout and single windows, but slow at high resolutions.
    Gdi,
    /// Desktop Duplication (GPU): much faster, one monitor only, no single windows.
    Dda,
}

/// Desktop Duplication is used for a screen or region when the PC has one monitor
/// (its coordinates then equal the virtual desktop's). Everything else uses GDI.
pub fn pick_grabber(source: &Source, monitors: u32) -> Grabber {
    match source {
        Source::Screen { x, y, .. } | Source::Region { x, y, .. } if monitors == 1 && *x >= 0 && *y >= 0 => Grabber::Dda,
        _ => Grabber::Gdi,
    }
}

/// One recording segment (a new one after every pause): screen → H.264 in Matroska,
/// which stays playable even if the app is killed mid-recording. Stdin is kept open:
/// writing "q" stops ffmpeg cleanly. Progress lines on stdout mark the first frame.
pub fn capture_args(o: &RecordOptions, out: &Path, enc: H264Encoder, grabber: Grabber) -> Vec<String> {
    let mut a = vec![s("-hide_banner"), s("-y")];
    // Windows can have odd sizes; 4:2:0 needs even ones.
    let mut vf = s("scale=trunc(iw/2)*2:trunc(ih/2)*2");
    match (&o.source, grabber) {
        (Source::Screen { x, y, width, height } | Source::Region { x, y, width, height }, Grabber::Dda) => {
            let src = format!(
                "ddagrab=output_idx=0:framerate={}:draw_mouse={}:offset_x={x}:offset_y={y}:video_size={}x{}",
                o.fps,
                u8::from(o.cursor),
                width & !1,
                height & !1
            );
            a.extend([s("-f"), s("lavfi"), s("-i"), src]);
            // Frames arrive as GPU textures; bring them to system memory for the encoder.
            vf = format!("hwdownload,format=bgra,{vf}");
        }
        (source, _) => {
            a.extend([s("-f"), s("gdigrab"), s("-framerate"), o.fps.to_string()]);
            a.extend([s("-draw_mouse"), s(if o.cursor { "1" } else { "0" })]);
            let input = match source {
                Source::Screen { x, y, width, height } | Source::Region { x, y, width, height } => {
                    a.extend([s("-offset_x"), x.to_string(), s("-offset_y"), y.to_string(), s("-video_size"), format!("{}x{}", width & !1, height & !1)]);
                    s("desktop")
                }
                Source::Window { title } => format!("title={title}"),
            };
            a.extend([s("-i"), input]);
        }
    }
    a.extend([s("-vf"), vf, s("-c:v"), s(enc.codec()), s("-pix_fmt"), s(enc.pix_fmt())]);
    if enc == H264Encoder::OpenH264 {
        a.extend([s("-rc_mode"), s("bitrate")]);
    }
    // Generous bitrate: this is the master copy; the editor/compressor can shrink it later.
    a.extend([s("-b:v"), s(if o.fps == 60 { "16000k" } else { "10000k" })]);
    a.extend([s("-f"), s("matroska"), s("-progress"), s("pipe:1"), s("-nostats"), p(out)]);
    a
}

fn p(x: &Path) -> String {
    x.to_string_lossy().into_owned()
}

/// Lines for ffmpeg's concat demuxer list file.
pub fn concat_list(segments: &[PathBuf]) -> String {
    segments.iter().map(|seg| format!("file '{}'\n", p(seg).replace('\\', "/").replace('\'', r"'\''"))).collect()
}

/// Joins video segments (concat list) with the recorded audio tracks into the final MP4.
/// Two tracks (mic + system) are mixed at full volume each.
pub fn mux_args(list: &Path, audio: &[PathBuf], out: &Path) -> Vec<String> {
    let mut a = vec![s("-hide_banner"), s("-nostdin"), s("-y"), s("-f"), s("concat"), s("-safe"), s("0"), s("-i"), p(list)];
    for t in audio {
        a.extend([s("-i"), p(t)]);
    }
    a.extend([s("-map"), s("0:v:0")]);
    match audio.len() {
        0 => a.push(s("-an")),
        1 => a.extend([s("-map"), s("1:a:0")]),
        n => {
            let ins: String = (1..=n).map(|i| format!("[{i}:a]")).collect();
            a.extend([s("-filter_complex"), format!("{ins}amix=inputs={n}:duration=longest:normalize=0[a]"), s("-map"), s("[a]")]);
        }
    }
    a.extend([s("-c:v"), s("copy")]);
    if !audio.is_empty() {
        a.extend([s("-c:a"), s("aac"), s("-b:a"), s("192k"), s("-shortest")]);
    }
    a.extend([s("-movflags"), s("+faststart"), s("-f"), s("mp4"), p(out)]);
    a
}

// ---------- editor ----------

/// A kept piece of the recording, in output order.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    #[serde(default = "one")]
    pub speed: f64,
    #[serde(default)]
    pub muted: bool,
}

fn one() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportOptions {
    pub segments: Vec<Segment>,
    #[serde(default = "medium")]
    pub quality: Level,
}

fn medium() -> Level {
    Level::Medium
}

impl ExportOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        if o.segments.is_empty() {
            return Err(AppError::InvalidOptions("keep at least one part of the recording".into()));
        }
        for seg in &o.segments {
            let ok = seg.start.is_finite() && seg.end.is_finite() && seg.start >= 0.0 && seg.end - seg.start >= 0.05;
            if !ok || !(0.5..=2.0).contains(&seg.speed) {
                return Err(AppError::InvalidOptions("a timeline part is invalid".into()));
            }
        }
        Ok(o)
    }

    /// Length of the exported video in seconds.
    pub fn duration(&self) -> f64 {
        self.segments.iter().map(|seg| (seg.end - seg.start) / seg.speed).sum()
    }
}

/// Builds the edit as one filter graph: trim each part, change its speed, mute it if asked,
/// join everything with concat, then (free version) draw the watermark.
pub fn export_filter(segs: &[Segment], has_audio: bool, watermark: Option<&str>) -> String {
    let mut g = Vec::new();
    let mut joins = String::new();
    for (i, seg) in segs.iter().enumerate() {
        let (st, en, sp) = (seg.start, seg.end, seg.speed);
        g.push(format!("[0:v]trim=start={st:.3}:end={en:.3},setpts=(PTS-STARTPTS)/{sp}[v{i}]"));
        joins.push_str(&format!("[v{i}]"));
        if has_audio {
            let mut a = format!("[0:a]atrim=start={st:.3}:end={en:.3},asetpts=PTS-STARTPTS");
            if (sp - 1.0).abs() > f64::EPSILON {
                a.push_str(&format!(",atempo={sp}"));
            }
            if seg.muted {
                a.push_str(",volume=0");
            }
            g.push(format!("{a}[a{i}]"));
            joins.push_str(&format!("[a{i}]"));
        }
    }
    let n = segs.len();
    let a = if has_audio { 1 } else { 0 };
    let outs = if has_audio { "[vc][aout]" } else { "[vc]" };
    g.push(format!("{joins}concat=n={n}:v=1:a={a}{outs}"));
    g.push(match watermark {
        Some(w) => format!("[vc]{w}[vout]"),
        None => "[vc]null[vout]".into(),
    });
    g.join(";")
}

pub fn export_args(input: &Path, out: &Path, o: &ExportOptions, info: &MediaInfo, enc: H264Encoder, watermark: Option<&str>) -> Vec<String> {
    let has_audio = info.audio.is_some();
    let size = info.video.as_ref().map_or((1920, 1080), |v| (v.width & !1, v.height & !1));
    let fps = info.video.as_ref().and_then(|v| v.fps).unwrap_or(30.0);
    let mut a = vec![s("-hide_banner"), s("-nostdin"), s("-y"), s("-i"), p(input)];
    a.extend([s("-filter_complex"), export_filter(&o.segments, has_audio, watermark), s("-map"), s("[vout]")]);
    if has_audio {
        a.extend([s("-map"), s("[aout]"), s("-c:a"), s("aac"), s("-b:a"), s("192k")]);
    }
    a.extend([s("-c:v"), s(enc.codec()), s("-pix_fmt"), s(enc.pix_fmt())]);
    if enc == H264Encoder::OpenH264 {
        a.extend([s("-rc_mode"), s("bitrate")]);
    }
    a.extend([s("-b:v"), format!("{}k", ffmpeg::h264_kbps(o.quality, size, fps))]);
    a.extend([s("-movflags"), s("+faststart"), s("-f"), s("mp4"), s("-progress"), s("pipe:1"), s("-nostats"), p(out)]);
    a
}

// ---------- timeline helpers ----------

/// `n` evenly spaced frames, 160 px wide, as numbered JPEGs in `dir`.
pub fn thumbnail_args(input: &Path, duration: f64, n: u32, dir: &Path) -> Vec<String> {
    let rate = n as f64 / duration.max(0.1);
    vec![
        s("-hide_banner"),
        s("-nostdin"),
        s("-v"),
        s("error"),
        s("-i"),
        p(input),
        s("-vf"),
        format!("fps={rate:.6},scale=160:-2"),
        s("-frames:v"),
        n.to_string(),
        s("-q:v"),
        s("5"),
        p(&dir.join("t%03d.jpg")),
    ]
}

/// Mono 16-bit PCM at `rate` Hz on stdout, for the waveform.
pub fn waveform_args(input: &Path, rate: u32) -> Vec<String> {
    vec![s("-hide_banner"), s("-nostdin"), s("-v"), s("error"), s("-i"), p(input), s("-vn"), s("-ac"), s("1"), s("-ar"), rate.to_string(), s("-f"), s("s16le"), s("-")]
}

/// Peak level (0..1) per bucket, for drawing the waveform.
pub fn peaks(pcm_le: &[u8], buckets: usize) -> Vec<f32> {
    let samples: Vec<i16> = pcm_le.as_chunks::<2>().0.iter().map(|b| i16::from_le_bytes(*b)).collect();
    if samples.is_empty() || buckets == 0 {
        return vec![0.0; buckets];
    }
    (0..buckets)
        .map(|i| {
            let from = i * samples.len() / buckets;
            let to = ((i + 1) * samples.len() / buckets).max(from + 1).min(samples.len());
            samples[from..to].iter().map(|v| (*v as i32).unsigned_abs()).max().unwrap_or(0) as f32 / 32768.0
        })
        .collect()
}

#[cfg(test)]
mod tests;

// ---------- running the export ----------

/// Editor export: one ffmpeg pass into "<name> (edited).mp4".
pub async fn export(input: &Path, out_dir: &Path, o: &ExportOptions, limits: &crate::license::Limits, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    let info = super::video::probe(input).await?;
    if info.video.is_none() {
        return Err(AppError::Unsupported("this file has no video".into()));
    }
    let watermark = limits.watermark.then(|| ffmpeg::watermark_filter(ffmpeg::watermark_font().as_deref()));
    let mut enc = if limits.hardware_encoding { super::video::h264_encoder().await } else { H264Encoder::OpenH264 };
    let stem = crate::fs_utils::stem_of(input);
    let name = format!("{stem} (edited)");
    let tmp = crate::fs_utils::TempOutput::new(out_dir, &name);
    loop {
        let args = export_args(input, tmp.path(), o, &info, enc, watermark.as_deref());
        match super::video::run_ffmpeg(&args, Some(o.duration()), progress).await {
            Ok(()) => break,
            Err(_) if enc.is_hardware() => enc = H264Encoder::OpenH264,
            Err(e) => return Err(e),
        }
    }
    progress(1.0);
    Ok(vec![tmp.persist(out_dir, &name, "mp4")?])
}
