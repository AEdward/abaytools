use super::*;
use crate::engines::ffmpeg::{AudioStream, VideoStream};
use serde_json::json;

fn info(w: u32, h: u32, fps: f64, audio: bool, dur: f64) -> MediaInfo {
    MediaInfo {
        duration: Some(dur),
        size: Some(300_000_000),
        container: "mov,mp4".into(),
        video: Some(VideoStream { codec: "h264".into(), width: w, height: h, fps: Some(fps) }),
        audio: audio.then(|| AudioStream { codec: "aac".into(), channels: 2, sample_rate: 48000 }),
    }
}

fn opts(v: serde_json::Value) -> CompressOptions {
    CompressOptions::from_json(&v).unwrap()
}

#[test]
fn options_validation() {
    assert_eq!(opts(json!({ "mode": { "kind": "target", "mb": 50 } })).audio_kbps, 128);
    for bad in [
        json!({ "mode": { "kind": "target", "mb": 0 } }),
        json!({ "mode": { "kind": "size" } }),
        json!({ "mode": { "kind": "quality", "level": "high" }, "maxHeight": 10 }),
        json!({ "mode": { "kind": "quality", "level": "high" }, "maxFps": 500 }),
        json!({ "mode": { "kind": "quality", "level": "high" }, "audioKbps": 1000 }),
    ] {
        assert!(CompressOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn target_size_bitrate_from_duration() {
    // 50 MB over 300 s: 50*8000*0.96/300 = 1280 kbps total, 128 for audio.
    let p = plan(&info(1920, 1080, 30.0, true, 300.0), &opts(json!({ "mode": { "kind": "target", "mb": 50 } }))).unwrap();
    assert_eq!((p.video_kbps, p.audio_kbps), (1152, 128));
    let est = p.est_bytes as f64;
    assert!(est <= 50_000_000.0 && est > 45_000_000.0, "{est}");
    assert_eq!(p.source_bytes, Some(300_000_000));
}

#[test]
fn tight_target_downscales_and_squeezes_audio() {
    // 10 MB for 10 minutes of 1080p: far below 0.04 bpp at 1080p.
    let p = plan(&info(1920, 1080, 30.0, true, 600.0), &opts(json!({ "mode": { "kind": "target", "mb": 10 } }))).unwrap();
    assert!(p.downscaled && p.height < 1080);
    assert!(p.audio_kbps < 128 && p.audio_kbps >= 48);
    // Impossible target: clear error with a suggested minimum.
    let e = plan(&info(1920, 1080, 30.0, true, 3600.0), &opts(json!({ "mode": { "kind": "target", "mb": 1 } }))).unwrap_err();
    assert!(e.to_string().contains("too small"), "{e}");
}

#[test]
fn generous_target_does_not_waste_bits() {
    let p = plan(&info(640, 360, 30.0, false, 10.0), &opts(json!({ "mode": { "kind": "target", "mb": 500 } }))).unwrap();
    assert_eq!(p.video_kbps, ffmpeg::h264_kbps(Level::High, (640, 360), 30.0));
    assert_eq!(p.audio_kbps, 0, "no audio track, no audio bits");
}

#[test]
fn caps_resolution_and_fps_never_upscale() {
    let o = opts(json!({ "mode": { "kind": "quality", "level": "medium" }, "maxHeight": 720, "maxFps": 30 }));
    let p = plan(&info(1920, 1080, 60.0, true, 10.0), &o).unwrap();
    assert_eq!((p.width, p.height, p.fps), (1280, 720, Some(30.0)));
    let p = plan(&info(640, 480, 25.0, true, 10.0), &o).unwrap();
    assert_eq!((p.width, p.height, p.fps), (640, 480, None));
    assert_eq!(fit_height((1081, 607), None), (1080, 606));
}

#[test]
fn args_and_correction() {
    let p = CompressPlan { width: 1280, height: 720, fps: Some(30.0), video_kbps: 2000, audio_kbps: 128, av1: false, est_bytes: 0, source_bytes: None, downscaled: false };
    let a = build_compress_args(Path::new("my clip.mov"), Path::new("t.part"), &p, H264Encoder::OpenH264, false, None);
    let s = a.join(" ");
    assert!(a.contains(&"my clip.mov".to_string()));
    assert!(s.contains("-vf fps=30,scale=1280:720"));
    assert!(s.contains("-c:v libopenh264 -pix_fmt yuv420p -rc_mode bitrate -b:v 2000k -maxrate 3000k -bufsize 4000k"));
    assert!(!s.contains("allow_skip_frames"));
    let last = build_compress_args(Path::new("a"), Path::new("b"), &p, H264Encoder::OpenH264, true, None).join(" ");
    assert!(last.contains("-allow_skip_frames 1"));
    let hw = build_compress_args(Path::new("a"), Path::new("b"), &p, H264Encoder::Nvenc, true, None).join(" ");
    assert!(!hw.contains("rc_mode"));
    assert!(s.contains("-c:a aac -b:a 128k") && s.contains("-f mp4") && s.ends_with("t.part"));
    // Within target and >= 90% of it: done.
    assert_eq!(correct_bitrate(&p, 50e6, 48_000_000), None);
    // 10% over: lower the bitrate. 40% under: raise it.
    assert!(correct_bitrate(&p, 50e6, 55_000_000).unwrap() < 2000);
    assert!(correct_bitrate(&p, 50e6, 30_000_000).unwrap() > 2000);
}

/// Spec done-condition, scaled down: a clip compressed to a target lands within ±5%.
#[cfg(feature = "integration")]
#[tokio::test]
async fn hits_target_size_within_5_percent() {
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("clip.mp4");
    let make: Vec<String> = [
        "-hide_banner", "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=20",
        "-f", "lavfi", "-i", "anoisesrc=d=20:a=0.3",
        "-c:v", "libopenh264", "-b:v", "12000k", "-c:a", "aac", "-shortest", "-f", "mp4",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([src.to_string_lossy().into_owned()])
    .collect();
    crate::engines::sidecar::run_capture("ffmpeg", &make).await.unwrap();
    let source = std::fs::metadata(&src).unwrap().len();

    let o = opts(json!({ "mode": { "kind": "target", "mb": 3 } }));
    assert!(estimate(&src, &o).await.unwrap().est_bytes <= 3_000_000);
    let out = compress(&src, d.path(), &o, &crate::license::Limits::paid(), &|_| {}).await.unwrap();
    assert_eq!(out[0], d.path().join("clip (compressed).mp4"));
    let size = std::fs::metadata(&out[0]).unwrap().len() as f64;
    assert!((size - 3e6).abs() / 3e6 <= 0.05, "got {size} bytes from {source}");
}

#[test]
fn av1_keeps_the_target_bitrate_without_rate_caps() {
    let p = CompressPlan { width: 1280, height: 720, fps: None, video_kbps: 1500, audio_kbps: 96, av1: true, est_bytes: 0, source_bytes: None, downscaled: false };
    let a = build_compress_args(Path::new("in.mp4"), Path::new("out.part"), &p, H264Encoder::OpenH264, false, None).join(" ");
    assert!(a.contains("-c:v libsvtav1 -preset 8 -pix_fmt yuv420p -b:v 1500k"), "{a}");
    assert!(!a.contains("maxrate") && !a.contains("openh264"), "{a}");
    assert!(a.contains("-f mp4"), "AV1 in MP4 plays in modern browsers and players");
}
