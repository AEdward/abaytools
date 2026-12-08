//! FFmpeg argument builders, ffprobe parsing and progress parsing. Everything here is pure
//! (no processes), so it is unit-tested directly. `engines::video` runs the sidecars.

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::Path;

// ---------- options (mirror of src/tools/video/options.ts) ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutFormat {
    Mp4,
    Mkv,
    Mov,
    Webm,
    Avi,
    Gif,
    Mp3,
    M4a,
    Wav,
    Flac,
    Ogg,
    Opus,
}

impl OutFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mkv => "mkv",
            Self::Mov => "mov",
            Self::Webm => "webm",
            Self::Avi => "avi",
            Self::Gif => "gif",
            Self::Mp3 => "mp3",
            Self::M4a => "m4a",
            Self::Wav => "wav",
            Self::Flac => "flac",
            Self::Ogg => "ogg",
            Self::Opus => "opus",
        }
    }
    /// Muxer name. Passed explicitly because we write to a `.part` temp file.
    fn muxer(self) -> &'static str {
        match self {
            Self::Mkv => "matroska",
            Self::M4a => "ipod",
            other => other.ext(),
        }
    }
    pub fn is_audio_only(self) -> bool {
        matches!(self, Self::Mp3 | Self::M4a | Self::Wav | Self::Flac | Self::Ogg | Self::Opus)
    }
    pub fn uses_h264(self) -> bool {
        matches!(self, Self::Mp4 | Self::Mkv | Self::Mov)
    }
}

/// Video codec for MP4 / MKV / WebM. AV1 (SVT-AV1, royalty-free) makes noticeably smaller files
/// at the same quality but encodes slower; H.264 plays everywhere. H.265 is left out on purpose
/// (patent licensing).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Codec {
    #[default]
    H264,
    Av1,
}

