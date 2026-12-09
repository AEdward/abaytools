use super::*;
use crate::engines::ffmpeg::{AudioStream, VideoStream};
use serde_json::json;

fn has(hay: &[String], needle: &[&str]) -> bool {
    hay.windows(needle.len()).any(|w| w.iter().zip(needle).all(|(a, b)| a == b))
}

#[test]
fn record_options_validate() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "screen", "x": 0, "y": 0, "width": 1920, "height": 1080 } })).unwrap();
    assert_eq!((o.fps, o.cursor, o.mic.as_deref(), o.system_audio), (30, true, None, false));
    for bad in [
        json!({ "source": { "kind": "screen", "x": 0, "y": 0, "width": 1920, "height": 1080 }, "fps": 25 }),
        json!({ "source": { "kind": "region", "x": 0, "y": 0, "width": 4, "height": 4 } }),
        json!({ "source": { "kind": "window", "title": " " } }),
    ] {
        assert!(RecordOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn capture_args_for_screen_region_and_window() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "region", "x": -1920, "y": 40, "width": 801, "height": 601 }, "fps": 60, "cursor": false })).unwrap();
    let a = capture_args(&o, Path::new("seg 1.mkv"), H264Encoder::OpenH264, Grabber::Gdi);
    assert!(has(&a, &["-f", "gdigrab", "-framerate", "60", "-draw_mouse", "0"]));
    assert!(has(&a, &["-offset_x", "-1920", "-offset_y", "40", "-video_size", "800x600", "-i", "desktop"]), "negative offsets for left monitors, even size");
    assert!(has(&a, &["-c:v", "libopenh264", "-pix_fmt", "yuv420p", "-rc_mode", "bitrate", "-b:v", "16000k"]));
    assert!(has(&a, &["-f", "matroska", "-progress", "pipe:1"]) && a.last().unwrap() == "seg 1.mkv");
    assert!(!a.contains(&"-nostdin".to_string()), "stdin stays open for a clean 'q' stop");
    let w = RecordOptions::from_json(&json!({ "source": { "kind": "window", "title": "Notes - Editor" } })).unwrap();
    assert!(has(&capture_args(&w, Path::new("o"), H264Encoder::Nvenc, Grabber::Dda), &["-i", "title=Notes - Editor"]), "windows always use GDI");
}

#[test]
fn desktop_duplication_for_single_monitor() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "region", "x": 10, "y": 20, "width": 801, "height": 600 }, "fps": 30 })).unwrap();
    assert_eq!(pick_grabber(&o.source, 1), Grabber::Dda);
    assert_eq!(pick_grabber(&o.source, 2), Grabber::Gdi);
    assert_eq!(pick_grabber(&Source::Window { title: "x".into() }, 1), Grabber::Gdi);
    assert_eq!(pick_grabber(&Source::Screen { x: -5, y: 0, width: 100, height: 100 }, 1), Grabber::Gdi);
    let a = capture_args(&o, Path::new("o.mkv"), H264Encoder::OpenH264, Grabber::Dda);
    assert!(has(&a, &["-f", "lavfi", "-i", "ddagrab=output_idx=0:framerate=30:draw_mouse=1:offset_x=10:offset_y=20:video_size=800x600"]));
    assert!(has(&a, &["-vf", "hwdownload,format=bgra,scale=trunc(iw/2)*2:trunc(ih/2)*2"]));
    assert!(!a.contains(&"gdigrab".to_string()));
}

#[test]
fn concat_list_escapes_quotes() {
    let l = concat_list(&[PathBuf::from(r"C:\rec\a.mkv"), PathBuf::from("/tmp/it's.mkv")]);
    assert_eq!(l, "file 'C:/rec/a.mkv'\nfile '/tmp/it'\\''s.mkv'\n");
}

#[test]
fn mux_with_zero_one_two_audio_tracks() {
    let list = Path::new("list.txt");
    let none = mux_args(list, &[], Path::new("o.mp4"));
    assert!(none.contains(&"-an".to_string()) && has(&none, &["-c:v", "copy"]));
    let one = mux_args(list, &[PathBuf::from("mic.wav")], Path::new("o.mp4"));
    assert!(has(&one, &["-map", "1:a:0"]) && has(&one, &["-c:a", "aac"]));
    let two = mux_args(list, &[PathBuf::from("mic.wav"), PathBuf::from("sys.wav")], Path::new("o.mp4"));
    assert!(has(&two, &["-filter_complex", "[1:a][2:a]amix=inputs=2:duration=longest:normalize=0[a]", "-map", "[a]"]));
    assert!(has(&two, &["-f", "concat", "-safe", "0", "-i", "list.txt"]));
}

