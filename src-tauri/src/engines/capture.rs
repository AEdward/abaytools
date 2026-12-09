//! Live screen recording. Windows: ffmpeg gdigrab/ddagrab for video, one segment per pause;
//! cpal (WASAPI) for microphone and system audio (loopback), written to WAV.
//! Linux (X11): ffmpeg x11grab for video; `parec` (PulseAudio or PipeWire) records the microphone
//! and the speakers' monitor as raw audio, only while a segment runs.
//! Linux (Wayland): the screen-share portal (one permission prompt) delivers frames through
//! PipeWire (xcap); they are written to ffmpeg's stdin at the chosen frame rate.
//!
//! Sync: audio is only written while the "active clock" runs. The clock starts when ffmpeg
//! reports its first frame for a segment and stops on pause, so audio and the joined video
//! cover the same time. Loopback delivers nothing while the PC is silent, so missing time is
//! filled with silence.

use super::ffmpeg::H264Encoder;
use super::recorder::{self, Grabber, RecordOptions};
use super::sidecar;
use crate::error::{AppError, AppResult};
use crate::fs_utils::{TempOutput, WorkDir};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Child;

/// Recording time that counts (excludes pauses and ffmpeg start-up).
#[derive(Default)]
pub struct ActiveClock {
    banked: Duration,
    since: Option<Instant>,
}

impl ActiveClock {
    pub fn start(&mut self) {
        self.since.get_or_insert_with(Instant::now);
    }
    pub fn stop(&mut self) {
        if let Some(t) = self.since.take() {
            self.banked += t.elapsed();
        }
    }
    #[cfg_attr(not(windows), allow(dead_code))] // Windows audio path only
    pub fn running(&self) -> bool {
        self.since.is_some()
    }
    pub fn elapsed(&self) -> Duration {
        self.banked + self.since.map_or(Duration::ZERO, |t| t.elapsed())
    }
}

type Clock = Arc<Mutex<ActiveClock>>;

// ---------- audio ----------

/// One WAV file being written from a cpal stream.
#[cfg_attr(not(windows), allow(dead_code))] // Windows audio path only
struct Track {
    path: PathBuf,
    writer: Option<hound::WavWriter<std::io::BufWriter<std::fs::File>>>,
    rate: u32,
    channels: u16,
    frames: u64,
}

#[cfg_attr(not(windows), allow(dead_code))] // Windows audio path only
impl Track {
    /// Writes interleaved samples, first padding with silence up to the active clock
    /// (loopback sends nothing during silence; mic drivers can stall).
    fn push(&mut self, data: &[f32], clock: &ActiveClock) {
        let Some(w) = self.writer.as_mut() else { return };
        let expected = (clock.elapsed().as_secs_f64() * self.rate as f64) as u64;
        let incoming = (data.len() / self.channels.max(1) as usize) as u64;
        // Pad only real gaps (> 100 ms) so normal jitter does not add noise.
        if expected > self.frames + incoming + self.rate as u64 / 10 {
            for _ in 0..(expected - self.frames - incoming) * self.channels as u64 {
                let _ = w.write_sample(0.0f32);
            }
            self.frames = expected - incoming;
        }
        for v in data {
            let _ = w.write_sample(*v);
        }
        self.frames += incoming;
    }

    fn finish(mut self, clock: &ActiveClock) -> Option<PathBuf> {
        let total = (clock.elapsed().as_secs_f64() * self.rate as f64) as u64;
        let mut w = self.writer.take()?;
        for _ in self.frames.min(total)..total {
            for _ in 0..self.channels {
                let _ = w.write_sample(0.0f32);
            }
        }
        w.finalize().ok()?;
        (self.frames > 0).then_some(self.path)
    }
}

/// Audio capture thread handle. cpal streams are not `Send`, so they live on their own thread.
pub struct AudioCapture {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<Vec<PathBuf>>>,
}