/// AV1 through SVT-AV1: preset 8 is a good speed/size balance on ordinary computers.
pub fn av1_args(rate: Option<u32>, crf: u8) -> Vec<String> {
    let mut a = strs(&["-c:v", "libsvtav1", "-preset", "8", "-pix_fmt", "yuv420p"]);
    match rate {
        Some(kbps) => a.extend(["-b:v".into(), format!("{kbps}k")]),
        None => a.extend(["-crf".into(), crf.to_string()]),
    }
    a
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Resolution {
    #[serde(rename = "keep")]
    Keep,
    #[serde(rename = "1080")]
    P1080,
    #[serde(rename = "720")]
    P720,
    #[serde(rename = "480")]
    P480,
}

impl Resolution {
    fn height(self) -> Option<u32> {
        match self {
            Self::Keep => None,
            Self::P1080 => Some(1080),
            Self::P720 => Some(720),
            Self::P480 => Some(480),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum Quality {
    Quality { level: Level },
    Bitrate { kbps: u32 },
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Trim {
    pub start: Option<f64>,
    pub end: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoOptions {
    pub format: OutFormat,
    #[serde(default = "keep")]
    pub resolution: Resolution,
    #[serde(default)]
    pub fps: Option<f64>,
    #[serde(default = "medium")]
    pub quality: Quality,
    #[serde(default = "default_audio_kbps")]
    pub audio_kbps: u32,
    #[serde(default)]
    pub trim: Trim,
    #[serde(default)]
    pub remove_audio: bool,
    /// Join all selected files into one, in the order given (one job for the batch).
    #[serde(default)]
    pub merge: bool,
    /// Subtitle file (.srt/.ass/.ssa/.vtt) drawn onto the picture.
    #[serde(default)]
    pub subtitles: Option<std::path::PathBuf>,
    /// Even out loudness (EBU R128, -16 LUFS: the level of podcasts and streaming).
    #[serde(default)]
    pub normalize: bool,
    /// Subtitles made from the speech (Pro, needs the downloaded speech model).
    #[serde(default)]
    pub auto_subtitles: Option<super::subtitles::AutoSubtitles>,
    /// H.264 (default) or AV1 (smaller files) for MP4 / MKV / WebM.
    #[serde(default)]
    pub codec: Codec,
}

/// One-pass loudness normalisation.
pub const LOUDNORM: &str = "loudnorm=I=-16:TP=-1.5:LRA=11";

/// Subtitle files we can burn in.
pub const SUBTITLE_EXTS: &[&str] = &["srt", "ass", "ssa", "vtt"];

/// The subtitle file's extension if it is one we accept (lower case).
pub fn subtitle_ext(p: &Path) -> Option<String> {
    let e = p.extension()?.to_string_lossy().to_lowercase();
    SUBTITLE_EXTS.contains(&e.as_str()).then_some(e)
}

/// ffmpeg filter paths need heavy escaping on Windows ("C\:/..."), so the subtitle file is
/// copied next to the job as "subs.<ext>" and ffmpeg runs in that folder.
pub fn subtitles_filter(ext: &str, trim_start: Option<f64>) -> String {
    let burn = format!("subtitles=subs.{ext}");
    match trim_start.filter(|s| *s > 0.0) {
        // -ss before -i restarts timestamps at 0; shift them back so the subtitles line up.
        Some(s) => format!("setpts=PTS+{s:.3}/TB,{burn},setpts=PTS-STARTPTS"),
        None => burn,
    }
}

fn keep() -> Resolution {
    Resolution::Keep
}
fn medium() -> Quality {
    Quality::Quality { level: Level::Medium }
}
fn default_audio_kbps() -> u32 {
    192
}

impl VideoOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        o.validate()?;
        Ok(o)
    }

    fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if let Some(fps) = self.fps
            && !(1.0..=120.0).contains(&fps)
        {
            return bad("fps must be between 1 and 120");
        }
        if let Quality::Bitrate { kbps } = self.quality
            && !(100..=100_000).contains(&kbps)
        {
            return bad("video bitrate must be between 100 and 100000 kbps");
        }
        if !(32..=512).contains(&self.audio_kbps) {
            return bad("audio bitrate must be between 32 and 512 kbps");
        }
        let Trim { start, end } = self.trim;
        if start.is_some_and(|s| !s.is_finite() || s < 0.0) || end.is_some_and(|e| !e.is_finite() || e <= 0.0) {
            return bad("trim times must be positive");
        }
        if let (Some(s), Some(e)) = (start, end)
            && e <= s
        {
            return bad("trim end must be after trim start");
        }
        if self.format.is_audio_only() && self.remove_audio {
            return bad("cannot remove audio when extracting audio");
        }
        if self.merge && (start.is_some() || end.is_some()) {
            return bad("trimming is not available when joining files");
        }
        if let Some(s) = &self.subtitles {
            if subtitle_ext(s).is_none() {
                return bad("subtitles must be an .srt, .ass, .ssa or .vtt file");
            }
            if self.merge || self.format.is_audio_only() {
                return bad("subtitles can only be added when converting one video");
            }
        }
        if self.codec == Codec::Av1 && !matches!(self.format, OutFormat::Mp4 | OutFormat::Mkv | OutFormat::Webm) {
            return bad("AV1 is available for MP4, MKV and WebM");
        }
        if let Some(a) = &self.auto_subtitles {
            a.validate()?;
            if self.merge {
                return bad("automatic subtitles are made one file at a time, not when joining");
            }
            if a.mode == super::subtitles::SubsMode::Burn && (self.format.is_audio_only() || self.remove_audio) {
                return bad("subtitles can only be drawn onto a video that keeps its sound");
            }
            if a.mode == super::subtitles::SubsMode::Burn && self.subtitles.is_some() {
                return bad("choose either a subtitle file or automatic subtitles");
            }
        }
        Ok(())
    }

    /// Joining makes one job (and one output file) for all inputs.
    pub fn combines_inputs(&self) -> bool {
        self.merge
    }
}

// ---------- ffprobe ----------

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoStream {
    pub codec: String,
    pub width: u32,
    pub height: u32,
    pub fps: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStream {
    pub codec: String,
    pub channels: u32,
    pub sample_rate: u32,
}

/// What the UI shows and what the arg builder needs to know about a source file.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub duration: Option<f64>,
    pub size: Option<u64>,
    pub container: String,
    pub video: Option<VideoStream>,
    pub audio: Option<AudioStream>,
}

pub fn probe_args(input: &Path) -> Vec<String> {
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams"]
        .into_iter()
        .map(String::from)
        .chain([input.to_string_lossy().into_owned()])
        .collect()
}

/// "30000/1001" -> 29.97. ffprobe reports "0/0" when unknown.
fn parse_rate(s: &str) -> Option<f64> {
    let (n, d) = s.split_once('/')?;
    let (n, d): (f64, f64) = (n.parse().ok()?, d.parse().ok()?);
    (n > 0.0 && d > 0.0).then(|| n / d)
}

pub fn parse_probe(json: &[u8]) -> AppResult<MediaInfo> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| AppError::Other(format!("ffprobe output: {e}")))?;
    let num = |x: &serde_json::Value| x.as_str().and_then(|s| s.parse::<f64>().ok()).or_else(|| x.as_f64());
    let streams = v["streams"].as_array().cloned().unwrap_or_default();
    // Cover art inside audio files shows up as a video stream; it is not video.
    let video = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"].as_i64() != Some(1))
        .map(|s| VideoStream {
            codec: s["codec_name"].as_str().unwrap_or("?").into(),
            width: s["width"].as_u64().unwrap_or(0) as u32,
            height: s["height"].as_u64().unwrap_or(0) as u32,
            fps: s["avg_frame_rate"].as_str().and_then(parse_rate).or_else(|| s["r_frame_rate"].as_str().and_then(parse_rate)),
        });
    let audio = streams.iter().find(|s| s["codec_type"] == "audio").map(|s| AudioStream {
        codec: s["codec_name"].as_str().unwrap_or("?").into(),
        channels: s["channels"].as_u64().unwrap_or(0) as u32,
        sample_rate: s["sample_rate"].as_str().and_then(|r| r.parse().ok()).unwrap_or(0),
    });
    if video.is_none() && audio.is_none() {
        return Err(AppError::Unsupported("no audio or video found in this file".into()));
    }
    Ok(MediaInfo {
        duration: num(&v["format"]["duration"]).filter(|d| *d > 0.0),
        size: num(&v["format"]["size"]).map(|s| s as u64),
        container: v["format"]["format_name"].as_str().unwrap_or("?").into(),
        video,
        audio,
    })
}

/// Seconds of output the job will produce (for progress), after trimming.
pub fn output_duration(info: &MediaInfo, trim: &Trim) -> Option<f64> {
    let total = info.duration?;
    let end = trim.end.map_or(total, |e| e.min(total));
    let d = end - trim.start.unwrap_or(0.0);
    (d > 0.0).then_some(d)
}

// ---------- encoders ----------

/// H.264 encoder choice. LGPL builds have no x264, so software means OpenH264.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum H264Encoder {
    Nvenc,
    Qsv,
    Amf,
    MediaFoundation,
    VideoToolbox,
    OpenH264,
}

