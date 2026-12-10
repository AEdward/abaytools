//! Real ffmpeg runs on tiny generated clips. `cargo test --features integration`.
use super::*;
use crate::license::Limits;
use serde_json::json;
use std::sync::Mutex;

/// A 3 s 320x240 clip with a sine tone, made with ffmpeg itself (no fixture files to ship).
async fn make_clip(dir: &Path, name: &str, muxer: &str) -> PathBuf {
    make_clip_of(dir, name, muxer, "320x240", 3).await
}

async fn make_clip_of(dir: &Path, name: &str, muxer: &str, size: &str, secs: u32) -> PathBuf {
    let out = dir.join(name);
    let args: Vec<String> = [
        "-hide_banner", "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", format!("testsrc=size={size}:rate=25:duration={secs}").as_str(),
        "-f", "lavfi", "-i", format!("sine=frequency=440:duration={secs}").as_str(),
        "-c:v", "libopenh264", "-c:a", "aac", "-shortest", "-f", muxer,
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([out.to_string_lossy().into_owned()])
    .collect();
    sidecar::run_capture("ffmpeg", &args).await.unwrap();
    out
}

fn opts(v: serde_json::Value) -> VideoOptions {
    VideoOptions::from_json(&v).unwrap()
}

fn no_temp_left(dir: &Path) -> bool {
    std::fs::read_dir(dir).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".part"))
}

#[tokio::test]
async fn mp4_to_mp3_with_progress() {
    let d = tempfile::tempdir().unwrap();
    let src = make_clip(d.path(), "clip.mp4", "mp4").await;
    let seen = Mutex::new(Vec::new());
    let outs = convert(&src, d.path(), &opts(json!({ "format": "mp3" })), &Limits::paid(), &|p| seen.lock().unwrap().push(p)).await.unwrap();
    assert_eq!(outs, vec![d.path().join("clip.mp3")]);
    let info = probe(&outs[0]).await.unwrap();
    assert!(info.video.is_none() && info.audio.unwrap().codec == "mp3");
    let seen = seen.into_inner().unwrap();
    assert_eq!(*seen.last().unwrap(), 1.0);
    assert!(seen.windows(2).all(|w| w[0] <= w[1]), "progress never goes backwards: {seen:?}");
    assert!(no_temp_left(d.path()));
}

#[tokio::test]
async fn mkv_to_mp4_and_trim() {
    let d = tempfile::tempdir().unwrap();
    let src = make_clip(d.path(), "clip.mkv", "matroska").await;
    let o = opts(json!({ "format": "mp4", "resolution": "1080", "trim": { "start": 1, "end": 2.5 } }));
    let outs = convert(&src, d.path(), &o, &Limits::paid(), &|_| {}).await.unwrap();
    let info = probe(&outs[0]).await.unwrap();
    let v = info.video.unwrap();
    assert_eq!((v.codec.as_str(), v.width, v.height), ("h264", 320, 240), "never upscaled");
    assert_eq!(info.audio.unwrap().codec, "aac");
    let dur = info.duration.unwrap();
    assert!((dur - 1.5).abs() < 0.15, "trimmed to 1.5 s, got {dur}");
    // The source is never overwritten: a second run gets "clip (1).mp4".
    let again = convert(&src, d.path(), &o, &Limits::paid(), &|_| {}).await.unwrap();
    assert_eq!(again[0], d.path().join("clip (1).mp4"));
}

#[tokio::test]
async fn webm_gif_and_audio_only_source() {
    let d = tempfile::tempdir().unwrap();
    let src = make_clip(d.path(), "clip.mp4", "mp4").await;
    for fmt in ["webm", "gif", "wav"] {
        let out = convert(&src, d.path(), &opts(json!({ "format": fmt })), &Limits::paid(), &|_| {}).await.unwrap();
        assert!(std::fs::metadata(&out[0]).unwrap().len() > 0, "{fmt}");
    }
    let wav = d.path().join("clip.wav");
    let err = convert(&wav, d.path(), &opts(json!({ "format": "mp4" })), &Limits::paid(), &|_| {}).await.unwrap_err();
    assert!(matches!(err, AppError::Unsupported(_)));
}

#[tokio::test]
async fn cancel_kills_ffmpeg_and_leaves_no_file() {
    let d = tempfile::tempdir().unwrap();
    // A long, large clip: fast CI machines finished the 3-second one before the 300 ms timeout.
    let src = make_clip_of(d.path(), "clip.mp4", "mp4", "1280x720", 60).await;
    let o = opts(json!({ "format": "webm", "quality": { "mode": "quality", "level": "high" } }));
    // Dropping the future is what job cancellation does.
    let r = tokio::time::timeout(Duration::from_millis(300), convert(&src, d.path(), &o, &Limits::paid(), &|_| {})).await;
    assert!(r.is_err(), "should still be running");
    tokio::time::sleep(Duration::from_secs(2)).await;
    assert!(no_temp_left(d.path()));
    assert!(!d.path().join("clip.webm").exists());
}

#[tokio::test]
async fn damaged_input_is_unsupported() {
    let d = tempfile::tempdir().unwrap();
    let junk = d.path().join("junk.mp4");
    std::fs::write(&junk, b"not a video").unwrap();
    assert!(matches!(convert(&junk, d.path(), &opts(json!({ "format": "mp3" })), &Limits::paid(), &|_| {}).await, Err(AppError::Unsupported(_))));
}

