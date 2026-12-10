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
    /// Webcam (DirectShow device name from `recorder_sources`) shown in the bottom-right corner.
    #[serde(default)]
    pub camera: Option<String>,
}

/// Webcam overlay: camera scaled to a quarter of the recording height, 24 px from the bottom-right
/// corner. `screen_h` is the recording height when known (screen/region), else a fixed size. Pure.
pub fn camera_overlay(screen_vf: &str, screen_h: Option<u32>) -> String {
    let cam_h = screen_h.map_or(240, |h| ((h / 4) & !1).max(96));
    format!("[0:v]{screen_vf}[scr];[1:v]scale=-2:{cam_h},format=yuv420p[cam];[scr][cam]overlay=W-w-24:H-h-24:shortest=1[v]")
}

/// DirectShow video devices from `ffmpeg -list_devices true -f dshow -i dummy` (printed on stderr). Pure.
pub fn parse_cameras(stderr: &str) -> Vec<String> {
    stderr
        .lines()
        .filter(|l| l.trim_end().ends_with("(video)"))
        .filter_map(|l| l.split('"').nth(1).map(str::to_string))
        .filter(|n| !n.is_empty())
        .collect()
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
            _ if o.camera.as_deref().is_some_and(|c| c.trim().is_empty() || c.len() > 200 || c.contains(['"', '\n'])) => {
                return Err(AppError::InvalidOptions("choose a camera from the list".into()));
            }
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
    /// Linux X11 (`x11grab`): screens and regions; a window is turned into its rectangle first.
    X11,
    /// Linux Wayland: frames from the screen-share portal (PipeWire, via xcap) piped into ffmpeg.
    Frames,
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
        (Source::Screen { x, y, width, height } | Source::Region { x, y, width, height }, Grabber::X11) => {
            a.extend([s("-f"), s("x11grab"), s("-framerate"), o.fps.to_string(), s("-draw_mouse"), s(if o.cursor { "1" } else { "0" })]);
            a.extend([s("-video_size"), format!("{}x{}", width & !1, height & !1), s("-i"), x11_input(&x11_display(), *x, *y)]);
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
    match &o.camera {
        Some(cam) => {
            // The camera is a second input; the screen filters move into the graph with the overlay.
            if grabber == Grabber::X11 {
                a.extend([s("-f"), s("v4l2"), s("-i"), s(v4l2_device(cam))]);
            } else {
                a.extend([s("-f"), s("dshow"), s("-rtbufsize"), s("256M"), s("-i"), format!("video={cam}")]);
            }
            let screen_h = match &o.source {
                Source::Screen { height, .. } | Source::Region { height, .. } => Some(*height),
                Source::Window { .. } => None,
            };
            a.extend([s("-filter_complex"), camera_overlay(&vf, screen_h), s("-map"), s("[v]")]);
        }
        None => a.extend([s("-vf"), vf]),
    }
    a.extend([s("-c:v"), s(enc.codec()), s("-pix_fmt"), s(enc.pix_fmt())]);
    if enc == H264Encoder::OpenH264 {
        a.extend([s("-rc_mode"), s("bitrate")]);
    }
    // Generous bitrate: this is the master copy; the editor/compressor can shrink it later.
    a.extend([s("-b:v"), s(if o.fps == 60 { "16000k" } else { "10000k" })]);
    a.extend([s("-f"), s("matroska"), s("-progress"), s("pipe:1"), s("-nostats"), p(out)]);
    a
}

/// Wayland: raw RGBA frames of a `fw`×`fh` monitor arrive on stdin (written at `o.fps`); `crop` is
/// the area inside that monitor. Webcam and encoder settings as in [`capture_args`]. Pure.
pub fn frames_capture_args(o: &RecordOptions, fw: u32, fh: u32, crop: (u32, u32, u32, u32), out: &Path, enc: H264Encoder) -> Vec<String> {
    let mut a = vec![s("-hide_banner"), s("-y"), s("-f"), s("rawvideo"), s("-pix_fmt"), s("rgba"), s("-video_size"), format!("{fw}x{fh}")];
    a.extend([s("-framerate"), o.fps.to_string(), s("-i"), s("pipe:0")]);
    let (x, y, w, h) = crop;
    let (w, h) = (w.min(fw.saturating_sub(x)) & !1, h.min(fh.saturating_sub(y)) & !1);
    let vf = format!("crop={w}:{h}:{x}:{y},format=yuv420p");
    match &o.camera {
        Some(cam) => {
            a.extend([s("-f"), s("v4l2"), s("-i"), s(v4l2_device(cam))]);
            a.extend([s("-filter_complex"), camera_overlay(&vf, Some(h)), s("-map"), s("[v]")]);
        }
        None => a.extend([s("-vf"), vf]),
    }
    a.extend([s("-c:v"), s(enc.codec()), s("-pix_fmt"), s(enc.pix_fmt())]);
    if enc == H264Encoder::OpenH264 {
        a.extend([s("-rc_mode"), s("bitrate")]);
    }
    a.extend([s("-b:v"), s(if o.fps == 60 { "16000k" } else { "10000k" })]);
    a.extend([s("-f"), s("matroska"), s("-progress"), s("pipe:1"), s("-nostats"), p(out)]);
    a
}

/// The X display to record (`DISPLAY`, normally ":0").
fn x11_display() -> String {
    std::env::var("DISPLAY").ok().filter(|d| !d.trim().is_empty()).unwrap_or_else(|| s(":0"))
}

/// x11grab input: `<display>+x,y`. Pure.
pub fn x11_input(display: &str, x: i32, y: i32) -> String {
    format!("{display}+{},{}", x.max(0), y.max(0))
}

/// Linux webcams are listed as "<name> (/dev/videoN)"; ffmpeg needs the device path. Pure.
pub fn v4l2_device(cam: &str) -> &str {
    cam.rsplit_once(" (").and_then(|(_, d)| d.strip_suffix(')')).filter(|d| d.starts_with("/dev/video")).unwrap_or(cam)
}

/// PulseAudio/PipeWire sources from `pactl list sources`: (name, description) for real inputs
/// (microphones), skipping the ".monitor" sources that echo speakers. Pure.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_pulse_sources(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut name: Option<String> = None;
    for line in text.lines().map(str::trim) {
        if let Some(n) = line.strip_prefix("Name:") {
            name = Some(n.trim().to_string());
        } else if let Some(d) = line.strip_prefix("Description:")
            && let Some(n) = name.take()
            && !n.ends_with(".monitor")
        {
            out.push((n, d.trim().to_string()));
        }
    }
    out
}