impl H264Encoder {
    pub fn codec(self) -> &'static str {
        match self {
            Self::Nvenc => "h264_nvenc",
            Self::Qsv => "h264_qsv",
            Self::Amf => "h264_amf",
            Self::MediaFoundation => "h264_mf",
            Self::VideoToolbox => "h264_videotoolbox",
            Self::OpenH264 => "libopenh264",
        }
    }
    pub fn is_hardware(self) -> bool {
        self != Self::OpenH264
    }
    /// Hardware encoders to try on this OS, best first.
    pub fn hardware_candidates() -> &'static [H264Encoder] {
        if cfg!(target_os = "macos") {
            &[Self::VideoToolbox]
        } else if cfg!(windows) {
            &[Self::Nvenc, Self::Qsv, Self::Amf, Self::MediaFoundation]
        } else {
            &[]
        }
    }
    pub fn pix_fmt(self) -> &'static str {
        match self {
            Self::Qsv | Self::Amf | Self::MediaFoundation => "nv12",
            _ => "yuv420p",
        }
    }
}

/// Tiny synthetic encode used to check a hardware encoder actually works on this machine
/// (the build lists nvenc even without an NVIDIA GPU).
pub fn encoder_test_args(enc: H264Encoder) -> Vec<String> {
    let mut a = strs(&["-hide_banner", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:r=30", "-frames:v", "5"]);
    a.extend(strs(&["-c:v", enc.codec(), "-pix_fmt", enc.pix_fmt(), "-f", "null", "-"]));
    a
}

fn strs(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|s| s.to_string()).collect()
}

/// Output frame size after the resolution option. Never upscales; keeps width even.
pub fn output_size(src: (u32, u32), res: Resolution) -> (u32, u32) {
    let (w, h) = src;
    match res.height() {
        Some(t) if h > t && h > 0 => {
            let nw = ((w as f64 * t as f64 / h as f64) / 2.0).round() as u32 * 2;
            (nw.max(2), t)
        }
        _ => (w & !1, h & !1),
    }
}

/// Bitrate for "quality" mode with encoders that have no CRF (OpenH264, MediaFoundation...):
/// bits-per-pixel × pixels × fps, clamped to a sane range.
pub fn h264_kbps(level: Level, size: (u32, u32), fps: f64) -> u32 {
    let bpp = match level {
        Level::High => 0.10,
        Level::Medium => 0.07,
        Level::Low => 0.045,
    };
    let kbps = bpp * size.0 as f64 * size.1 as f64 * fps / 1000.0;
    kbps.clamp(300.0, 50_000.0).round() as u32
}

// ---------- the convert command ----------

/// Everything outside the user's options that shapes the command.
pub struct EncodeEnv<'a> {
    pub h264: H264Encoder,
    pub info: &'a MediaInfo,
}

