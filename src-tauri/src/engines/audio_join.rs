//! Join several songs or recordings into one file, in list order, optionally fading each into the
//! next. ffmpeg first makes one float WAV (every part resampled to 48 kHz stereo so they fit
//! together), then the converter turns it into the chosen format like any other file.

use super::audio::{self, AudioOptions, Source};
use super::video;
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, TempOutput};
use std::path::{Path, PathBuf};

pub const MAX_FILES: usize = 100;
pub const MAX_FADE: f64 = 10.0;

/// The `-filter_complex` graph: each part made alike, then joined or cross-faded in order.
pub fn join_filter(parts: usize, fade: f64) -> String {
    let mut f: Vec<String> = (0..parts).map(|i| format!("[{i}:a:0]aresample=48000,aformat=sample_fmts=flt:channel_layouts=stereo[a{i}]")).collect();
    if fade > 0.0 {
        let mut last = "a0".to_string();
        for i in 1..parts {
            let out = if i + 1 == parts { "out".to_string() } else { format!("x{i}") };
            f.push(format!("[{last}][a{i}]acrossfade=d={fade:.3}:c1=tri:c2=tri[{out}]"));
            last = out;
        }
    } else {
        let ins: String = (0..parts).map(|i| format!("[a{i}]")).collect();
        f.push(format!("{ins}concat=n={parts}:v=0:a=1[out]"));
    }
    f.join(";")
}

pub fn join_args(inputs: &[PathBuf], output: &Path, fade: f64) -> Vec<String> {
    let mut a: Vec<String> = ["-hide_banner", "-nostdin", "-y"].map(String::from).to_vec();
    for p in inputs {
        a.push("-i".into());
        a.push(p.to_string_lossy().into_owned());
    }
    a.extend(["-filter_complex".into(), join_filter(inputs.len(), fade)]);
    a.extend(["-map", "[out]", "-map_metadata", "-1", "-c:a", "pcm_f32le", "-f", "wav", "-progress", "pipe:1", "-nostats"].map(String::from));
    a.push(output.to_string_lossy().into_owned());
    a
}

/// Checks the list and the fade against how long each part is (a fade can't be longer than a part).
pub fn check(count: usize, fade: f64, durations: &[Option<f64>]) -> AppResult<()> {
    if !(2..=MAX_FILES).contains(&count) {
        return Err(AppError::InvalidOptions(format!("choose 2 to {MAX_FILES} files to join")));
    }
    if !fade.is_finite() || !(0.0..=MAX_FADE).contains(&fade) {
        return Err(AppError::InvalidOptions(format!("the fade must be 0 to {MAX_FADE} seconds")));
    }
    if fade > 0.0 && durations.iter().any(|d| d.is_some_and(|d| d <= fade)) {
        return Err(AppError::InvalidOptions("the fade is longer than one of the files; choose a shorter fade".into()));
    }
    Ok(())
}

/// Saves "<first name> (joined).<ext>" in `output_dir`, never overwriting.
pub async fn join(inputs: &[PathBuf], fade: f64, output_dir: &Path, o: &AudioOptions) -> AppResult<PathBuf> {
    check(inputs.len(), 0.0, &[])?;
    let mut durations = Vec::with_capacity(inputs.len());
    for p in inputs {
        crate::fs_utils::validate_input(p)?;
        let info = video::probe(p).await?;
        if info.audio.is_none() {
            return Err(AppError::Unsupported(format!("{} has no sound", p.file_name().unwrap_or_default().to_string_lossy())));
        }
        durations.push(info.duration);
    }
    check(inputs.len(), fade, &durations)?;
    crate::fs_utils::ensure_output_dir(output_dir)?;

    let dir = std::env::temp_dir().join("abay-audio-join");
    std::fs::create_dir_all(&dir)?;
    let wav = dir.join(format!("{}.wav", uuid::Uuid::new_v4().simple()));
    let result = finish(inputs, fade, &wav, &durations, output_dir, o).await;
    let _ = std::fs::remove_file(&wav);
    result
}