#[test]
fn export_options_and_duration() {
    let o = ExportOptions::from_json(&json!({ "segments": [{ "start": 0, "end": 10 }, { "start": 20, "end": 30, "speed": 2, "muted": true }] })).unwrap();
    assert_eq!(o.duration(), 15.0);
    assert_eq!(o.quality, Level::Medium);
    for bad in [
        json!({ "segments": [] }),
        json!({ "segments": [{ "start": 5, "end": 5 }] }),
        json!({ "segments": [{ "start": 0, "end": 5, "speed": 4 }] }),
    ] {
        assert!(ExportOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn export_filter_trims_speeds_mutes_and_joins() {
    let segs = [Segment { start: 0.0, end: 10.0, speed: 1.0, muted: false }, Segment { start: 20.0, end: 30.0, speed: 2.0, muted: true }];
    let f = export_filter(&segs, true, None);
    assert!(f.contains("[0:v]trim=start=0.000:end=10.000,setpts=(PTS-STARTPTS)/1[v0]"));
    assert!(f.contains("[0:v]trim=start=20.000:end=30.000,setpts=(PTS-STARTPTS)/2[v1]"));
    assert!(f.contains("[0:a]atrim=start=0.000:end=10.000,asetpts=PTS-STARTPTS[a0]"), "no atempo at 1x");
    assert!(f.contains("asetpts=PTS-STARTPTS,atempo=2,volume=0[a1]"));
    assert!(f.contains("[v0][a0][v1][a1]concat=n=2:v=1:a=1[vc][aout]"));
    assert!(f.ends_with("[vc]null[vout]"));
    let silent = export_filter(&segs[..1], false, Some("drawtext=text='x'"));
    assert!(silent.contains("[v0]concat=n=1:v=1:a=0[vc]") && !silent.contains("[0:a]"));
    assert!(silent.ends_with("[vc]drawtext=text='x'[vout]"));
}

#[test]
fn export_args_map_and_encode() {
    let info = MediaInfo {
        duration: Some(60.0),
        size: None,
        container: "mp4".into(),
        video: Some(VideoStream { codec: "h264".into(), width: 1920, height: 1080, fps: Some(30.0) }),
        audio: Some(AudioStream { codec: "aac".into(), channels: 2, sample_rate: 48000 }),
    };
    let o = ExportOptions::from_json(&json!({ "segments": [{ "start": 0, "end": 5 }], "quality": "high" })).unwrap();
    let a = export_args(Path::new("rec.mp4"), Path::new("o.part"), &o, &info, H264Encoder::OpenH264, None);
    assert!(has(&a, &["-map", "[vout]", "-map", "[aout]"]));
    assert!(has(&a, &["-b:v", &format!("{}k", ffmpeg::h264_kbps(Level::High, (1920, 1080), 30.0))]));
    assert!(has(&a, &["-f", "mp4", "-progress", "pipe:1"]));
}

#[test]
fn waveform_peaks() {
    let pcm: Vec<u8> = [0i16, 16384, -32768, 100].iter().flat_map(|v| v.to_le_bytes()).collect();
    assert_eq!(peaks(&pcm, 2), vec![0.5, 1.0]);
    assert_eq!(peaks(&[], 3), vec![0.0; 3]);
    assert_eq!(peaks(&pcm, 8).len(), 8, "more buckets than samples still works");
    assert!(has(&waveform_args(Path::new("r.mp4"), 2000), &["-ac", "1", "-ar", "2000", "-f", "s16le", "-"]));
    assert!(thumbnail_args(Path::new("r.mp4"), 100.0, 20, Path::new("d")).contains(&"fps=0.200000,scale=160:-2".to_string()));
}

/// Spec done-condition (editor part): trim, cut a segment out, speed up a part, mute a part,
/// export MP4 with the free watermark. Uses a generated 10 s clip.
#[cfg(feature = "integration")]
#[tokio::test]
async fn export_cut_speed_mute_watermark() {
    use crate::license::Limits;
    let d = tempfile::tempdir().unwrap();
    let src = d.path().join("Recording.mp4");
    let make: Vec<String> = [
        "-hide_banner", "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=10",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=10",
        "-c:v", "libopenh264", "-c:a", "aac", "-shortest", "-f", "mp4",
    ]
    .iter()
    .map(|s| s.to_string())
    .chain([src.to_string_lossy().into_owned()])
    .collect();
    crate::engines::sidecar::run_capture("ffmpeg", &make).await.unwrap();

    // Keep 1-4 s (trimmed start), cut 4-6 s out, keep 6-10 s at 2x and muted: 3 + 2 = 5 s.
    let o = ExportOptions::from_json(&json!({ "segments": [
        { "start": 1, "end": 4 },
        { "start": 6, "end": 10, "speed": 2, "muted": true }
    ] }))
    .unwrap();
    let out = export(&src, d.path(), &o, &Limits::free(), &|_| {}).await.unwrap();
    assert_eq!(out[0], d.path().join("Recording (edited).mp4"));
    let info = crate::engines::video::probe(&out[0]).await.unwrap();
    let dur = info.duration.unwrap();
    assert!((dur - 5.0).abs() < 0.3, "expected ~5 s, got {dur}");
    assert!(info.audio.is_some() && info.video.unwrap().width == 640);

    // Same edit with an opening and a closing card (Amharic text included): 2 + 5 + 2 = 9 s.
    let o = ExportOptions::from_json(&json!({ "segments": [
        { "start": 1, "end": 4 },
        { "start": 6, "end": 10, "speed": 2, "muted": true }
    ], "intro": { "text": "My tutorial: \"part 1\"\nሰላም", "seconds": 2 }, "outro": { "text": "Thanks, 100%", "seconds": 2 } }))
    .unwrap();
    let out = export(&src, d.path(), &o, &Limits::paid(), &|_| {}).await.unwrap();
    let info = crate::engines::video::probe(&out[0]).await.unwrap();
    let dur = info.duration.unwrap();
    assert!((dur - 9.0).abs() < 0.4, "expected ~9 s with cards, got {dur}");
    assert!(info.audio.is_some());
}

#[test]
fn webcam_overlay_and_camera_list() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "screen", "x": 0, "y": 0, "width": 1920, "height": 1080 }, "camera": "Integrated Camera" })).unwrap();
    let a = capture_args(&o, Path::new("o.mkv"), H264Encoder::OpenH264, Grabber::Gdi);
    assert!(has(&a, &["-f", "dshow", "-rtbufsize", "256M", "-i", "video=Integrated Camera"]));
    let g = &a[a.iter().position(|x| x == "-filter_complex").unwrap() + 1];
    assert!(g.contains("[1:v]scale=-2:270") && g.contains("overlay=W-w-24:H-h-24") && g.ends_with("[v]"), "{g}");
    assert!(!a.contains(&"-vf".to_string()));
    assert!(RecordOptions::from_json(&json!({ "source": { "kind": "screen", "x": 0, "y": 0, "width": 800, "height": 600 }, "camera": "bad\"name" })).is_err());
    let list = "[dshow @ 0x1] \"Integrated Camera\" (video)\n[dshow @ 0x1]   Alternative name \"@device_pnp_x\"\n[dshow @ 0x1] \"Microphone (Realtek)\" (audio)\n[dshow @ 0x1] \"OBS Virtual Camera\" (video)\n";
    assert_eq!(parse_cameras(list), ["Integrated Camera", "OBS Virtual Camera"]);
}

