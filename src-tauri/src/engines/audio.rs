//! Audio Converter: MP3, M4A, WAV, FLAC, OGG, Opus and AIFF, from any file ffmpeg reads (videos too).
//! Keeps the title/artist tags and the cover picture unless asked not to. The argument builder is
//! pure (unit-tested here); `convert` runs ffmpeg like the Video Converter does.

use super::ffmpeg::{self, LOUDNORM};
use super::{sidecar, video};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, TempOutput};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AudioFormat {
    Mp3,
    M4a,
    Wav,
    Flac,
    Ogg,
    Opus,
    Aiff,
}

impl AudioFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Mp3 => "mp3",
            Self::M4a => "m4a",
            Self::Wav => "wav",
            Self::Flac => "flac",
            Self::Ogg => "ogg",
            Self::Opus => "opus",
            Self::Aiff => "aiff",
        }
    }
    /// The format of an existing file, by its extension (M4R ringtones are M4A files).
    pub fn from_ext(p: &Path) -> Option<Self> {
        let e = p.extension()?.to_str()?.to_ascii_lowercase();
        Some(match e.as_str() {
            "mp3" => Self::Mp3,
            "m4a" | "m4r" | "m4b" => Self::M4a,
            "wav" => Self::Wav,
            "flac" => Self::Flac,
            "ogg" | "oga" => Self::Ogg,
            "opus" => Self::Opus,
            "aif" | "aiff" => Self::Aiff,
            _ => return None,
        })
    }
    pub(crate) fn muxer(self) -> &'static str {
        match self {
            Self::M4a => "ipod",
            other => other.ext(),
        }
    }
    /// WAV, FLAC and AIFF keep every bit; the others use a bitrate.
    pub fn lossless(self) -> bool {
        matches!(self, Self::Wav | Self::Flac | Self::Aiff)
    }
    /// Formats that can hold a cover picture.
    pub(crate) fn has_cover(self) -> bool {
        matches!(self, Self::Mp3 | Self::M4a | Self::Flac)
    }
}

/// Mirror of src/tools/audio/options.ts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioOptions {
    pub format: AudioFormat,
    /// Lossy formats only.
    #[serde(default = "default_kbps")]
    pub kbps: u32,
    /// None = keep the source's.
    #[serde(default)]
    pub sample_rate: Option<u32>,
    /// None = keep; 1 = mono; 2 = stereo.
    #[serde(default)]
    pub channels: Option<u8>,
    /// Lossless formats only: 16 or 24.
    #[serde(default = "default_bits")]
    pub bits: u8,
    #[serde(default = "yes")]
    pub keep_tags: bool,
    #[serde(default)]
    pub normalize: bool,
}

fn default_kbps() -> u32 {
    192
}
fn default_bits() -> u8 {
    16
}
fn yes() -> bool {
    true
}

pub const SAMPLE_RATES: [u32; 6] = [8_000, 22_050, 32_000, 44_100, 48_000, 96_000];

impl AudioOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if !(32..=320).contains(&o.kbps) {
            return bad("the bitrate must be between 32 and 320 kbps");
        }
        if o.sample_rate.is_some_and(|r| !SAMPLE_RATES.contains(&r)) {
            return bad("unsupported sample rate");
        }
        if o.channels.is_some_and(|c| c != 1 && c != 2) {
            return bad("channels must be mono or stereo");
        }
        if o.bits != 16 && o.bits != 24 {
            return bad("bit depth must be 16 or 24");
        }
        Ok(o)
    }
}

/// What the converter needs to know about a source.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Source {
    pub duration: Option<f64>,
    pub has_audio: bool,
    /// Stream index and codec of the cover picture, if any.
    pub cover: Option<(usize, String)>,
    /// OGG and Opus files keep their tags on the audio stream, not the file.
    pub tags_on_stream: bool,
}