#[tokio::test]
async fn joins_clips_of_different_sizes_with_and_without_sound() {
    let d = tempfile::tempdir().unwrap();
    let a = make_clip(d.path(), "a.mp4", "mp4").await;
    // A second clip: other size, no sound.
    let b = d.path().join("b.mkv");
    let args: Vec<String> = ["-hide_banner", "-y", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=15:duration=1", "-c:v", "libopenh264", "-f", "matroska"]
        .iter().map(|s| s.to_string()).chain([b.to_string_lossy().into_owned()]).collect();
    sidecar::run_capture("ffmpeg", &args).await.unwrap();
    let out_dir = d.path().join("out");
    std::fs::create_dir(&out_dir).unwrap();
    let o = opts(json!({ "format": "mp4", "merge": true }));
    let outs = merge(&[a.clone(), b.clone()], &out_dir, &o, &Limits::free(), &|_| {}).await.unwrap();
    assert_eq!(outs.len(), 1);
    assert!(outs[0].file_name().unwrap().to_string_lossy().contains("(joined)"));
    let info = probe(&outs[0]).await.unwrap();
    let ia = probe(&a).await.unwrap();
    assert!(info.audio.is_some(), "sound kept");
    let v = info.video.unwrap();
    assert_eq!((v.width, v.height), (ia.video.unwrap().width, probe(&a).await.unwrap().video.unwrap().height));
    let total = ia.duration.unwrap() + 1.0;
    assert!((info.duration.unwrap() - total).abs() < 0.5, "{:?} vs {total}", info.duration);
    assert!(no_temp_left(&out_dir));
}

#[tokio::test]
async fn burns_subtitles_with_a_tricky_path_and_trim() {
    let d = tempfile::tempdir().unwrap();
    let clip = make_clip(d.path(), "clip.mp4", "mp4").await;
    let sub_dir = d.path().join("it's [subs], 50%");
    std::fs::create_dir(&sub_dir).unwrap();
    let srt = sub_dir.join("my subs.srt");
    std::fs::write(&srt, "1\n00:00:00,000 --> 00:00:03,000\nHello ሰላም\n").unwrap();
    let out_dir = d.path().join("out");
    std::fs::create_dir(&out_dir).unwrap();
    let o = opts(json!({ "format": "mp4", "subtitles": srt, "trim": { "start": 1.0 } }));
    let outs = convert(&clip, &out_dir, &o, &Limits::free(), &|_| {}).await.unwrap();
    let info = probe(&outs[0]).await.unwrap();
    assert!((info.duration.unwrap() - 2.0).abs() < 0.3, "{:?}", info.duration);
    assert!(no_temp_left(&out_dir));
}

/// Automatic subtitles from real speech (Windows' built-in voice), with the downloaded model:
/// `ABAY_MODELS_DIR=<folder with ggml-base.bin> cargo test --features integration -- --ignored auto_subtitles`.
#[cfg(windows)]
#[tokio::test]
#[ignore]
async fn auto_subtitles_file_and_burn() {
    let d = tempfile::tempdir().unwrap();
    let wav = d.path().join("voice.wav");
    let say = format!(
        "Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('{}'); $s.Speak('Hello and welcome. This video shows how to convert files quickly.'); $s.Dispose()",
        wav.display()
    );
    assert!(std::process::Command::new("powershell.exe").args(["-NoProfile", "-Command", &say]).status().unwrap().success());
    let clip = d.path().join("talk.mp4");
    let args: Vec<String> = ["-hide_banner", "-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=blue:s=320x240:r=25", "-i"]
        .iter()
        .map(|s| s.to_string())
        .chain([wav.to_string_lossy().into_owned()])
        .chain(["-c:v", "libopenh264", "-c:a", "aac", "-shortest"].iter().map(|s| s.to_string()))
        .chain([clip.to_string_lossy().into_owned()])
        .collect();
    sidecar::run_capture("ffmpeg", &args).await.unwrap();

    let auto = |mode: &str| opts(json!({ "format": "mp4", "autoSubtitles": { "model": "standard", "language": "en", "mode": mode } }));
    let outs = convert(&clip, d.path(), &auto("file"), &Limits::paid(), &|_| {}).await.unwrap();
    assert_eq!(outs, vec![d.path().join("talk.srt")]);
    let srt = std::fs::read_to_string(&outs[0]).unwrap().to_lowercase();
    assert!(srt.contains("00:00:00,") && srt.contains("convert files"), "{srt}");

    let seen = Mutex::new(Vec::new());
    let outs = convert(&clip, d.path(), &auto("burn"), &Limits::paid(), &|p| seen.lock().unwrap().push(p)).await.unwrap();
    assert_eq!(outs.len(), 2, "video + .srt: {outs:?}");
    assert!(outs[0].extension().unwrap() == "mp4" && outs[1].extension().unwrap() == "srt");
    assert!(probe(&outs[0]).await.unwrap().video.is_some());
    let seen = seen.into_inner().unwrap();
    assert!(seen.windows(2).all(|w| w[0] <= w[1]) && *seen.last().unwrap() == 1.0, "{seen:?}");
    assert!(no_temp_left(d.path()));
}

#[tokio::test]
async fn av1_makes_a_playable_av1_mp4() {
    let d = tempfile::tempdir().unwrap();
    let src = make_clip(d.path(), "clip.mp4", "mp4").await;
    let outs = convert(&src, d.path(), &opts(json!({ "format": "mp4", "codec": "av1" })), &Limits::paid(), &|_| {}).await.unwrap();
    let info = probe(&outs[0]).await.unwrap();
    assert_eq!(info.video.unwrap().codec, "av1");
    assert!(no_temp_left(d.path()));
}