#[test]
fn title_cards_wrap_the_edit() {
    let info = MediaInfo { duration: Some(10.0), size: None, container: "mkv".into(), video: Some(ffmpeg::VideoStream { codec: "h264".into(), width: 1280, height: 720, fps: Some(30.0) }), audio: Some(ffmpeg::AudioStream { codec: "aac".into(), channels: 2, sample_rate: 48000 }) };
    let o = ExportOptions::from_json(&json!({ "segments": [{ "start": 0, "end": 5, "speed": 1 }], "intro": { "text": "My tutorial" }, "outro": { "text": "Thanks", "seconds": 2 } })).unwrap();
    assert!((o.duration() - 10.0).abs() < 1e-9, "5 s + 3 s + 2 s");
    let a = export_args_with_font(Path::new("in.mkv"), Path::new("out.part"), &o, &info, H264Encoder::OpenH264, None, Some(Path::new("C:/Windows/Fonts/arial.ttf")));
    assert!(has(&a, &["-f", "lavfi", "-t", "3.000", "-i", "color=c=0x0B1524:s=1280x720:r=30"]));
    let g = &a[a.iter().position(|x| x == "-filter_complex").unwrap() + 1];
    assert!(g.contains("textfile=intro.txt") && g.contains("textfile=outro.txt") && !g.contains("fontfile='C/Windows/Fonts/arial.ttf'"), "{g}");
    assert!(g.contains(r"fontfile='C\:/Windows/Fonts/arial.ttf'"), "{g}");
    assert!(g.contains("[introv][introa][mainv][maina][outrov][outroa]concat=n=3:v=1:a=1[vc][aout]"), "{g}");
    assert!(g.ends_with("[vc]null[vout]"));
    assert!(ExportOptions::from_json(&json!({ "segments": [{ "start": 0, "end": 5, "speed": 1 }], "intro": { "text": " " } })).is_err());
    assert!(ExportOptions::from_json(&json!({ "segments": [{ "start": 0, "end": 5, "speed": 1 }], "outro": { "text": "x", "seconds": 30 } })).is_err());
}