pub fn parse_source(json: &[u8]) -> AppResult<Source> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| AppError::Other(format!("ffprobe output: {e}")))?;
    let streams = v["streams"].as_array().cloned().unwrap_or_default();
    let cover = streams
        .iter()
        .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"].as_i64() == Some(1))
        .and_then(|s| Some((s["index"].as_u64()? as usize, s["codec_name"].as_str().unwrap_or("?").to_string())));
    Ok(Source {
        duration: v["format"]["duration"].as_str().and_then(|d| d.parse().ok()).filter(|d: &f64| *d > 0.0),
        has_audio: streams.iter().any(|s| s["codec_type"] == "audio"),
        cover,
        tags_on_stream: v["format"]["format_name"].as_str().is_some_and(|f| f.split(',').any(|x| x == "ogg")),
    })
}

fn s(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|x| x.to_string()).collect()
}

/// `ffmpeg ... -i <input> ... <output>`; `output` is the temp file, so the muxer is given with `-f`.
/// `src` describes where the tags and cover come from: the input, or `meta` (the editor saves a
/// plain WAV and takes the song details from the file that was opened).
pub fn build_args(input: &Path, output: &Path, o: &AudioOptions, src: &Source, meta: Option<&Path>) -> Vec<String> {
    let f = o.format;
    let mut a = s(&["-hide_banner", "-nostdin", "-y", "-i"]);
    a.push(input.to_string_lossy().into_owned());
    if let Some(m) = meta {
        a.push("-i".into());
        a.push(m.to_string_lossy().into_owned());
    }
    let from = if meta.is_some() { 1 } else { 0 };
    a.extend(s(&["-map", "0:a:0"]));
    let cover = src.cover.as_ref().filter(|_| o.keep_tags && f.has_cover());
    match cover {
        Some((index, codec)) => {
            a.extend(["-map".into(), format!("{from}:{index}")]);
            // Covers stay as they are unless the format can't hold them (MP4 takes JPEG or PNG only).
            let copy = codec == "mjpeg" || codec == "png";
            a.extend(s(&["-c:v", if copy { "copy" } else { "png" }, "-disposition:v:0", "attached_pic"]));
        }
        None => a.push("-vn".into()),
    }
    if o.keep_tags {
        let tags = if src.tags_on_stream { format!("{from}:s:a:0") } else { from.to_string() };
        a.extend(["-map_metadata".into(), tags.clone()]);
        if matches!(f, AudioFormat::Ogg | AudioFormat::Opus) {
            a.extend(["-map_metadata:s:a:0".into(), tags]);
        }
    } else {
        a.extend(s(&["-map_metadata", "-1"]));
    }
    if o.normalize {
        a.extend(["-af".into(), LOUDNORM.into()]);
    }
    // Opus works at 48 kHz (ffmpeg picks it for the encoder).
    if let Some(r) = o.sample_rate.filter(|_| f != AudioFormat::Opus) {
        a.extend(["-ar".into(), r.to_string()]);
    }
    if let Some(c) = o.channels {
        a.extend(["-ac".into(), c.to_string()]);
    }
    let deep = o.bits == 24;
    let codec = match f {
        AudioFormat::Mp3 => "libmp3lame",
        AudioFormat::M4a => "aac",
        AudioFormat::Ogg => "libvorbis",
        AudioFormat::Opus => "libopus",
        AudioFormat::Wav if deep => "pcm_s24le",
        AudioFormat::Wav => "pcm_s16le",
        AudioFormat::Aiff if deep => "pcm_s24be",
        AudioFormat::Aiff => "pcm_s16be",
        AudioFormat::Flac => "flac",
    };
    a.extend(["-c:a".into(), codec.into()]);
    if f == AudioFormat::Flac {
        a.extend(s(if deep { &["-sample_fmt", "s32", "-bits_per_raw_sample", "24"] } else { &["-sample_fmt", "s16"] }));
    }
    if !f.lossless() {
        a.extend(["-b:a".into(), format!("{}k", o.kbps)]);
    }
    if f == AudioFormat::Mp3 {
        a.extend(s(&["-id3v2_version", "3"]));
    }
    a.extend(s(&["-sn", "-dn", "-f", f.muxer(), "-progress", "pipe:1", "-nostats"]));
    a.push(output.to_string_lossy().into_owned());
    a
}

pub async fn probe(input: &Path) -> AppResult<Source> {
    let out = sidecar::run_capture("ffprobe", &ffmpeg::probe_args(input))
        .await
        .map_err(|_| AppError::Unsupported(format!("not a file ffmpeg can read: {}", input.display())))?;
    parse_source(&out)
}