fn secs(x: f64) -> String {
    format!("{x:.3}")
}

/// `ffmpeg ... -i <input> ... <output>`. `output` is the temp file; the muxer is given
/// with `-f` so its `.part` extension does not matter. Progress goes to stdout.
pub fn build_convert_args(input: &Path, output: &Path, opts: &VideoOptions, env: &EncodeEnv) -> Vec<String> {
    let mut a = strs(&["-hide_banner", "-nostdin", "-y"]);
    // -ss before -i seeks fast; when re-encoding ffmpeg still cuts frame-accurately.
    if let Some(s) = opts.trim.start.filter(|s| *s > 0.0) {
        a.extend(["-ss".into(), secs(s)]);
    }
    a.extend(["-i".into(), input.to_string_lossy().into_owned()]);
    if let Some(e) = opts.trim.end {
        a.extend(["-t".into(), secs(e - opts.trim.start.unwrap_or(0.0))]);
    }

    let f = opts.format;
    if f.is_audio_only() {
        a.extend(strs(&["-map", "0:a:0", "-vn"]));
        if opts.normalize {
            a.extend(["-af".into(), LOUDNORM.into()]);
        }
        a.extend(audio_codec_args(f, opts.audio_kbps));
    } else {
        a.extend(strs(&["-map", "0:v:0"]));
        let with_audio = !opts.remove_audio && f != OutFormat::Gif && env.info.audio.is_some();
        if with_audio {
            a.extend(strs(&["-map", "0:a:0"]));
        }
        a.extend(video_args(opts, env));
        if with_audio {
            if opts.normalize {
                a.extend(["-af".into(), LOUDNORM.into()]);
            }
            a.extend(audio_codec_args(f, opts.audio_kbps));
        } else {
            a.push("-an".into());
        }
        if matches!(f, OutFormat::Mp4 | OutFormat::Mov) {
            a.extend(strs(&["-movflags", "+faststart"]));
        }
    }
    a.extend(["-sn".into(), "-dn".into(), "-f".into(), f.muxer().into()]);
    a.extend(strs(&["-progress", "pipe:1", "-nostats"]));
    a.push(output.to_string_lossy().into_owned());
    a
}

