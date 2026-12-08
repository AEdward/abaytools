//! Automatic subtitles: ffmpeg pulls the audio out (16 kHz mono WAV, the trimmed part only),
//! whisper.cpp (bundled, MIT) turns speech into an .srt with the downloaded model.

use super::ffmpeg::Trim;
use super::models::{self, ModelId};
use super::sidecar;
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tokio::io::{AsyncBufReadExt, BufReader};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SpeechModel {
    Standard,
    Better,
}

impl SpeechModel {
    pub fn id(self) -> ModelId {
        match self {
            SpeechModel::Standard => ModelId::SpeechStandard,
            SpeechModel::Better => ModelId::SpeechBetter,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SubsMode {
    /// Only the .srt file (works for audio too; nothing is re-encoded).
    File,
    /// The video with the subtitles drawn on, plus the .srt.
    Burn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoSubtitles {
    pub model: SpeechModel,
    /// "auto" or a language code such as "en", "am", "fr".
    #[serde(default = "auto")]
    pub language: String,
    /// Write English subtitles whatever language is spoken.
    #[serde(default)]
    pub translate: bool,
    pub mode: SubsMode,
}

fn auto() -> String {
    "auto".into()
}

impl AutoSubtitles {
    pub fn validate(&self) -> AppResult<()> {
        let l = self.language.as_str();
        let ok = l == "auto" || ((2..=3).contains(&l.len()) && l.bytes().all(|b| b.is_ascii_lowercase()));
        if ok { Ok(()) } else { Err(AppError::InvalidOptions("unknown subtitle language".into())) }
    }
}

/// ffmpeg: the (trimmed) audio as 16 kHz mono 16-bit WAV, what whisper reads.
pub fn audio_args(input: &Path, wav: &Path, trim: &Trim) -> Vec<String> {
    let mut a: Vec<String> = vec!["-hide_banner".into(), "-nostdin".into(), "-y".into()];
    if let Some(s) = trim.start.filter(|s| *s > 0.0) {
        a.extend(["-ss".into(), format!("{s:.3}")]);
    }
    a.extend(["-i".into(), input.to_string_lossy().into_owned()]);
    if let Some(e) = trim.end {
        a.extend(["-t".into(), format!("{:.3}", e - trim.start.unwrap_or(0.0))]);
    }
    a.extend(["-map".into(), "0:a:0".into(), "-vn".into(), "-ar".into(), "16000".into(), "-ac".into(), "1".into(), "-c:a".into(), "pcm_s16le".into()]);
    a.push(wav.to_string_lossy().into_owned());
    a
}

/// whisper.cpp: `<out_prefix>.srt` from the WAV. `-pp` prints "progress = N%".
pub fn whisper_args(model: &Path, wav: &Path, out_prefix: &Path, o: &AutoSubtitles, threads: usize) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-m".into(),
        model.to_string_lossy().into_owned(),
        "-f".into(),
        wav.to_string_lossy().into_owned(),
        "-osrt".into(),
        "-of".into(),
        out_prefix.to_string_lossy().into_owned(),
        "-l".into(),
        o.language.clone(),
        "-t".into(),
        threads.to_string(),
        "-pp".into(),
        // Shorter lines read better on screen.
        "-ml".into(),
        "60".into(),
        "-sow".into(),
    ];
    if o.translate {
        a.push("-tr".into());
    }
    a
}

/// "whisper_print_progress_callback: progress =  45%" -> 0.45. Pure.
pub fn parse_progress(line: &str) -> Option<f32> {
    let rest = line.split("progress =").nth(1)?;
    rest.trim().trim_end_matches('%').trim().parse::<f32>().ok().map(|p| (p / 100.0).clamp(0.0, 1.0))
}

/// Moves every timestamp in an .srt by `secs` (for burning into a trimmed video, whose
/// subtitle filter works on the source timeline). Pure.
pub fn shift_srt(srt: &str, secs: f64) -> String {
    let ms = (secs * 1000.0).round() as i64;
    srt.lines()
        .map(|l| match l.split_once(" --> ") {
            Some((a, b)) => match (parse_ts(a), parse_ts(b)) {
                (Some(x), Some(y)) => format!("{} --> {}", fmt_ts(x + ms), fmt_ts(y + ms)),
                _ => l.to_string(),
            },
            None => l.to_string(),
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn parse_ts(t: &str) -> Option<i64> {
    let (hms, ms) = t.trim().split_once(',')?;
    let p: Vec<i64> = hms.split(':').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    let [h, m, s] = p[..] else { return None };
    Some(((h * 60 + m) * 60 + s) * 1000 + ms.parse::<i64>().ok()?)
}

fn fmt_ts(ms: i64) -> String {
    let ms = ms.max(0);
    format!("{:02}:{:02}:{:02},{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// Speech -> .srt text (times relative to the trimmed start). `progress` gets 0..1.
pub async fn transcribe(input: &Path, trim: &Trim, o: &AutoSubtitles, work: &Path, progress: &(dyn Fn(f32) + Sync)) -> AppResult<String> {
    o.validate()?;
    let model = models::require(o.model.id())?;
    let wav = work.join("speech.wav");
    super::video::run_ffmpeg(&audio_args(input, &wav, trim), None, &|_| {}).await.map_err(|e| {
        if e.to_string().contains("matches no streams") { AppError::Unsupported("this file has no audio track".into()) } else { e }
    })?;
    progress(0.05);
    let prefix = work.join("subs");
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).min(8);
    let mut cmd = sidecar::command("whisper", &whisper_args(&model, &wav, &prefix, o, threads))?;
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().expect("piped");
    let stderr = child.stderr.take().expect("piped");
    let out_drain = tokio::spawn(sidecar::tail_lines(stdout, 5));
    let mut tail = std::collections::VecDeque::new();
    let mut lines = BufReader::new(stderr).lines();
    while let Some(line) = lines.next_line().await? {
        if let Some(p) = parse_progress(&line) {
            progress(0.05 + p * 0.95);
        } else {
            if tail.len() == 30 {
                tail.pop_front();
            }
            tail.push_back(line);
        }
    }
    let status = child.wait().await?;
    let _ = out_drain.await;
    if !status.success() {
        return Err(AppError::Other(sidecar::error_text("whisper", &Vec::from(tail))));
    }
    let srt = std::fs::read_to_string(prefix.with_extension("srt"))?;
    if srt.trim().is_empty() {
        return Err(AppError::Other("no speech was found in this file".into()));
    }
    Ok(srt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn opts() -> AutoSubtitles {
        AutoSubtitles { model: SpeechModel::Standard, language: "auto".into(), translate: false, mode: SubsMode::File }
    }

    #[test]
    fn audio_args_cut_the_trimmed_part() {
        let a = audio_args(Path::new("in.mp4"), Path::new("s.wav"), &Trim { start: Some(5.0), end: Some(15.0) });
        let j = a.join(" ");
        assert!(j.contains("-ss 5.000 -i in.mp4 -t 10.000"), "{j}");
        assert!(j.ends_with("-ar 16000 -ac 1 -c:a pcm_s16le s.wav"));
        assert!(!audio_args(Path::new("in.mp4"), Path::new("s.wav"), &Trim::default()).contains(&"-ss".to_string()));
    }

    #[test]
    fn whisper_args_and_language() {
        let mut o = opts();
        let a = whisper_args(&PathBuf::from("m.bin"), &PathBuf::from("s.wav"), &PathBuf::from("out"), &o, 4);
        assert_eq!(&a[..4], ["-m", "m.bin", "-f", "s.wav"]);
        assert!(a.windows(2).any(|w| w == ["-l", "auto"]) && !a.contains(&"-tr".into()));
        o.translate = true;
        assert!(whisper_args(&PathBuf::from("m"), &PathBuf::from("s"), &PathBuf::from("o"), &o, 4).contains(&"-tr".into()));
        for bad in ["", "e", "english", "EN", "en;rm"] {
            o.language = bad.into();
            assert!(o.validate().is_err(), "{bad}");
        }
        o.language = "am".into();
        assert!(o.validate().is_ok());
    }

    #[test]
    fn progress_and_shift() {
        assert_eq!(parse_progress("whisper_print_progress_callback: progress =  45%"), Some(0.45));
        assert_eq!(parse_progress("whisper_full: something"), None);
        let srt = "1\n00:00:00,000 --> 00:00:02,160\n Hello\n\n2\n00:59:59,500 --> 01:00:01,000\n Bye";
        let s = shift_srt(srt, 2.5);
        assert!(s.contains("00:00:02,500 --> 00:00:04,660") && s.contains("01:00:02,000 --> 01:00:03,500"), "{s}");
        assert!(s.contains(" Hello"));
    }
}