impl AudioCapture {
    /// Starts mic and/or system-audio capture into `dir`. Returns an error message for the user
    /// if a requested device cannot be opened.
    pub fn start(dir: &Path, mic: Option<String>, system: bool, clock: Clock) -> AppResult<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<Result<(), String>>();
        let (dir, stop2) = (dir.to_path_buf(), stop.clone());
        let thread = std::thread::spawn(move || audio_thread(&dir, mic, system, clock, stop2, ready_tx));
        match ready_rx.recv_timeout(Duration::from_secs(10)) {
            Ok(Ok(())) => Ok(Self { stop, thread: Some(thread) }),
            Ok(Err(msg)) => {
                let _ = thread.join();
                Err(AppError::Other(msg))
            }
            Err(_) => Err(AppError::Other("the audio devices did not respond".into())),
        }
    }

    /// Stops capture and returns the WAV files that received audio.
    pub fn finish(mut self) -> Vec<PathBuf> {
        self.stop.store(true, Ordering::SeqCst);
        self.thread.take().and_then(|t| t.join().ok()).unwrap_or_default()
    }
}

impl Drop for AudioCapture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

#[cfg(windows)]
fn audio_thread(dir: &Path, mic: Option<String>, system: bool, clock: Clock, stop: Arc<AtomicBool>, ready: std::sync::mpsc::Sender<Result<(), String>>) -> Vec<PathBuf> {
    use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
    let host = cpal::default_host();
    let mut streams = Vec::new();
    let mut tracks: Vec<Arc<Mutex<Option<Track>>>> = Vec::new();

    let mut open = |device: cpal::Device, config: cpal::SupportedStreamConfig, name: &str| -> Result<(), String> {
        let path = dir.join(format!("{name}.wav"));
        let spec = hound::WavSpec { channels: config.channels(), sample_rate: config.sample_rate().0, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
        let writer = hound::WavWriter::create(&path, spec).map_err(|e| format!("could not create the {name} recording: {e}"))?;
        let track = Arc::new(Mutex::new(Some(Track { path, writer: Some(writer), rate: spec.sample_rate, channels: spec.channels, frames: 0 })));
        let (t, c) = (track.clone(), clock.clone());
        let on_data = move |data: &[f32]| {
            let clock = c.lock().unwrap();
            if clock.running()
                && let Some(track) = t.lock().unwrap().as_mut()
            {
                track.push(data, &clock);
            }
        };
        let err = |e| eprintln!("audio stream error: {e}");
        let stream = match config.sample_format() {
            cpal::SampleFormat::F32 => device.build_input_stream(&config.into(), move |d: &[f32], _: &_| on_data(d), err, None),
            cpal::SampleFormat::I16 => device.build_input_stream(
                &config.into(),
                move |d: &[i16], _: &_| on_data(&d.iter().map(|v| *v as f32 / 32768.0).collect::<Vec<_>>()),
                err,
                None,
            ),
            other => return Err(format!("unsupported audio format {other:?}")),
        }
        .map_err(|e| format!("could not open the {name} device: {e}"))?;
        stream.play().map_err(|e| format!("could not start the {name} device: {e}"))?;
        streams.push(stream);
        tracks.push(track);
        Ok(())
    };

    let result = (|| {
        if let Some(name) = &mic {
            let dev = host
                .input_devices()
                .map_err(|e| e.to_string())?
                .find(|d| d.name().is_ok_and(|n| &n == name))
                .ok_or_else(|| format!("the microphone \"{name}\" is not connected"))?;
            let cfg = dev.default_input_config().map_err(|e| e.to_string())?;
            open(dev, cfg, "mic")?;
        }
        if system {
            // WASAPI loopback: an input stream on the output device records what the PC plays.
            let dev = host.default_output_device().ok_or("no speakers or headphones found for system audio")?;
            let cfg = dev.default_output_config().map_err(|e| e.to_string())?;
            open(dev, cfg, "system")?;
        }
        Ok(())
    })();
    let ok = result.is_ok();
    let _ = ready.send(result);
    if !ok {
        return Vec::new();
    }
    while !stop.load(Ordering::SeqCst) {
        std::thread::sleep(Duration::from_millis(50));
    }
    drop(streams);
    let clock = clock.lock().unwrap();
    tracks.iter().filter_map(|t| t.lock().unwrap().take().and_then(|t| t.finish(&clock))).collect()
}

#[cfg(not(windows))]
fn audio_thread(_: &Path, _: Option<String>, _: bool, _: Clock, _: Arc<AtomicBool>, ready: std::sync::mpsc::Sender<Result<(), String>>) -> Vec<PathBuf> {
    let _ = ready.send(Err("audio recording is not available on this system yet".into()));
    Vec::new()
}

/// Microphone names for the device picker.
#[cfg(windows)]
pub fn microphones() -> Vec<String> {
    use cpal::traits::{DeviceTrait, HostTrait};
    cpal::default_host().input_devices().map(|ds| ds.filter_map(|d| d.name().ok()).collect()).unwrap_or_default()
}

/// Linux: microphone descriptions from PulseAudio/PipeWire (`pactl`).
#[cfg(target_os = "linux")]
pub fn microphones() -> Vec<String> {
    pulse_sources().into_iter().map(|(_, d)| d).collect()
}

#[cfg(target_os = "linux")]
fn pulse_sources() -> Vec<(String, String)> {
    std::process::Command::new("pactl")
        .args(["list", "sources"])
        .env("LC_ALL", "C")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| recorder::parse_pulse_sources(&String::from_utf8_lossy(&o.stdout)))
        .unwrap_or_default()
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn microphones() -> Vec<String> {
    Vec::new()
}

/// A Linux Wayland session (recording goes through the screen-share portal).
pub fn is_wayland() -> bool {
    cfg!(target_os = "linux")
        && (std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t.eq_ignore_ascii_case("wayland")) || std::env::var_os("WAYLAND_DISPLAY").is_some())
}