// ---------- joining files ----------

/// Frame size and rate every joined clip is fitted to: the first clip's (even size, at most 60 fps). Pure.
pub fn merge_canvas(infos: &[MediaInfo]) -> ((u32, u32), f64) {
    let first = infos.iter().find_map(|i| i.video.as_ref());
    let size = first.map_or((1280, 720), |v| ((v.width & !1).max(2), (v.height & !1).max(2)));
    let fps = first.and_then(|v| v.fps).unwrap_or(30.0).clamp(1.0, 60.0);
    (size, fps)
}

/// `ffmpeg -i a -i b ... -filter_complex <fit each clip, concat> ... <output>`.
/// Clips without sound get silence of their own length so sound and picture stay in step.
/// The encoder settings are the converter's own, applied after the join.
pub fn build_merge_args(inputs: &[(&Path, &MediaInfo)], output: &Path, opts: &VideoOptions, h264: H264Encoder) -> Vec<String> {
    let infos: Vec<MediaInfo> = inputs.iter().map(|(_, i)| (*i).clone()).collect();
    let ((w, h), fps) = merge_canvas(&infos);
    let f = opts.format;
    let video = !f.is_audio_only();
    let audio = f.is_audio_only() || (!opts.remove_audio && f != OutFormat::Gif && infos.iter().any(|i| i.audio.is_some()));

    let mut a = strs(&["-hide_banner", "-nostdin", "-y"]);
    for (path, _) in inputs {
        a.extend(["-i".into(), path.to_string_lossy().into_owned()]);
    }
    // Silent stand-ins for clips without sound, numbered after the real inputs.
    let mut silent = std::collections::HashMap::new();
    if audio {
        for (i, info) in infos.iter().enumerate() {
            if info.audio.is_none() {
                silent.insert(i, inputs.len() + silent.len());
                a.extend(["-f".into(), "lavfi".into(), "-t".into(), secs(info.duration.unwrap_or(1.0)), "-i".into(), "anullsrc=r=48000:cl=stereo".into()]);
            }
        }
    }

    let mut graph = String::new();
    let mut pads = String::new();
    for i in 0..inputs.len() {
        if video {
            graph.push_str(&format!(
                "[{i}:v:0]scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps},format=yuv420p[v{i}];"
            ));
            pads.push_str(&format!("[v{i}]"));
        }
        if audio {
            let src = silent.get(&i).map_or(format!("{i}:a:0"), |s| format!("{s}:a:0"));
            graph.push_str(&format!("[{src}]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}];"));
            pads.push_str(&format!("[a{i}]"));
        }
    }
    let (v, au) = (u8::from(video), u8::from(audio));
    let outs = match (video, audio) {
        (true, true) => "[cv][ca]",
        (true, false) => "[cv]",
        _ => "[ca]",
    };
    graph.push_str(&format!("{pads}concat=n={}:v={v}:a={au}{outs}", inputs.len()));
    if audio && opts.normalize {
        // Level the joined sound as one piece; [ca] keeps its name for the mapping below.
        graph = graph.replacen("[ca]", "[cr]", 1);
        graph.push_str(&format!(";[cr]{LOUDNORM}[ca]"));
    }

    if video {
        // The converter's own filters and codec, minus its -vf (applied inside the graph instead).
        let merged = MediaInfo {
            duration: None,
            size: None,
            container: String::new(),
            video: Some(VideoStream { codec: String::new(), width: w, height: h, fps: Some(fps) }),
            audio: None,
        };
        let mut va = video_args(opts, &EncodeEnv { h264, info: &merged });
        let vf = va.iter().position(|x| x == "-vf").map(|i| {
            va.remove(i);
            va.remove(i)
        });
        graph.push_str(&format!(";[cv]{}[vout]", vf.unwrap_or_else(|| "null".into())));
        a.extend(["-filter_complex".into(), graph, "-map".into(), "[vout]".into()]);
        if audio {
            a.extend(strs(&["-map", "[ca]"]));
        }
        a.extend(va);
        if audio {
            a.extend(audio_codec_args(f, opts.audio_kbps));
        } else {
            a.push("-an".into());
        }
        if matches!(f, OutFormat::Mp4 | OutFormat::Mov) {
            a.extend(strs(&["-movflags", "+faststart"]));
        }
    } else {
        a.extend(["-filter_complex".into(), graph, "-map".into(), "[ca]".into(), "-vn".into()]);
        a.extend(audio_codec_args(f, opts.audio_kbps));
    }
    a.extend(["-sn".into(), "-dn".into(), "-f".into(), f.muxer().into()]);
    a.extend(strs(&["-progress", "pipe:1", "-nostats"]));
    a.push(output.to_string_lossy().into_owned());
    a
}