/// `parec` for one audio track as raw 48 kHz stereo 16-bit (safe to stop at any moment). Pure.
pub fn parec_args(device: &str) -> Vec<String> {
    vec![format!("--device={device}"), s("--raw"), s("--format=s16le"), s("--rate=48000"), s("--channels=2"), s("--latency-msec=50")]
}

/// Raw track (from [`parec_args`]) -> WAV, so the normal mux can use it. Pure.
pub fn raw_to_wav_args(raw: &Path, wav: &Path) -> Vec<String> {
    vec![s("-hide_banner"), s("-nostdin"), s("-y"), s("-f"), s("s16le"), s("-ar"), s("48000"), s("-ac"), s("2"), s("-i"), p(raw), p(wav)]
}

fn p(x: &Path) -> String {
    x.to_string_lossy().into_owned()
}

/// Arial for Latin text; a font with Ge'ez (Ebrima on Windows, Abyssinica/Noto on Linux) when the card has Amharic or other characters Arial lacks.
pub fn card_font(text: &str) -> Option<PathBuf> {
    if text.chars().any(|c| c as u32 > 0x024F) {
        // Ebrima on Windows, Abyssinica SIL / Noto Sans Ethiopic on Linux.
        if let Some(f) = super::pdf_stamp::unicode_font() {
            return Some(f);
        }
    }
    ffmpeg::watermark_font()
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
    /// Title card before the recording.
    #[serde(default)]
    pub intro: Option<TitleCard>,
    /// Title card after the recording.
    #[serde(default)]
    pub outro: Option<TitleCard>,
}

/// A plain card with centred text (the app's dark brand colour), e.g. a title or "Thanks for watching".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitleCard {
    pub text: String,
    #[serde(default = "three")]
    pub seconds: f64,
}