/// Wayland frame source: the newest frame of one monitor, kept by a pump thread.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct WaylandFeed {
    recorder: xcap::VideoRecorder,
    latest: Arc<Mutex<Arc<Vec<u8>>>>,
    size: (u32, u32),
    crop: (u32, u32, u32, u32),
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl WaylandFeed {
    /// Opens the portal (the system asks the user which screen to share) and waits for the first frame. Blocking.
    fn open(source: &recorder::Source) -> AppResult<Self> {
        let (x, y, w, h) = match source {
            recorder::Source::Screen { x, y, width, height } | recorder::Source::Region { x, y, width, height } => (*x, *y, *width, *height),
            recorder::Source::Window { .. } => return Err(AppError::Unsupported("on Wayland, record the whole screen or an area (single windows need X11)".into())),
        };
        let xerr = |e: xcap::XCapError| AppError::Other(format!("screen sharing failed: {e}"));
        let monitors = xcap::Monitor::all().map_err(xerr)?;
        let inside = |m: &xcap::Monitor| {
            let (mx, my, mw, mh) = (m.x().unwrap_or(0), m.y().unwrap_or(0), m.width().unwrap_or(0) as i32, m.height().unwrap_or(0) as i32);
            x >= mx && y >= my && x < mx + mw && y < my + mh
        };
        let mon = monitors.iter().find(|m| inside(m)).or(monitors.first()).ok_or_else(|| AppError::Other("no screen found".into()))?;
        let (mx, my) = (mon.x().unwrap_or(0), mon.y().unwrap_or(0));
        let (recorder, frames) = mon.video_recorder().map_err(xerr)?;
        recorder.start().map_err(xerr)?;
        // The user answers the system's "share your screen" prompt first.
        let first = frames
            .recv_timeout(Duration::from_secs(120))
            .map_err(|_| AppError::Other("screen sharing was not allowed (or the system did not answer)".into()))?;
        let size = (first.width, first.height);
        let latest = Arc::new(Mutex::new(Arc::new(first.raw)));
        let keep = latest.clone();
        std::thread::spawn(move || {
            for f in frames {
                if (f.width, f.height) == size {
                    *keep.lock().unwrap() = Arc::new(f.raw);
                }
            }
        });
        let crop = ((x - mx).max(0) as u32, (y - my).max(0) as u32, w, h);
        Ok(Self { recorder, latest, size, crop })
    }
}