#[test]
fn linux_x11_capture_args() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "region", "x": 10, "y": 20, "width": 801, "height": 601 }, "camera": "HD Webcam (/dev/video2)" })).unwrap();
    let a = capture_args(&o, Path::new("o.mkv"), H264Encoder::OpenH264, Grabber::X11);
    assert!(has(&a, &["-f", "x11grab", "-framerate", "30", "-draw_mouse", "1", "-video_size", "800x600", "-i"]));
    assert!(a.iter().any(|v| v.ends_with("+10,20")), "display plus offset: {a:?}");
    assert!(has(&a, &["-f", "v4l2", "-i", "/dev/video2"]) && !a.contains(&"dshow".to_string()));
    assert_eq!(x11_input(":1", -5, 7), ":1+0,7");
    assert_eq!(v4l2_device("Cam (/dev/video0)"), "/dev/video0");
    assert_eq!(v4l2_device("odd name"), "odd name");
}

#[test]
fn linux_pulse_sources_and_parec() {
    let text = "Source #0\n\tState: SUSPENDED\n\tName: alsa_output.pci.analog-stereo.monitor\n\tDescription: Monitor of Built-in Audio\nSource #1\n\tName: alsa_input.usb-mic\n\tDescription: USB Microphone\n";
    assert_eq!(parse_pulse_sources(text), vec![("alsa_input.usb-mic".to_string(), "USB Microphone".to_string())]);
    let a = parec_args("@DEFAULT_MONITOR@");
    assert!(has(&a, &["--device=@DEFAULT_MONITOR@", "--raw", "--format=s16le", "--rate=48000", "--channels=2"]));
    let w = raw_to_wav_args(Path::new("m.raw"), Path::new("m.wav"));
    assert!(has(&w, &["-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "m.raw"]) && w.last().unwrap() == "m.wav");
}

#[test]
fn wayland_frames_capture_args() {
    let o = RecordOptions::from_json(&json!({ "source": { "kind": "region", "x": 100, "y": 50, "width": 2000, "height": 601 } })).unwrap();
    let a = frames_capture_args(&o, 1920, 1080, (100, 50, 2000, 601), Path::new("o.mkv"), H264Encoder::OpenH264);
    assert!(has(&a, &["-f", "rawvideo", "-pix_fmt", "rgba", "-video_size", "1920x1080", "-framerate", "30", "-i", "pipe:0"]));
    assert!(has(&a, &["-vf", "crop=1820:600:100:50,format=yuv420p"]), "clipped to the monitor, even size: {a:?}");
    assert!(has(&a, &["-f", "matroska", "-progress", "pipe:1"]) && a.last().unwrap() == "o.mkv");
}