fn three() -> f64 {
    3.0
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
        for card in [&o.intro, &o.outro].into_iter().flatten() {
            if card.text.trim().is_empty() || card.text.chars().count() > 200 || card.text.lines().count() > 4 {
                return Err(AppError::InvalidOptions("a title card needs 1-200 characters on up to 4 lines".into()));
            }
            if !(1.0..=10.0).contains(&card.seconds) {
                return Err(AppError::InvalidOptions("a title card lasts 1-10 seconds".into()));
            }
        }
        for seg in &o.segments {
            let ok = seg.start.is_finite() && seg.end.is_finite() && seg.start >= 0.0 && seg.end - seg.start >= 0.05;
            if !ok || !(0.5..=2.0).contains(&seg.speed) {
                return Err(AppError::InvalidOptions("a timeline part is invalid".into()));
            }
        }
        Ok(o)
    }

    /// Length of the exported video in seconds (title cards included).
    pub fn duration(&self) -> f64 {
        let cards: f64 = [&self.intro, &self.outro].into_iter().flatten().map(|c| c.seconds).sum();
        self.segments.iter().map(|seg| (seg.end - seg.start) / seg.speed).sum::<f64>() + cards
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

/// Title cards are read from text files next to the job ("intro.txt", "outro.txt"), so the text needs
/// no escaping; ffmpeg runs in that folder. `font`: a font file that has the card's characters.
pub fn card_filter(idx: usize, file: &str, font: Option<&Path>, (w, h): (u32, u32), label: &str) -> String {
    let font = font.map(|f| format!("fontfile='{}':", f.to_string_lossy().replace('\\', "/").replace(':', r"\:"))).unwrap_or_default();
    // line_spacing takes a plain number (some ffmpeg builds refuse an expression there).
    let gap = (h / 40).max(2);
    format!("[{idx}:v]drawtext={font}textfile={file}:fontcolor=white:fontsize=h/12:line_spacing={gap}:x=(w-text_w)/2:y=(h-text_h)/2,scale={w}:{h},setsar=1,format=yuv420p[{label}]")
}

#[cfg(test)]
pub fn export_args(input: &Path, out: &Path, o: &ExportOptions, info: &MediaInfo, enc: H264Encoder, watermark: Option<&str>) -> Vec<String> {
    export_args_with_font(input, out, o, info, enc, watermark, ffmpeg::watermark_font().as_deref())
}

#[allow(clippy::explicit_counter_loop)]
pub fn export_args_with_font(input: &Path, out: &Path, o: &ExportOptions, info: &MediaInfo, enc: H264Encoder, watermark: Option<&str>, card_font: Option<&Path>) -> Vec<String> {
    let has_audio = info.audio.is_some();
    let size = info.video.as_ref().map_or((1920, 1080), |v| (v.width & !1, v.height & !1));
    let fps = info.video.as_ref().and_then(|v| v.fps).unwrap_or(30.0);
    let mut a = vec![s("-hide_banner"), s("-nostdin"), s("-y"), s("-i"), p(input)];
    let cards: Vec<(&str, &TitleCard)> = [("intro", &o.intro), ("outro", &o.outro)].into_iter().filter_map(|(n, c)| c.as_ref().map(|c| (n, c))).collect();
    if cards.is_empty() {
        a.extend([s("-filter_complex"), export_filter(&o.segments, has_audio, watermark), s("-map"), s("[vout]")]);
    } else {
        // Each card: a dark colour clip (+ silence) as extra inputs, text drawn on, joined around the edit.
        let mut graph = export_filter(&o.segments, has_audio, None).replace("[vout]", "[main]");
        // Input index of the next extra clip: a card adds one or two inputs.
        let mut next = 1;
        let mut parts: Vec<(String, Option<String>)> = Vec::new();
        for (name, card) in &cards {
            let secs = format!("{:.3}", card.seconds);
            a.extend([s("-f"), s("lavfi"), s("-t"), secs.clone(), s("-i"), format!("color=c=0x0B1524:s={}x{}:r={fps}", size.0, size.1)]);
            let v = next;
            next += 1;
            let aud = has_audio.then(|| {
                a.extend([s("-f"), s("lavfi"), s("-t"), secs.clone(), s("-i"), s("anullsrc=r=48000:cl=stereo")]);
                next += 1;
                next - 1
            });
            graph.push_str(&format!(";{}", card_filter(v, &format!("{name}.txt"), card_font, size, &format!("{name}v"))));
            if let Some(ai) = aud {
                graph.push_str(&format!(";[{ai}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[{name}a]"));
            }
            parts.push((format!("[{name}v]"), aud.map(|_| format!("[{name}a]"))));
        }
        // The edited recording, made the same size and format as the cards.
        graph.push_str(&format!(";[main]scale={}:{},setsar=1,format=yuv420p[mainv]", size.0, size.1));
        if has_audio {
            graph = graph.replacen("[aout]", "[mainraw]", 1);
            graph.push_str(";[mainraw]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[maina]");
        }
        let mut order: Vec<(String, Option<String>)> = Vec::new();
        if o.intro.is_some() {
            order.push(parts.remove(0));
        }
        order.push(("[mainv]".into(), has_audio.then(|| "[maina]".into())));
        order.extend(parts);
        let pads: String = order.iter().map(|(v, au)| format!("{v}{}", au.clone().unwrap_or_default())).collect();
        let outs = if has_audio { "[vc][aout]" } else { "[vc]" };
        graph.push_str(&format!(";{pads}concat=n={}:v=1:a={}{outs}", order.len(), u8::from(has_audio)));
        graph.push_str(&match watermark {
            Some(w) => format!(";[vc]{w}[vout]"),
            None => ";[vc]null[vout]".into(),
        });
        a.extend([s("-filter_complex"), graph, s("-map"), s("[vout]")]);
    }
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
    // Card texts go into files in a work folder that ffmpeg runs in (no escaping of the text).
    let work = crate::fs_utils::WorkDir::new()?;
    for (name, card) in [("intro", &o.intro), ("outro", &o.outro)] {
        if let Some(c) = card {
            std::fs::write(work.path().join(format!("{name}.txt")), c.text.trim())?;
        }
    }
    let card_text: String = [&o.intro, &o.outro].into_iter().flatten().map(|c| c.text.as_str()).collect();
    let font = card_font(&card_text);
    loop {
        let args = export_args_with_font(input, tmp.path(), o, &info, enc, watermark.as_deref(), font.as_deref());
        match super::video::run_ffmpeg_in(&args, Some(work.path()), Some(o.duration()), progress).await {
            Ok(()) => break,
            Err(_) if enc.is_hardware() => enc = H264Encoder::OpenH264,
            Err(e) => return Err(e),
        }
    }
    progress(1.0);
    Ok(vec![tmp.persist(out_dir, &name, "mp4")?])
}
