//! Screen Recorder commands: sources, start/pause/resume/stop, and timeline data for the editor.

use crate::engines::capture::{self, Session, State as RecState};
use crate::engines::ffmpeg::H264Encoder;
use crate::engines::recorder::{self, RecordOptions};
use crate::engines::{sidecar, video};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{self, WorkDir};
use crate::jobs::ToolId;
use base64::Engine as _;
use serde::Serialize;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

/// The one recording that can run at a time.
#[derive(Default)]
pub struct Recorder {
    session: Mutex<Option<Session>>,
    /// Set for quick recordings started from a shortcut: Some(true) = make a GIF.
    /// The result then goes to the corner preview instead of the editor.
    quick: std::sync::Mutex<Option<bool>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sources {
    pub supported: bool,
    /// Why recording is unavailable here (e.g. a Linux Wayland session).
    pub reason: Option<String>,
    pub microphones: Vec<String>,
    pub windows: Vec<String>,
    /// Webcams for the overlay (DirectShow names).
    pub cameras: Vec<String>,
}

/// Webcams ffmpeg can open on Windows (from its DirectShow device list).
async fn cameras() -> Vec<String> {
    if cfg!(target_os = "linux") {
        return linux_cameras();
    }
    if !cfg!(windows) {
        return Vec::new();
    }
    let args: Vec<String> = ["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"].map(String::from).to_vec();
    let Ok(mut cmd) = sidecar::command("ffmpeg", &args) else { return Vec::new() };
    // ffmpeg prints the list on stderr and exits with an error; both are expected here.
    match tokio::time::timeout(Duration::from_secs(10), cmd.output()).await {
        Ok(Ok(out)) => recorder::parse_cameras(&String::from_utf8_lossy(&out.stderr)),
        _ => Vec::new(),
    }
}

/// Linux webcams (Video4Linux) as "<name> (/dev/videoN)"; metadata-only nodes are skipped.
fn linux_cameras() -> Vec<String> {
    let Ok(dir) = std::fs::read_dir("/sys/class/video4linux") else { return Vec::new() };
    let mut v: Vec<(String, String)> = dir
        .flatten()
        .filter_map(|e| {
            let node = e.file_name().to_string_lossy().into_owned();
            // Each camera also exposes a second node for metadata; its "index" is not 0.
            let index = std::fs::read_to_string(e.path().join("index")).unwrap_or_else(|_| "0".into());
            (index.trim() == "0").then_some(())?;
            let name = std::fs::read_to_string(e.path().join("name")).ok()?.trim().to_string();
            Some((node.clone(), format!("{name} (/dev/{node})")))
        })
        .collect();
    v.sort();
    v.into_iter().map(|(_, n)| n).collect()
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Tick {
    state: RecState,
    elapsed: f64,
    /// Free-version maximum in seconds, if any.
    limit: Option<u32>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Finished {
    path: Option<PathBuf>,
    error: Option<String>,
    /// True when the free-version time limit ended the recording.
    hit_limit: bool,
}

#[tauri::command]
pub async fn recorder_sources() -> Sources {
    let cams = cameras().await;
    let mut s = tauri::async_runtime::spawn_blocking(|| {
        let reason = capture::recording_supported().err();
        Sources { supported: reason.is_none(), reason, microphones: capture::microphones(), windows: capture::windows(), cameras: vec![] }
    })
    .await
    .unwrap_or(Sources { supported: false, reason: None, microphones: vec![], windows: vec![], cameras: vec![] });
    s.cameras = cams;
    s
}

/// Lets the editor's <video> element read this one file (asset protocol, nothing else).
fn allow_preview(app: &AppHandle, path: &std::path::Path) {
    let _ = app.asset_protocol_scope().allow_file(path);
}

async fn finish(app: &AppHandle, hit_limit: bool) -> AppResult<PathBuf> {
    let rec = app.state::<Recorder>();
    let session = rec.session.lock().await.take().ok_or_else(|| AppError::Other("nothing is being recorded".into()))?;
    super::cursor_ring::hide(app);
    let result = session.finish().await;
    if let Ok(p) = &result {
        allow_preview(app, p);
    }
    if let Some(gif) = rec.quick.lock().unwrap().take() {
        let app2 = app.clone();
        let res = result.as_ref().map(|p| p.clone()).map_err(|e| e.to_string());
        tauri::async_runtime::spawn(async move { super::capture::after_recording(app2, res, gif, hit_limit).await });
        return result;
    }
    let _ = app.emit(
        "recorder://finished",
        Finished { path: result.as_ref().ok().cloned(), error: result.as_ref().err().map(|e| e.to_string()), hit_limit },
    );
    result
}

#[tauri::command]
pub async fn recorder_start(app: AppHandle, options: serde_json::Value, output_dir: PathBuf) -> AppResult<()> {
    start_session(app, RecordOptions::from_json(&options)?, output_dir, None).await
}

/// True while a recording runs (the record shortcut then means "stop").
/// A recording started from the Recorder page (not a quick one) is running: that page shows
/// its controls, so the main window must stay alive. Busy lock = treat as recording.
pub fn recording_in_main(app: &AppHandle) -> bool {
    let rec = app.state::<Recorder>();
    let running = rec.session.try_lock().map(|s| s.is_some()).unwrap_or(true);
    running && rec.quick.lock().unwrap().is_none()
}

pub async fn is_recording(app: &AppHandle) -> bool {
    app.state::<Recorder>().session.lock().await.is_some()
}

pub async fn stop(app: &AppHandle) -> AppResult<PathBuf> {
    finish(app, false).await
}

/// Starts a recording. `quick`: Some(gif) for recordings started from a shortcut.
pub async fn start_session(app: AppHandle, opts: RecordOptions, output_dir: PathBuf, quick: Option<bool>) -> AppResult<()> {
    fs_utils::ensure_output_dir(&output_dir)?;
    if is_recording(&app).await {
        return Err(AppError::Other("a recording is already running".into()));
    }
    super::settings::take_daily(&app, ToolId::Recorder, 1)?;
    let limits = super::settings::effective_limits(&app, ToolId::Recorder);
    let enc = if limits.hardware_encoding { video::h264_encoder().await } else { H264Encoder::OpenH264 };
    let rec = app.state::<Recorder>();
    {
        let mut slot = rec.session.lock().await;
        if slot.is_some() {
            return Err(AppError::Other("a recording is already running".into()));
        }
        let ring = opts.cursor && opts.cursor_ring;
        *slot = Some(Session::start(opts, output_dir, enc).await?);
        *rec.quick.lock().unwrap() = quick;
        if ring {
            super::cursor_ring::show(&app);
        }
    }
    // Ticker: elapsed time for the UI, and the free-version time limit (enforced here, in Rust).
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let rec = app2.state::<Recorder>();
            let (state, elapsed) = match rec.session.lock().await.as_ref() {
                Some(s) => (s.state, s.elapsed().as_secs_f64()),
                None => return,
            };
            let _ = app2.emit("recorder://tick", Tick { state, elapsed, limit: limits.recorder_secs });
            if limits.recorder_secs.is_some_and(|max| elapsed >= max as f64) {
                let _ = finish(&app2, true).await;
                return;
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn recorder_pause(rec: State<'_, Recorder>) -> AppResult<()> {
    match rec.session.lock().await.as_mut() {
        Some(s) => s.pause().await,
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn recorder_resume(rec: State<'_, Recorder>) -> AppResult<()> {
    match rec.session.lock().await.as_mut() {
        Some(s) => s.resume().await,
        None => Ok(()),
    }
}

#[tauri::command]
pub async fn recorder_stop(app: AppHandle) -> AppResult<PathBuf> {
    finish(&app, false).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timeline {
    pub duration: f64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
    /// JPEG data URLs, evenly spaced.
    pub thumbnails: Vec<String>,
    /// 0..1 audio peaks, evenly spaced (empty without audio).
    pub peaks: Vec<f32>,
}

/// Everything the editor needs for one video: length, thumbnails, waveform; also lets the
/// preview player read the file.
#[tauri::command]
pub async fn recorder_timeline(app: AppHandle, path: PathBuf) -> AppResult<Timeline> {
    fs_utils::validate_input(&path)?;
    let info = video::probe(&path).await?;
    let v = info.video.as_ref().ok_or_else(|| AppError::Unsupported("this file has no video".into()))?;
    let duration = info.duration.ok_or_else(|| AppError::Unsupported("the length of this video is unknown".into()))?;
    allow_preview(&app, &path);

    let work = WorkDir::new()?;
    const THUMBS: u32 = 24;
    sidecar::run_capture("ffmpeg", &recorder::thumbnail_args(&path, duration, THUMBS, work.path())).await?;
    let mut thumbnails = Vec::new();
    for i in 1..=THUMBS {
        if let Ok(bytes) = std::fs::read(work.path().join(format!("t{i:03}.jpg"))) {
            thumbnails.push(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)));
        }
    }
    let peaks = if info.audio.is_some() {
        let pcm = sidecar::run_capture("ffmpeg", &recorder::waveform_args(&path, 2000)).await.unwrap_or_default();
        recorder::peaks(&pcm, 600)
    } else {
        Vec::new()
    };
    Ok(Timeline { duration, width: v.width, height: v.height, has_audio: info.audio.is_some(), thumbnails, peaks })
}