impl Drop for WaylandFeed {
    fn drop(&mut self) {
        let _ = self.recorder.stop();
    }
}

/// Whether this system can record the screen; the reason for the user when not.
pub fn recording_supported() -> Result<(), String> {
    if cfg!(windows) {
        return Ok(());
    }
    if cfg!(target_os = "linux") {
        let x11 = std::env::var("DISPLAY").is_ok_and(|d| !d.is_empty());
        return if is_wayland() || x11 { Ok(()) } else { Err("no graphical session found for screen recording".into()) };
    }
    Err("screen recording on this system is not available yet".into())
}

/// Titles of visible top-level windows, for "record a window".
#[cfg(windows)]
pub fn windows() -> Vec<String> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowTextLengthW, GetWindowTextW, IsIconic, IsWindowVisible};
    unsafe extern "system" fn collect(hwnd: HWND, out: LPARAM) -> BOOL {
        // SAFETY: `out` is the &mut Vec passed below; EnumWindows calls us synchronously.
        let titles = unsafe { &mut *(out as *mut Vec<String>) };
        unsafe {
            if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return 1;
            }
            let len = GetWindowTextLengthW(hwnd);
            if len > 0 {
                let mut buf = vec![0u16; len as usize + 1];
                let n = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
                let title = String::from_utf16_lossy(&buf[..n as usize]);
                if !title.trim().is_empty() && title != "Program Manager" {
                    titles.push(title);
                }
            }
        }
        1
    }
    let mut titles: Vec<String> = Vec::new();
    // SAFETY: the callback only touches `titles` while EnumWindows runs.
    unsafe { EnumWindows(Some(collect), &mut titles as *mut _ as LPARAM) };
    titles.sort();
    titles.dedup();
    titles
}

#[cfg(not(windows))]
pub fn windows() -> Vec<String> {
    let mut v: Vec<String> = xcap::Window::all()
        .unwrap_or_default()
        .into_iter()
        .filter(|w| !w.is_minimized().unwrap_or(true))
        .filter_map(|w| w.title().ok())
        .filter(|t| !t.trim().is_empty())
        .collect();
    v.sort();
    v.dedup();
    v
}

/// Linux records a window as its rectangle (x11grab cannot follow a window by title).
#[cfg(not(windows))]
fn window_rect(title: &str) -> AppResult<recorder::Source> {
    let gone = || AppError::Other(format!("the window \"{title}\" is not open any more"));
    let w = xcap::Window::all().map_err(|_| gone())?.into_iter().find(|w| w.title().is_ok_and(|t| t == title)).ok_or_else(gone)?;
    let (x, y, width, height) = (w.x().map_err(|_| gone())?, w.y().map_err(|_| gone())?, w.width().map_err(|_| gone())?, w.height().map_err(|_| gone())?);
    Ok(recorder::Source::Region { x: x.max(0), y: y.max(0), width, height })
}

// ---------- video segments ----------

struct Segment {
    child: Child,
    /// Resolves when ffmpeg captured its first frame.
    started: tokio::sync::oneshot::Receiver<()>,
    err_tail: tokio::task::JoinHandle<Vec<String>>,
    /// Wayland: the task writing frames to ffmpeg's stdin.
    writer: Option<tokio::task::JoinHandle<()>>,
}

/// Number of monitors attached (1 when unknown).
fn monitor_count() -> u32 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CMONITORS};
        // SAFETY: GetSystemMetrics has no preconditions.
        let n = unsafe { GetSystemMetrics(SM_CMONITORS) };
        n.max(1) as u32
    }
    #[cfg(not(windows))]
    1
}

