//! Real ffmpeg runs on tiny generated clips. `cargo test --features integration`.
use super::*;
use crate::license::Limits;
use serde_json::json;
use std::sync::Mutex;

/// A 3 s 320x240 clip with a sine tone, made with ffmpeg itself (no fixture files to ship).
async fn make_clip(dir: &Path, name: &str, muxer: &str) -> PathBuf {
    let out = dir.join(name);
    let args: Vec<String> = [
        "-hide_banner", "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25:duration=3",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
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
    let src = make_clip(d.path(), "clip.mp4", "mp4").await;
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
