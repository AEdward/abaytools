//! Audio editor files. Opening turns any audio or video into a plain WAV the editor window plays
//! and changes itself (see src/tools/audio/edit.ts); saving runs that WAV through the converter
//! with the song details and cover of the file that was opened. Speed changes (pitch kept) are
//! done here by ffmpeg, because the window can't stretch sound without changing its pitch.

use super::audio::{self, AudioFormat, AudioOptions};
use super::video;
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, TempOutput};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// Longest sound the editor opens: it is held in memory (an hour of stereo is about 1.3 GB).
pub const MAX_SECONDS: f64 = 2.0 * 3600.0;
pub const SPEEDS: std::ops::RangeInclusive<f64> = 0.5..=2.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditFile {
    /// The WAV the window loads.
    pub wav: PathBuf,
    pub duration: Option<f64>,
}

/// Where the editor keeps its WAV files; emptied each time a file is opened (one editor, one file).
pub fn edit_dir() -> PathBuf {
    std::env::temp_dir().join("abay-audio-edit")
}

fn fresh_dir() -> AppResult<PathBuf> {
    let dir = edit_dir();
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn s(xs: &[&str]) -> Vec<String> {
    xs.iter().map(|x| x.to_string()).collect()
}

/// `ffmpeg -i <input> [-af <filter>] <wav>`: 32-bit float so edits lose nothing; at most two channels.
pub fn wav_args(input: &Path, output: &Path, channels: u32, filter: Option<&str>) -> Vec<String> {
    let mut a = s(&["-hide_banner", "-nostdin", "-y", "-i"]);
    a.push(input.to_string_lossy().into_owned());
    a.extend(s(&["-map", "0:a:0", "-vn", "-map_metadata", "-1"]));
    if let Some(f) = filter {
        a.extend(["-af".into(), f.into()]);
    }
    if channels > 2 {
        a.extend(s(&["-ac", "2"]));
    }
    a.extend(s(&["-c:a", "pcm_f32le", "-f", "wav", "-progress", "pipe:1", "-nostats"]));
    a.push(output.to_string_lossy().into_owned());
    a
}

/// `atempo` keeps the pitch; ffmpeg's filter takes 0.5 to 2 in one step.
pub fn speed_filter(factor: f64) -> AppResult<String> {
    if !factor.is_finite() || !SPEEDS.contains(&factor) {
        return Err(AppError::InvalidOptions("speed must be between 0.5x and 2x".into()));
    }
    Ok(format!("atempo={factor:.4}"))
}

async fn to_wav(input: &Path, output: &Path, filter: Option<&str>) -> AppResult<EditFile> {
    let info = video::probe(input).await?;
    let Some(audio) = info.audio else { return Err(AppError::Unsupported("this file has no sound".into())) };
    if info.duration.is_some_and(|d| d > MAX_SECONDS) {
        return Err(AppError::Unsupported("the editor opens up to 2 hours; convert longer files without editing".into()));
    }
    video::run_ffmpeg(&wav_args(input, output, audio.channels, filter), info.duration, &|_| {}).await?;
    Ok(EditFile { wav: output.to_path_buf(), duration: info.duration })
}

/// Any audio or video -> a WAV for the editor.
pub async fn open(input: &Path) -> AppResult<EditFile> {
    crate::fs_utils::validate_input(input)?;
    let out = fresh_dir()?.join(format!("{}.wav", uuid::Uuid::new_v4().simple()));
    to_wav(input, &out, None).await
}

/// The editor's current sound at another speed (pitch kept), as a new WAV next to it.
pub async fn speed(wav: &Path, factor: f64) -> AppResult<EditFile> {
    let filter = speed_filter(factor)?;
    inside_edit_dir(wav)?;
    let out = edit_dir().join(format!("{}.wav", uuid::Uuid::new_v4().simple()));
    to_wav(wav, &out, Some(&filter)).await
}

/// The editor only reads and writes its own folder.
fn inside_edit_dir(p: &Path) -> AppResult<()> {
    let dir = edit_dir().canonicalize()?;
    match p.canonicalize() {
        Ok(c) if c.starts_with(&dir) => Ok(()),
        _ => Err(AppError::InvalidOptions("not an editor file".into())),
    }
}

/// Keeps the window's WAV (sent as bytes) in the editor folder for [`save`].
pub fn store(bytes: &[u8]) -> AppResult<PathBuf> {
    if !bytes.starts_with(b"RIFF") {
        return Err(AppError::InvalidOptions("not a WAV file".into()));
    }
    std::fs::create_dir_all(edit_dir())?;
    let p = edit_dir().join(format!("{}.wav", uuid::Uuid::new_v4().simple()));
    std::fs::write(&p, bytes)?;
    Ok(p)
}

/// Longest ringtone: iPhones refuse ringtones over 40 seconds.
pub const RINGTONE_SECONDS: f64 = 40.0;

/// A ringtone is M4R (an M4A file the iPhone accepts as a ringtone) or MP3 (Android).
pub fn ringtone_ext(o: &AudioOptions, duration: Option<f64>) -> AppResult<&'static str> {
    if duration.is_some_and(|d| d > RINGTONE_SECONDS + 0.05) {
        return Err(AppError::InvalidOptions("a ringtone can be 40 seconds at most".into()));
    }
    match o.format {
        AudioFormat::M4a => Ok("m4r"),
        AudioFormat::Mp3 => Ok("mp3"),
        _ => Err(AppError::InvalidOptions("ringtones are saved as M4R (iPhone) or MP3 (Android)".into())),
    }
}