async fn start_segment(o: &RecordOptions, out: &Path, enc: H264Encoder, grabber: Grabber, feed: Option<&WaylandFeed>) -> AppResult<Segment> {
    let args = match feed {
        Some(f) => recorder::frames_capture_args(o, f.size.0, f.size.1, f.crop, out, enc),
        None => recorder::capture_args(o, out, enc, grabber),
    };
    let mut cmd = sidecar::command("ffmpeg", &args)?;
    cmd.stdin(std::process::Stdio::piped());
    let mut child = cmd.spawn()?;
    // Wayland: newest frame on every tick (repeats when the screen is still); ffmpeg ends at EOF.
    let writer = feed.map(|f| {
        let latest = f.latest.clone();
        let mut stdin = child.stdin.take().expect("piped");
        let fps = o.fps;
        tokio::spawn(async move {
            let mut tick = tokio::time::interval(Duration::from_secs_f64(1.0 / fps as f64));
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tick.tick().await;
                let frame = latest.lock().unwrap().clone();
                if stdin.write_all(&frame).await.is_err() {
                    break;
                }
            }
        })
    });
    let stdout = child.stdout.take().expect("piped");
    let stderr = child.stderr.take().expect("piped");
    let err_tail = tokio::spawn(sidecar::tail_lines(stderr, 20));
    let (tx, started) = tokio::sync::oneshot::channel();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        let mut tx = Some(tx);
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(n) = line.strip_prefix("frame=").and_then(|n| n.trim().parse::<u64>().ok())
                && n > 0
                && let Some(tx) = tx.take()
            {
                let _ = tx.send(());
            }
        }
    });
    Ok(Segment { child, started, err_tail, writer })
}

/// Asks ffmpeg to finish ("q" on stdin) so the file is complete; kills it after 10 s.
async fn stop_segment(mut seg: Segment) -> AppResult<()> {
    if let Some(w) = seg.writer.take() {
        // Dropping the writer closes stdin: ffmpeg finishes the file.
        w.abort();
        let _ = w.await;
    }
    if let Some(mut stdin) = seg.child.stdin.take() {
        let _ = stdin.write_all(b"q\n").await;
        let _ = stdin.flush().await;
    }
    match tokio::time::timeout(Duration::from_secs(10), seg.child.wait()).await {
        Ok(Ok(_)) => Ok(()),
        _ => {
            let _ = seg.child.kill().await;
            Ok(())
        }
    }
}

// ---------- session ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Recording,
    Paused,
}

pub struct Session {
    opts: RecordOptions,
    enc: H264Encoder,
    grabber: Grabber,
    work: WorkDir,
    out_dir: PathBuf,
    segments: Vec<PathBuf>,
    current: Option<Segment>,
    audio: Option<AudioCapture>,
    /// Linux: (pulse device, raw file) per track, and the `parec` processes of the running segment.
    pulse: Vec<(String, PathBuf)>,
    parec: Vec<Child>,
    feed: Option<WaylandFeed>,
    pub clock: Clock,
    pub state: State,
}