fn video_args(opts: &VideoOptions, env: &EncodeEnv) -> Vec<String> {
    let src = env.info.video.as_ref();
    let src_size = src.map_or((1920, 1080), |v| (v.width, v.height));
    let src_fps = src.and_then(|v| v.fps).unwrap_or(30.0);
    let mut filters: Vec<String> = Vec::new();
    let target_h = opts.resolution.height().filter(|t| src_size.1 > *t);

    if let Some(ext) = opts.subtitles.as_deref().and_then(subtitle_ext) {
        filters.push(subtitles_filter(&ext, opts.trim.start));
    }

    if opts.format == OutFormat::Gif {
        let fps = opts.fps.unwrap_or(src_fps.min(15.0));
        filters.push(format!("fps={fps}"));
        if let Some(h) = target_h {
            filters.push(format!("scale=-2:{h}:flags=lanczos"));
        }
        filters.push("split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse".into());
        return vec!["-vf".into(), filters.join(","), "-loop".into(), "0".into()];
    }

    if let Some(fps) = opts.fps {
        filters.push(format!("fps={fps}"));
    }
    filters.push(match target_h {
        Some(h) => format!("scale=-2:{h}"),
        // 4:2:0 encoders need even dimensions.
        None => "scale=trunc(iw/2)*2:trunc(ih/2)*2".into(),
    });
    let mut a = vec!["-vf".into(), filters.join(",")];
    let out_size = output_size(src_size, opts.resolution);
    let out_fps = opts.fps.unwrap_or(src_fps);
    let kbps = |level| match opts.quality {
        Quality::Bitrate { kbps } => kbps,
        Quality::Quality { .. } => h264_kbps(level, out_size, out_fps),
    };

    if opts.codec == Codec::Av1 {
        let (rate, crf) = match opts.quality {
            Quality::Bitrate { kbps } => (Some(kbps), 0),
            Quality::Quality { level } => (None, match level { Level::High => 28, Level::Medium => 35, Level::Low => 42 }),
        };
        a.extend(av1_args(rate, crf));
        return a;
    }
    match opts.format {
        OutFormat::Mp4 | OutFormat::Mkv | OutFormat::Mov => {
            let level = match opts.quality {
                Quality::Quality { level } => level,
                Quality::Bitrate { .. } => Level::Medium,
            };
            let enc = env.h264;
            a.extend(strs(&["-c:v", enc.codec(), "-pix_fmt", enc.pix_fmt()]));
            if enc == H264Encoder::OpenH264 {
                // Default rc_mode is quality-driven and largely ignores -b:v.
                a.extend(strs(&["-rc_mode", "bitrate"]));
            }
            if enc == H264Encoder::Nvenc {
                a.extend(strs(&["-preset", "p5"]));
            }
            a.extend(["-b:v".into(), format!("{}k", kbps(level))]);
        }
        OutFormat::Webm => {
            a.extend(strs(&["-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4"]));
            match opts.quality {
                Quality::Quality { level } => {
                    let crf = match level {
                        Level::High => "28",
                        Level::Medium => "33",
                        Level::Low => "38",
                    };
                    a.extend(strs(&["-crf", crf, "-b:v", "0"]));
                }
                Quality::Bitrate { kbps } => a.extend(["-b:v".into(), format!("{kbps}k")]),
            }
        }
        OutFormat::Avi => {
            a.extend(strs(&["-c:v", "mpeg4", "-vtag", "xvid"]));
            match opts.quality {
                Quality::Quality { level } => {
                    let q = match level {
                        Level::High => "3",
                        Level::Medium => "5",
                        Level::Low => "8",
                    };
                    a.extend(strs(&["-q:v", q]));
                }
                Quality::Bitrate { kbps } => a.extend(["-b:v".into(), format!("{kbps}k")]),
            }
        }
        _ => unreachable!("audio formats and gif handled elsewhere"),
    }
    a
}