/// Converts one file into `output_dir` with a name that never overwrites anything.
pub async fn convert(input: &Path, output_dir: &Path, o: &AudioOptions, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    let src = probe(input).await?;
    if !src.has_audio {
        return Err(AppError::Unsupported("this file has no sound".into()));
    }
    let stem = stem_of(input);
    let tmp = TempOutput::new(output_dir, &stem);
    video::run_ffmpeg(&build_args(input, tmp.path(), o, &src, None), src.duration, progress).await?;
    progress(1.0);
    Ok(vec![tmp.persist(output_dir, &stem, o.format.ext())?])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn opts(v: serde_json::Value) -> AudioOptions {
        AudioOptions::from_json(&v).unwrap()
    }
    fn args(o: &AudioOptions, src: &Source) -> String {
        build_args(Path::new("in.mp3"), Path::new("out.part"), o, src, None).join(" ")
    }
    fn has(a: &str, part: &str) -> bool {
        a.contains(part)
    }

    #[test]
    fn defaults_keep_tags_at_192k() {
        let o = opts(json!({ "format": "mp3" }));
        assert_eq!((o.kbps, o.bits, o.keep_tags, o.normalize), (192, 16, true, false));
        let a = args(&o, &Source::default());
        for p in ["-map 0:a:0", "-vn", "-map_metadata 0", "-c:a libmp3lame", "-b:a 192k", "-id3v2_version 3", "-f mp3"] {
            assert!(has(&a, p), "{p} in {a}");
        }
    }

    #[test]
    fn cover_is_kept_where_the_format_holds_one() {
        let src = Source { cover: Some((1, "mjpeg".into())), ..Default::default() };
        let a = args(&opts(json!({ "format": "m4a" })), &src);
        assert!(has(&a, "-map 0:1 -c:v copy -disposition:v:0 attached_pic") && has(&a, "-f ipod"), "{a}");
        let bmp = Source { cover: Some((2, "bmp".into())), ..Default::default() };
        assert!(has(&args(&opts(json!({ "format": "flac" })), &bmp), "-map 0:2 -c:v png"));
        // OGG has no cover stream; dropping tags drops the cover too.
        assert!(has(&args(&opts(json!({ "format": "ogg" })), &src), "-vn"));
        let a = args(&opts(json!({ "format": "mp3", "keepTags": false })), &src);
        assert!(has(&a, "-vn") && has(&a, "-map_metadata -1"), "{a}");
    }

    #[test]
    fn ogg_tags_live_on_the_stream() {
        let src = Source { tags_on_stream: true, ..Default::default() };
        let a = args(&opts(json!({ "format": "opus" })), &src);
        assert!(has(&a, "-map_metadata 0:s:a:0 -map_metadata:s:a:0 0:s:a:0"), "{a}");
        assert!(has(&args(&opts(json!({ "format": "mp3" })), &src), "-map_metadata 0:s:a:0 "));
    }

    #[test]
    fn lossless_formats_ignore_the_bitrate_and_use_the_bit_depth() {
        let a = args(&opts(json!({ "format": "wav", "bits": 24 })), &Source::default());
        assert!(has(&a, "pcm_s24le") && !has(&a, "-b:a"), "{a}");
        assert!(has(&args(&opts(json!({ "format": "flac", "bits": 24 })), &Source::default()), "-sample_fmt s32 -bits_per_raw_sample 24"));
        assert!(has(&args(&opts(json!({ "format": "aiff" })), &Source::default()), "pcm_s16be"));
    }

    #[test]
    fn rate_channels_and_level() {
        let a = args(&opts(json!({ "format": "mp3", "sampleRate": 44100, "channels": 1, "normalize": true })), &Source::default());
        assert!(has(&a, "-ar 44100") && has(&a, "-ac 1") && has(&a, LOUDNORM), "{a}");
        assert!(!has(&args(&opts(json!({ "format": "opus", "sampleRate": 44100 })), &Source::default()), "-ar"), "opus stays at 48 kHz");
    }

    #[test]
    fn tags_and_cover_can_come_from_another_file() {
        let src = Source { cover: Some((2, "mjpeg".into())), tags_on_stream: true, ..Default::default() };
        let a = build_args(Path::new("edit.wav"), Path::new("out.part"), &opts(json!({ "format": "mp3" })), &src, Some(Path::new("song.ogg"))).join(" ");
        assert!(a.starts_with("-hide_banner -nostdin -y -i edit.wav -i song.ogg -map 0:a:0 -map 1:2 "), "{a}");
        assert!(a.contains("-map_metadata 1:s:a:0"), "{a}");
    }

    #[test]
    fn bad_options_are_refused() {
        for v in [json!({ "format": "mp3", "kbps": 8 }), json!({ "format": "mp3", "sampleRate": 12345 }), json!({ "format": "wav", "bits": 8 }), json!({ "format": "mp3", "channels": 6 }), json!({ "format": "exe" })] {
            assert!(AudioOptions::from_json(&v).is_err(), "{v}");
        }
    }

    #[test]
    fn reads_cover_and_ogg_from_ffprobe() {
        let j = br#"{"streams":[{"index":0,"codec_type":"audio"},{"index":1,"codec_type":"video","codec_name":"png","disposition":{"attached_pic":1}}],"format":{"format_name":"ogg","duration":"12.5"}}"#;
        let s = parse_source(j).unwrap();
        assert_eq!(s, Source { duration: Some(12.5), has_audio: true, cover: Some((1, "png".into())), tags_on_stream: true });
        let video = br#"{"streams":[{"index":0,"codec_type":"video","codec_name":"h264","disposition":{"attached_pic":0}}],"format":{"format_name":"mov,mp4,m4a,3gp,3g2,mj2"}}"#;
        assert_eq!(parse_source(video).unwrap(), Source::default());
    }
}