impl Session {
    pub async fn start(opts: RecordOptions, out_dir: PathBuf, enc: H264Encoder) -> AppResult<Self> {
        recording_supported().map_err(AppError::Unsupported)?;
        #[allow(unused_mut)]
        let mut opts = opts;
        let work = WorkDir::new()?;
        let clock: Clock = Arc::default();
        let mut pulse = Vec::new();
        let mut feed = None;
        let (audio, grabber) = if cfg!(target_os = "linux") {
            if is_wayland() {
                let source = opts.source.clone();
                feed = Some(tokio::task::spawn_blocking(move || WaylandFeed::open(&source)).await.map_err(|e| AppError::Other(e.to_string()))??);
            }
            #[cfg(not(windows))]
            if feed.is_none()
                && let recorder::Source::Window { title } = &opts.source
            {
                opts.source = window_rect(title)?;
            }
            #[cfg(target_os = "linux")]
            if let Some(mic) = &opts.mic {
                let name = pulse_sources().into_iter().find(|(_, d)| d == mic).map(|(n, _)| n).ok_or_else(|| AppError::Other(format!("the microphone \"{mic}\" is not connected")))?;
                pulse.push((name, work.path().join("mic.raw")));
            }
            if opts.system_audio {
                pulse.push(("@DEFAULT_MONITOR@".to_string(), work.path().join("system.raw")));
            }
            (None, if feed.is_some() { Grabber::Frames } else { Grabber::X11 })
        } else {
            let audio = if opts.mic.is_some() || opts.system_audio {
                Some(AudioCapture::start(work.path(), opts.mic.clone(), opts.system_audio, clock.clone())?)
            } else {
                None
            };
            (audio, recorder::pick_grabber(&opts.source, monitor_count()))
        };
        let mut s = Self { opts, enc, grabber, work, out_dir, segments: Vec::new(), current: None, audio, pulse, parec: Vec::new(), feed, clock, state: State::Recording };
        s.begin_segment().await?;
        Ok(s)
    }

    async fn begin_segment(&mut self) -> AppResult<()> {
        let path = self.work.path().join(format!("seg{:03}.mkv", self.segments.len() + 1));
        let seg = match self.try_segment(&path).await {
            Ok(seg) => seg,
            // Desktop Duplication is unavailable on some PCs (remote desktop, old drivers): use GDI from now on.
            Err(_) if self.grabber == Grabber::Dda => {
                self.grabber = Grabber::Gdi;
                self.try_segment(&path).await?
            }
            Err(e) => return Err(e),
        };
        self.clock.lock().unwrap().start();
        self.segments.push(path);
        self.current = Some(seg);
        self.start_parec()?;
        Ok(())
    }

    /// Linux: one `parec` per track, appending raw audio to that track's file (pauses simply
    /// record nothing, like the video). Started once the video has its first frame.
    fn start_parec(&mut self) -> AppResult<()> {
        for (device, raw) in &self.pulse {
            let file = std::fs::OpenOptions::new().create(true).append(true).open(raw)?;
            let child = tokio::process::Command::new("parec")
                .args(recorder::parec_args(device))
                .stdin(std::process::Stdio::null())
                .stdout(file)
                .stderr(std::process::Stdio::null())
                .kill_on_drop(true)
                .spawn()
                .map_err(|_| AppError::Other("recording sound needs PulseAudio or PipeWire (the \"parec\" program, in pulseaudio-utils)".into()))?;
            self.parec.push(child);
        }
        Ok(())
    }

    /// Starts ffmpeg and waits for its first frame (start-up), so time and audio count from there.
    async fn try_segment(&self, path: &Path) -> AppResult<Segment> {
        let mut seg = start_segment(&self.opts, path, self.enc, self.grabber, self.feed.as_ref()).await?;
        let started = tokio::time::timeout(Duration::from_secs(15), &mut seg.started).await;
        if !matches!(started, Ok(Ok(()))) {
            let _ = seg.child.kill().await;
            let tail = seg.err_tail.await.unwrap_or_default();
            return Err(AppError::Other(sidecar::error_text("Screen capture", &tail)));
        }
        Ok(seg)
    }

    pub async fn pause(&mut self) -> AppResult<()> {
        if self.state == State::Paused {
            return Ok(());
        }
        self.clock.lock().unwrap().stop();
        for mut p in self.parec.drain(..) {
            let _ = p.kill().await;
        }
        if let Some(seg) = self.current.take() {
            stop_segment(seg).await?;
        }
        self.state = State::Paused;
        Ok(())
    }

    pub async fn resume(&mut self) -> AppResult<()> {
        if self.state == State::Recording {
            return Ok(());
        }
        self.begin_segment().await?;
        self.state = State::Recording;
        Ok(())
    }

    pub fn elapsed(&self) -> Duration {
        self.clock.lock().unwrap().elapsed()
    }