fn audio_codec_args(f: OutFormat, kbps: u32) -> Vec<String> {
    let br = format!("{kbps}k");
    let (codec, bitrate) = match f {
        OutFormat::Mp4 | OutFormat::Mkv | OutFormat::Mov | OutFormat::M4a => ("aac", true),
        OutFormat::Webm | OutFormat::Opus => ("libopus", true),
        OutFormat::Avi | OutFormat::Mp3 => ("libmp3lame", true),
        OutFormat::Ogg => ("libvorbis", true),
        OutFormat::Wav => ("pcm_s16le", false),
        OutFormat::Flac => ("flac", false),
        OutFormat::Gif => unreachable!("gif has no audio"),
    };
    let mut a = vec!["-c:a".into(), codec.into()];
    if bitrate {
        a.extend(["-b:a".into(), br]);
    }
    a
}

// ---------- free-version watermark ----------

/// Text drawn on free-version video output (spec §7.3).
pub const WATERMARK_TEXT: &str = "Made with Abay Tools";

/// A font ffmpeg can draw with, from the OS (nothing is bundled).
pub fn watermark_font() -> Option<std::path::PathBuf> {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Some(win) = std::env::var_os("WINDIR") {
        candidates.push(std::path::PathBuf::from(win).join("Fonts").join("arial.ttf"));
    }
    candidates.extend(["/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"].map(Into::into));
    candidates.into_iter().find(|p| p.is_file())
}

/// drawtext filter: semi-transparent text in the bottom-right corner, sized to the video.
/// Font paths use forward slashes and an escaped ':' (ffmpeg filter syntax).
pub fn watermark_filter(font: Option<&Path>) -> String {
    let font = font.map(|f| format!("fontfile='{}':", f.to_string_lossy().replace('\\', "/").replace(':', r"\:"))).unwrap_or_default();
    format!("drawtext={font}text='{WATERMARK_TEXT}':fontcolor=white@0.7:shadowcolor=black@0.6:shadowx=2:shadowy=2:fontsize=h/24:x=w-tw-h/40:y=h-th-h/40")
}

// ---------- still images (HEIC/AVIF input for the Image Converter) ----------

/// Decodes the first picture of `input` to PNG on stdout, keeping alpha and 16-bit depth.
pub fn still_decode_args(input: &Path, auto_orient: bool) -> Vec<String> {
    let mut a = strs(&["-hide_banner", "-nostdin", "-v", "error"]);
    if !auto_orient {
        a.push("-noautorotate".into());
    }
    a.extend(["-i".into(), input.to_string_lossy().into_owned()]);
    a.extend(strs(&["-frames:v", "1", "-map_metadata", "-1", "-c:v", "png", "-f", "image2pipe", "-"]));
    a
}

// ---------- progress ----------

/// Parses one `-progress` line. Returns microseconds of output written so far.
/// (`out_time_ms` is also microseconds, despite its name.)
pub fn parse_progress_us(line: &str) -> Option<u64> {
    let (k, v) = line.trim().split_once('=')?;
    matches!(k, "out_time_us" | "out_time_ms").then(|| v.parse().ok()).flatten()
}

/// 0..1 progress from output time and expected output duration.
pub fn progress_fraction(out_us: u64, duration_secs: f64) -> f32 {
    if duration_secs <= 0.0 {
        return 0.0;
    }
    ((out_us as f64 / 1e6) / duration_secs).clamp(0.0, 1.0) as f32
}

#[cfg(test)]
mod tests;