async fn finish(inputs: &[PathBuf], fade: f64, wav: &Path, durations: &[Option<f64>], output_dir: &Path, o: &AudioOptions) -> AppResult<PathBuf> {
    let total = durations.iter().try_fold(0.0, |t, d| d.map(|d| t + d));
    video::run_ffmpeg(&join_args(inputs, wav, fade), total, &|_| {}).await?;
    let stem = format!("{} (joined)", stem_of(&inputs[0]));
    let tmp = TempOutput::new(output_dir, &stem);
    // The parts' own details don't describe the joined file, so none are copied.
    let plain = AudioOptions { keep_tags: false, ..o.clone() };
    video::run_ffmpeg(&audio::build_args(wav, tmp.path(), &plain, &Source::default(), None), total, &|_| {}).await?;
    tmp.persist(output_dir, &stem, o.format.ext())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_in_order_or_fades_each_into_the_next() {
        let plain = join_filter(3, 0.0);
        assert!(plain.contains("[2:a:0]aresample=48000,aformat=sample_fmts=flt:channel_layouts=stereo[a2]"), "{plain}");
        assert!(plain.ends_with("[a0][a1][a2]concat=n=3:v=0:a=1[out]"), "{plain}");
        let faded = join_filter(3, 2.0);
        assert!(faded.contains("[a0][a1]acrossfade=d=2.000:c1=tri:c2=tri[x1];[x1][a2]acrossfade=d=2.000:c1=tri:c2=tri[out]"), "{faded}");
        let a = join_args(&[PathBuf::from("a.mp3"), PathBuf::from("b.flac")], Path::new("j.wav"), 0.0).join(" ");
        assert!(a.contains("-i a.mp3 -i b.flac -filter_complex") && a.contains("-map [out] -map_metadata -1 -c:a pcm_f32le"), "{a}");
    }

    #[test]
    fn list_and_fade_are_checked() {
        assert!(check(1, 0.0, &[]).is_err());
        assert!(check(101, 0.0, &[]).is_err());
        assert!(check(2, 11.0, &[]).is_err());
        assert!(check(2, -1.0, &[]).is_err());
        assert!(check(2, 3.0, &[Some(60.0), Some(2.5)]).is_err(), "fade longer than a part");
        assert!(check(2, 3.0, &[Some(60.0), None]).is_ok());
        assert!(check(2, 0.0, &[Some(1.0), Some(1.0)]).is_ok());
    }
}

#[cfg(all(test, feature = "integration"))]
mod real {
    use super::*;
    use crate::engines::sidecar;
    use serde_json::json;

    async fn tone(dir: &Path, name: &str, secs: u32, mono: bool) -> PathBuf {
        let p = dir.join(name);
        let src = format!("sine=frequency=440:duration={secs}:sample_rate={}", if mono { 22050 } else { 44100 });
        let mut a: Vec<String> = ["-hide_banner", "-y", "-f", "lavfi", "-i", &src].map(String::from).to_vec();
        if !mono {
            a.extend(["-ac", "2"].map(String::from));
        }
        a.push(p.to_string_lossy().into_owned());
        sidecar::run_capture("ffmpeg", &a).await.unwrap();
        p
    }

    #[tokio::test]
    async fn joins_different_files_with_and_without_a_fade() {
        let d = tempfile::tempdir().unwrap();
        let a = tone(d.path(), "one.mp3", 3, false).await;
        let b = tone(d.path(), "two.wav", 2, true).await;
        let o = AudioOptions::from_json(&json!({ "format": "mp3" })).unwrap();
        let out = join(&[a.clone(), b.clone()], 0.0, d.path(), &o).await.unwrap();
        assert_eq!(out, d.path().join("one (joined).mp3"));
        let secs = video::probe(&out).await.unwrap().duration.unwrap();
        assert!((secs - 5.0).abs() < 0.2, "3 s + 2 s: {secs}");
        let faded = join(&[a, b], 1.0, d.path(), &o).await.unwrap();
        let secs = video::probe(&faded).await.unwrap().duration.unwrap();
        assert!((secs - 4.0).abs() < 0.2, "a 1 s fade overlaps: {secs}");
    }
}