    /// Ends the recording and writes `Recording <date time>.mp4` into the output folder.
    pub async fn finish(mut self) -> AppResult<PathBuf> {
        self.pause().await?;
        self.feed = None; // ends screen sharing
        let mut audio = self.audio.take().map(|a| a.finish()).unwrap_or_default();
        for (_, raw) in &self.pulse {
            if std::fs::metadata(raw).is_ok_and(|m| m.len() > 0) {
                let wav = raw.with_extension("wav");
                let cmd = sidecar::command("ffmpeg", &recorder::raw_to_wav_args(raw, &wav))?;
                sidecar::run_with_timeout(cmd, "ffmpeg", sidecar::ENGINE_TIMEOUT).await?;
                audio.push(wav);
            }
        }
        let list = self.work.path().join("segments.txt");
        std::fs::write(&list, recorder::concat_list(&self.segments))?;
        let name = format!("Recording {}", chrono::Local::now().format("%Y-%m-%d %H-%M-%S"));
        let tmp = TempOutput::new(&self.out_dir, &name);
        let cmd = sidecar::command("ffmpeg", &recorder::mux_args(&list, &audio, tmp.path()))?;
        sidecar::run_with_timeout(cmd, "ffmpeg", sidecar::ENGINE_TIMEOUT).await?;
        tmp.persist(&self.out_dir, &name, "mp4")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_clock_excludes_pauses() {
        let mut c = ActiveClock::default();
        assert!(!c.running());
        c.start();
        std::thread::sleep(Duration::from_millis(30));
        c.stop();
        let banked = c.elapsed();
        std::thread::sleep(Duration::from_millis(30));
        assert_eq!(c.elapsed(), banked, "paused time does not count");
        c.start();
        c.start(); // idempotent
        assert!(c.running() && c.elapsed() >= banked);
    }

    #[test]
    fn track_pads_silence_for_gaps() {
        let d = tempfile::tempdir().unwrap();
        let path = d.path().join("t.wav");
        let spec = hound::WavSpec { channels: 1, sample_rate: 1000, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
        let mut t = Track { path: path.clone(), writer: Some(hound::WavWriter::create(&path, spec).unwrap()), rate: 1000, channels: 1, frames: 0 };
        let mut clock = ActiveClock::default();
        clock.start();
        std::thread::sleep(Duration::from_millis(400)); // 400 ms of silence from loopback
        t.push(&[0.5; 10], &clock);
        assert!(t.frames >= 400, "gap filled: {}", t.frames);
        clock.stop();
        let out = t.finish(&clock).unwrap();
        let len = hound::WavReader::open(out).unwrap().duration();
        assert!((390..=520).contains(&len), "file covers the active time: {len}");
    }

    /// Linux X11 end to end: record, pause, resume, stop; the MP4 has video and computer sound.
    /// CI runs it under Xvfb with a PulseAudio null sink: `cargo test -- --ignored linux_x11`.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    #[ignore]
    async fn linux_x11_recording_with_sound() {
        let out = tempfile::tempdir().unwrap();
        let opts = RecordOptions::from_json(&serde_json::json!({
            "source": { "kind": "region", "x": 0, "y": 0, "width": 320, "height": 240 },
            "systemAudio": true
        }))
        .unwrap();
        let mut s = Session::start(opts, out.path().to_path_buf(), H264Encoder::OpenH264).await.expect("recording starts");
        tokio::time::sleep(Duration::from_secs(2)).await;
        s.pause().await.unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        s.resume().await.unwrap();
        tokio::time::sleep(Duration::from_secs(2)).await;
        let mp4 = s.finish().await.expect("recording saved");
        let probe = sidecar::run_capture("ffprobe", &["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0"].map(String::from).iter().cloned().chain([mp4.to_string_lossy().into_owned()]).collect::<Vec<_>>()).await.unwrap();
        let kinds = String::from_utf8_lossy(&probe);
        assert!(kinds.contains("video") && kinds.contains("audio"), "streams: {kinds}");
    }
}