/// Saves the edited WAV as "<original name> (edited).<ext>" (or "(ringtone)") in `output_dir`,
/// never overwriting.
pub async fn save(wav: &Path, original: Option<&Path>, output_dir: &Path, o: &AudioOptions, ringtone: bool) -> AppResult<PathBuf> {
    inside_edit_dir(wav)?;
    let duration = video::probe(wav).await?.duration;
    let ext = if ringtone { ringtone_ext(o, duration)? } else { o.format.ext() };
    crate::fs_utils::ensure_output_dir(output_dir)?;
    // Song details and cover come from the opened file (if it still exists and is readable).
    let meta = match original {
        Some(p) if p.is_file() => audio::probe(p).await.ok().map(|src| (p, src)),
        _ => None,
    };
    let src = meta.as_ref().map(|(_, s)| s.clone()).unwrap_or_default();
    let label = if ringtone { "ringtone" } else { "edited" };
    let stem = format!("{} ({label})", original.map_or_else(|| "Audio".into(), stem_of));
    let tmp = TempOutput::new(output_dir, &stem);
    video::run_ffmpeg(&audio::build_args(wav, tmp.path(), o, &src, meta.as_ref().map(|(p, _)| *p)), duration, &|_| {}).await?;
    let _ = std::fs::remove_file(wav);
    tmp.persist(output_dir, &stem, ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_args_keep_two_channels_at_most() {
        let a = wav_args(Path::new("film.mkv"), Path::new("e.wav"), 6, None).join(" ");
        assert!(a.contains("-map 0:a:0 -vn -map_metadata -1 -ac 2 -c:a pcm_f32le -f wav"), "{a}");
        let b = wav_args(Path::new("song.mp3"), Path::new("e.wav"), 2, Some("atempo=1.2500")).join(" ");
        assert!(b.contains("-af atempo=1.2500") && !b.contains("-ac"), "{b}");
    }

    #[test]
    fn speed_is_limited() {
        assert_eq!(speed_filter(1.25).unwrap(), "atempo=1.2500");
        for bad in [0.4, 2.5, f64::NAN] {
            assert!(speed_filter(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_editor_files_are_read_or_stored() {
        assert!(store(b"MZ not a wav").is_err());
        let p = store(b"RIFF....WAVE").unwrap();
        assert!(inside_edit_dir(&p).is_ok());
        let outside = tempfile::NamedTempFile::new().unwrap();
        assert!(inside_edit_dir(outside.path()).is_err());
        std::fs::remove_file(p).unwrap();
    }

    #[test]
    fn ringtones_are_short_m4r_or_mp3() {
        let o = |f: &str| AudioOptions::from_json(&serde_json::json!({ "format": f })).unwrap();
        assert_eq!(ringtone_ext(&o("m4a"), Some(30.0)).unwrap(), "m4r");
        assert_eq!(ringtone_ext(&o("mp3"), Some(40.0)).unwrap(), "mp3");
        assert!(ringtone_ext(&o("mp3"), Some(41.0)).is_err());
        assert!(ringtone_ext(&o("flac"), Some(10.0)).is_err());
    }
}

#[cfg(all(test, feature = "integration"))]
mod real {
    use super::*;
    use crate::engines::{ffmpeg, sidecar};
    use serde_json::json;

    #[tokio::test]
    async fn open_speed_and_save_with_the_original_details() {
        let d = tempfile::tempdir().unwrap();
        let song = d.path().join("song.mp3");
        let args: Vec<String> = s(&["-hide_banner", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-metadata", "title=Edit me", "-c:a", "libmp3lame"])
            .into_iter()
            .chain([song.to_string_lossy().into_owned()])
            .collect();
        sidecar::run_capture("ffmpeg", &args).await.unwrap();

        let e = open(&song).await.unwrap();
        assert!(std::fs::read(&e.wav).unwrap().starts_with(b"RIFF"));
        let fast = speed(&e.wav, 2.0).await.unwrap();
        let secs = video::probe(&fast.wav).await.unwrap().duration.unwrap();
        assert!((secs - 2.0).abs() < 0.2, "twice as fast is half as long: {secs}");

        let kept = store(&std::fs::read(&fast.wav).unwrap()).unwrap();
        let out = save(&kept, Some(&song), d.path(), &AudioOptions::from_json(&json!({ "format": "m4a" })).unwrap(), false).await.unwrap();
        assert_eq!(out, d.path().join("song (edited).m4a"));
        let tags = sidecar::run_capture("ffprobe", &ffmpeg::probe_args(&out)).await.unwrap();
        assert!(String::from_utf8_lossy(&tags).contains("Edit me"), "title kept");
        assert!(!kept.exists(), "the stored WAV is removed after saving");

        let tone = store(&std::fs::read(&e.wav).unwrap()).unwrap();
        let ring = save(&tone, Some(&song), d.path(), &AudioOptions::from_json(&json!({ "format": "m4a" })).unwrap(), true).await.unwrap();
        assert_eq!(ring, d.path().join("song (ringtone).m4r"));
        assert!(video::probe(&ring).await.unwrap().audio.is_some());
    }
}
