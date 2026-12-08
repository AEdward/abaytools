use super::*;
use serde_json::json;
use std::path::PathBuf;

fn opts(v: serde_json::Value) -> VideoOptions {
    VideoOptions::from_json(&v).unwrap()
}

fn info(video: Option<(u32, u32, f64)>, audio: bool, duration: f64) -> MediaInfo {
    MediaInfo {
        duration: Some(duration),
        size: Some(1000),
        container: "mov,mp4".into(),
        video: video.map(|(width, height, fps)| VideoStream { codec: "h264".into(), width, height, fps: Some(fps) }),
        audio: audio.then(|| AudioStream { codec: "aac".into(), channels: 2, sample_rate: 48000 }),
    }
}

fn args(o: &VideoOptions, i: &MediaInfo, enc: H264Encoder) -> Vec<String> {
    build_convert_args(&PathBuf::from("in put.mkv"), &PathBuf::from("out.part"), o, &EncodeEnv { h264: enc, info: i })
}

/// True if `needle` appears as consecutive items in `hay`.
fn has(hay: &[String], needle: &[&str]) -> bool {
    hay.windows(needle.len()).any(|w| w.iter().zip(needle).all(|(a, b)| a == b))
}

#[test]
fn options_defaults_and_validation() {
    let o = opts(json!({ "format": "mp4" }));
    assert_eq!(o.resolution, Resolution::Keep);
    assert_eq!(o.quality, Quality::Quality { level: Level::Medium });
    assert_eq!(o.audio_kbps, 192);
    for bad in [
        json!({ "format": "xvid" }),
        json!({ "format": "mp4", "fps": 0 }),
        json!({ "format": "mp4", "quality": { "mode": "bitrate", "kbps": 5 } }),
        json!({ "format": "mp4", "audioKbps": 8 }),
        json!({ "format": "mp4", "trim": { "start": 10, "end": 5 } }),
        json!({ "format": "mp4", "trim": { "start": -1 } }),
        json!({ "format": "mp3", "removeAudio": true }),
    ] {
        assert!(VideoOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn mp4_to_mp3_extracts_audio() {
    let a = args(&opts(json!({ "format": "mp3", "audioKbps": 256 })), &info(Some((1920, 1080, 30.0)), true, 60.0), H264Encoder::OpenH264);
    assert!(has(&a, &["-i", "in put.mkv"]), "path stays one argument, spaces and all");
    assert!(has(&a, &["-map", "0:a:0", "-vn"]));
    assert!(has(&a, &["-c:a", "libmp3lame", "-b:a", "256k"]));
    assert!(has(&a, &["-f", "mp3"]));
    assert!(has(&a, &["-progress", "pipe:1", "-nostats"]));
    assert_eq!(a.last().unwrap(), "out.part");
    assert!(!a.iter().any(|x| x == "-c:v"));
}

#[test]
fn mkv_to_mp4_uses_h264_aac_and_faststart() {
    let i = info(Some((1920, 1080, 30.0)), true, 60.0);
    let a = args(&opts(json!({ "format": "mp4" })), &i, H264Encoder::OpenH264);
    assert!(has(&a, &["-c:v", "libopenh264", "-pix_fmt", "yuv420p", "-rc_mode", "bitrate"]));
    assert!(has(&a, &["-b:v", &format!("{}k", h264_kbps(Level::Medium, (1920, 1080), 30.0))]));
    assert!(has(&a, &["-map", "0:v:0", "-map", "0:a:0"]));
    assert!(has(&a, &["-c:a", "aac", "-b:a", "192k"]));
    assert!(has(&a, &["-movflags", "+faststart"]));
    assert!(has(&a, &["-f", "mp4"]));
    // Hardware encoder swaps codec and pixel format only.
    let hw = args(&opts(json!({ "format": "mkv" })), &i, H264Encoder::MediaFoundation);
    assert!(has(&hw, &["-c:v", "h264_mf", "-pix_fmt", "nv12"]));
    assert!(has(&hw, &["-f", "matroska"]));
}

#[test]
fn trim_seeks_before_input_and_limits_duration() {
    let o = opts(json!({ "format": "mp4", "trim": { "start": 10, "end": 25.5 } }));
    let a = args(&o, &info(Some((640, 360, 25.0)), true, 60.0), H264Encoder::OpenH264);
    let ss = a.iter().position(|x| x == "-ss").unwrap();
    let i = a.iter().position(|x| x == "-i").unwrap();
    assert!(ss < i);
    assert_eq!(a[ss + 1], "10.000");
    assert!(has(&a, &["-t", "15.500"]));
    // Only an end: no -ss, -t is the end time.
    let a = args(&opts(json!({ "format": "mp3", "trim": { "end": 5 } })), &info(None, true, 60.0), H264Encoder::OpenH264);
    assert!(!a.iter().any(|x| x == "-ss"));
    assert!(has(&a, &["-t", "5.000"]));
}

#[test]
fn resolution_never_upscales() {
    assert_eq!(output_size((1920, 1080), Resolution::P720), (1280, 720));
    assert_eq!(output_size((640, 360), Resolution::P720), (640, 360));
    assert_eq!(output_size((1081, 721), Resolution::Keep), (1080, 720));
    let a = args(&opts(json!({ "format": "mp4", "resolution": "720" })), &info(Some((1920, 1080, 30.0)), true, 1.0), H264Encoder::OpenH264);
    assert!(has(&a, &["-vf", "scale=-2:720"]));
    let a = args(&opts(json!({ "format": "mp4", "resolution": "1080", "fps": 24 })), &info(Some((1280, 720, 30.0)), true, 1.0), H264Encoder::OpenH264);
    assert!(has(&a, &["-vf", "fps=24,scale=trunc(iw/2)*2:trunc(ih/2)*2"]));
}

#[test]
fn remove_audio_and_silent_sources() {
    let i = info(Some((640, 360, 30.0)), true, 1.0);
    let a = args(&opts(json!({ "format": "mp4", "removeAudio": true })), &i, H264Encoder::OpenH264);
    assert!(a.iter().any(|x| x == "-an"));
    assert!(!has(&a, &["-map", "0:a:0"]));
    // No audio track in the source: do not map one (ffmpeg would fail).
    let a = args(&opts(json!({ "format": "mp4" })), &info(Some((640, 360, 30.0)), false, 1.0), H264Encoder::OpenH264);
    assert!(!has(&a, &["-map", "0:a:0"]));
}

#[test]
fn webm_avi_gif_and_bitrate_mode() {
    let i = info(Some((1280, 720, 30.0)), true, 1.0);
    let a = args(&opts(json!({ "format": "webm", "quality": { "mode": "quality", "level": "high" } })), &i, H264Encoder::Nvenc);
    assert!(has(&a, &["-c:v", "libvpx-vp9"]) && has(&a, &["-crf", "28", "-b:v", "0"]));
    assert!(has(&a, &["-c:a", "libopus"]));
    let a = args(&opts(json!({ "format": "webm", "quality": { "mode": "bitrate", "kbps": 2500 } })), &i, H264Encoder::OpenH264);
    assert!(has(&a, &["-b:v", "2500k"]));
    let a = args(&opts(json!({ "format": "avi" })), &i, H264Encoder::OpenH264);
    assert!(has(&a, &["-c:v", "mpeg4"]) && has(&a, &["-c:a", "libmp3lame"]) && has(&a, &["-f", "avi"]));
    let a = args(&opts(json!({ "format": "gif", "resolution": "480" })), &i, H264Encoder::OpenH264);
    assert!(has(&a, &["-vf", "fps=15,scale=-2:480:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse"]));
    assert!(a.iter().any(|x| x == "-an") && has(&a, &["-f", "gif"]));
}

#[test]
fn audio_formats_codecs() {
    let i = info(None, true, 1.0);
    for (fmt, codec, mux) in [("m4a", "aac", "ipod"), ("wav", "pcm_s16le", "wav"), ("flac", "flac", "flac"), ("ogg", "libvorbis", "ogg"), ("opus", "libopus", "opus")] {
        let a = args(&opts(json!({ "format": fmt })), &i, H264Encoder::OpenH264);
        assert!(has(&a, &["-c:a", codec]), "{fmt}");
        assert!(has(&a, &["-f", mux]), "{fmt}");
        assert_eq!(a.iter().any(|x| x == "-b:a"), !matches!(fmt, "wav" | "flac"), "{fmt}");
    }
}

#[test]
fn h264_bitrate_scales_and_clamps() {
    assert_eq!(h264_kbps(Level::Medium, (1920, 1080), 30.0), 4355);
    assert!(h264_kbps(Level::High, (1920, 1080), 30.0) > h264_kbps(Level::Low, (1920, 1080), 30.0));
    assert_eq!(h264_kbps(Level::Low, (160, 120), 10.0), 300);
}

#[test]
fn probe_parsing() {
    let json = br#"{
      "streams": [
        { "codec_type": "video", "codec_name": "mjpeg", "width": 600, "height": 600, "disposition": { "attached_pic": 1 } },
        { "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "avg_frame_rate": "30000/1001", "disposition": { "attached_pic": 0 } },
        { "codec_type": "audio", "codec_name": "aac", "channels": 2, "sample_rate": "48000" }
      ],
      "format": { "format_name": "mov,mp4,m4a", "duration": "12.500000", "size": "1048576" }
    }"#;
    let m = parse_probe(json).unwrap();
    let v = m.video.unwrap();
    assert_eq!((v.codec.as_str(), v.width, v.height), ("h264", 1920, 1080));
    assert!((v.fps.unwrap() - 29.97).abs() < 0.01);
    assert_eq!(m.audio.unwrap().sample_rate, 48000);
    assert_eq!((m.duration, m.size), (Some(12.5), Some(1_048_576)));
    // Audio file with cover art: no video stream.
    let mp3 = br#"{ "streams": [ { "codec_type": "audio", "codec_name": "mp3", "channels": 2, "sample_rate": "44100" },
        { "codec_type": "video", "codec_name": "png", "disposition": { "attached_pic": 1 } } ], "format": { "format_name": "mp3" } }"#;
    assert!(parse_probe(mp3).unwrap().video.is_none());
    assert!(parse_probe(br#"{ "streams": [], "format": {} }"#).is_err());
}

#[test]
fn progress_lines_and_trimmed_duration() {
    assert_eq!(parse_progress_us("out_time_us=1500000"), Some(1_500_000));
    assert_eq!(parse_progress_us("out_time_ms=2000000\n"), Some(2_000_000));
    assert_eq!(parse_progress_us("out_time_us=N/A"), None);
    assert_eq!(parse_progress_us("frame=12"), None);
    assert_eq!(progress_fraction(5_000_000, 10.0), 0.5);
    assert_eq!(progress_fraction(50_000_000, 10.0), 1.0);
    let i = info(None, true, 60.0);
    assert_eq!(output_duration(&i, &Trim { start: Some(10.0), end: Some(25.0) }), Some(15.0));
    assert_eq!(output_duration(&i, &Trim { start: Some(50.0), end: Some(90.0) }), Some(10.0));
    assert_eq!(output_duration(&i, &Trim::default()), Some(60.0));
}

#[test]
fn still_decode_for_heic_avif() {
    let a = still_decode_args(&PathBuf::from("IMG 1.heic"), true);
    assert!(has(&a, &["-i", "IMG 1.heic"]) && has(&a, &["-frames:v", "1"]) && has(&a, &["-c:v", "png", "-f", "image2pipe", "-"]));
    assert!(!a.iter().any(|x| x == "-noautorotate"));
    let a = still_decode_args(&PathBuf::from("x.avif"), false);
    assert!(a.iter().position(|x| x == "-noautorotate") < a.iter().position(|x| x == "-i"));
}

#[test]
fn merge_fits_every_clip_and_fills_missing_sound() {
    let o = opts(json!({ "format": "mp4", "merge": true }));
    let a = info(Some((1920, 1081, 29.97)), true, 10.0);
    let b = info(Some((640, 480, 60.0)), false, 4.5);
    let args = build_merge_args(&[(Path::new("a.mp4"), &a), (Path::new("b mov.mov"), &b)], Path::new("out.part"), &o, H264Encoder::OpenH264);
    assert!(has(&args, &["-i", "a.mp4", "-i", "b mov.mov", "-f", "lavfi", "-t", "4.500", "-i", "anullsrc=r=48000:cl=stereo"]));
    let graph = &args[args.iter().position(|x| x == "-filter_complex").unwrap() + 1];
    assert!(graph.contains("[1:v:0]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080"), "first clip's even size: {graph}");
    assert!(graph.contains("[2:a:0]aresample"), "silence stands in for clip 2's sound");
    assert!(graph.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[cv][ca]"));
    assert!(graph.ends_with("[vout]") && !args.contains(&"-vf".to_string()), "no -vf next to -filter_complex");
    assert!(has(&args, &["-map", "[vout]", "-map", "[ca]"]) && has(&args, &["-c:a", "aac"]));
    assert_eq!(merge_canvas(std::slice::from_ref(&b)), ((640, 480), 60.0));

    let audio_only = opts(json!({ "format": "mp3", "merge": true }));
    let args = build_merge_args(&[(Path::new("a.mp4"), &a), (Path::new("c.mp4"), &a)], Path::new("o"), &audio_only, H264Encoder::OpenH264);
    assert!(has(&args, &["-map", "[ca]", "-vn", "-c:a", "libmp3lame"]));
    assert!(opts(json!({ "format": "mp4", "merge": true })).combines_inputs());
    assert!(VideoOptions::from_json(&json!({ "format": "mp4", "merge": true, "trim": { "start": 1.0 } })).is_err());
}

#[test]
fn subtitles_are_burned_from_a_local_copy() {
    let o = opts(json!({ "format": "mp4", "subtitles": "C:/My Films/talk (en).SRT" }));
    let a = args(&o, &info(Some((1280, 720, 25.0)), true, 10.0), H264Encoder::OpenH264);
    let vf = &a[a.iter().position(|x| x == "-vf").unwrap() + 1];
    assert!(vf.starts_with("subtitles=subs.srt,"), "{vf}");
    assert_eq!(subtitles_filter("ass", Some(12.5)), "setpts=PTS+12.500/TB,subtitles=subs.ass,setpts=PTS-STARTPTS");
    assert_eq!(subtitles_filter("srt", Some(0.0)), "subtitles=subs.srt");
    for bad in [
        json!({ "format": "mp4", "subtitles": "notes.txt" }),
        json!({ "format": "mp3", "subtitles": "a.srt" }),
        json!({ "format": "mp4", "merge": true, "subtitles": "a.srt" }),
    ] {
        assert!(VideoOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn normalize_levels_the_sound() {
    let i = info(Some((640, 360, 25.0)), true, 5.0);
    let a = args(&opts(json!({ "format": "mp3", "normalize": true, "trim": { "start": 1.0, "end": 3.0 } })), &i, H264Encoder::OpenH264);
    assert!(has(&a, &["-vn", "-af", LOUDNORM, "-c:a", "libmp3lame"]));
    let v = args(&opts(json!({ "format": "mp4", "normalize": true })), &i, H264Encoder::OpenH264);
    assert!(has(&v, &["-af", LOUDNORM, "-c:a", "aac"]));
    let silent = args(&opts(json!({ "format": "mp4", "normalize": true, "removeAudio": true })), &i, H264Encoder::OpenH264);
    assert!(!silent.contains(&LOUDNORM.to_string()), "no sound, nothing to level");
    let m = build_merge_args(&[(Path::new("a"), &i), (Path::new("b"), &i)], Path::new("o"), &opts(json!({ "format": "mp3", "merge": true, "normalize": true })), H264Encoder::OpenH264);
    let g = &m[m.iter().position(|x| x == "-filter_complex").unwrap() + 1];
    assert!(g.contains("concat=n=2:v=0:a=1[cr];[cr]loudnorm=I=-16:TP=-1.5:LRA=11[ca]"), "{g}");
}

#[test]
fn av1_option() {
    let o = opts(serde_json::json!({ "format": "mp4", "codec": "av1", "quality": { "mode": "quality", "level": "medium" } }));
    let info = MediaInfo { duration: Some(10.0), size: None, container: "mov".into(), video: Some(VideoStream { codec: "h264".into(), width: 1920, height: 1080, fps: Some(30.0) }), audio: None };
    let a = build_convert_args(Path::new("in.mov"), Path::new("out.part"), &o, &EncodeEnv { h264: H264Encoder::Nvenc, info: &info }).join(" ");
    assert!(a.contains("-c:v libsvtav1 -preset 8 -pix_fmt yuv420p -crf 35"), "{a}");
    assert!(!a.contains("nvenc"), "AV1 never uses the H.264 encoder");
    let bad = VideoOptions::from_json(&serde_json::json!({ "format": "avi", "codec": "av1" }));
    assert!(bad.is_err(), "AVI cannot hold AV1");
}