#[cfg(all(test, feature = "integration"))]
mod real {
    use super::*;
    use serde_json::json;

    /// A 2 s tone with tags and a cover, made by ffmpeg (no fixture files).
    async fn song(dir: &Path) -> PathBuf {
        let cover = dir.join("cover.png");
        let out = dir.join("song.mp3");
        let run = |args: Vec<String>| async move { sidecar::run_capture("ffmpeg", &args).await.unwrap() };
        run(s(&["-hide_banner", "-y", "-f", "lavfi", "-i", "color=red:size=64x64", "-frames:v", "1", &cover.to_string_lossy()])).await;
        run(s(&[
            "-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-i", &cover.to_string_lossy(),
            "-map", "0:a", "-map", "1:v", "-c:a", "libmp3lame", "-c:v", "copy", "-disposition:v:0", "attached_pic",
            "-metadata", "title=Test song", "-metadata", "artist=Abay", "-id3v2_version", "3", &out.to_string_lossy(),
        ]))
        .await;
        out
    }

    async fn tags(p: &Path) -> serde_json::Value {
        let out = sidecar::run_capture("ffprobe", &ffmpeg::probe_args(p)).await.unwrap();
        serde_json::from_slice(&out).unwrap()
    }

    #[tokio::test]
    async fn every_format_converts_and_keeps_tags() {
        let d = tempfile::tempdir().unwrap();
        let src = song(d.path()).await;
        for f in ["mp3", "m4a", "wav", "flac", "ogg", "opus", "aiff"] {
            let outs = convert(&src, d.path(), &AudioOptions::from_json(&json!({ "format": f })).unwrap(), &|_| {}).await.unwrap();
            let v = tags(&outs[0]).await;
            let title = v["format"]["tags"]["title"].as_str().or(v["streams"][0]["tags"]["TITLE"].as_str()).or(v["streams"][0]["tags"]["title"].as_str());
            if f != "wav" && f != "aiff" {
                assert_eq!(title, Some("Test song"), "{f}: {v}");
            }
            let covered = probe(&outs[0]).await.unwrap().cover.is_some();
            assert_eq!(covered, matches!(f, "mp3" | "m4a" | "flac"), "{f}");
        }
        // The source is never overwritten.
        let again = convert(&src, d.path(), &AudioOptions::from_json(&json!({ "format": "mp3" })).unwrap(), &|_| {}).await.unwrap();
        assert_ne!(again[0], src);
    }
}
