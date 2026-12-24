//! `#[tauri::command]` functions. Grouped by area.

pub mod apps;
pub mod audio;
pub mod crash;
pub mod background;
pub mod capture;
pub mod cursor_ring;
pub mod license;
pub mod recorder;
pub mod settings;

use crate::engines::models::{self, ModelId};
use crate::engines::compress::{self, CompressOptions, CompressPlan};
use crate::engines::docs::{self, DocOptions};
use crate::engines::pdf;
use crate::engines::qpdf::PdfOptions;
use crate::engines::ffmpeg::{MediaInfo, VideoOptions};
use crate::engines::image::ImageOptions;
use crate::engines::video;
use crate::error::AppResult;
use crate::fs_utils;
use crate::jobs::{runner::runner_for, Job, JobQueue, ToolId};
use crate::license::LicenseManager;
use std::path::PathBuf;
use tauri::State;
use uuid::Uuid;

#[tauri::command]
#[allow(clippy::too_many_arguments)] // Tauri injects each State separately
pub fn enqueue_jobs(
    queue: State<'_, JobQueue>,
    licenses: State<'_, LicenseManager>,
    prefs: State<'_, settings::Prefs>,
    usage: State<'_, crate::license::daily::DailyUsage>,
    tool: ToolId,
    inputs: Vec<PathBuf>,
    options: serde_json::Value,
    output_dir: PathBuf,
) -> AppResult<Vec<Uuid>> {
    for input in &inputs {
        fs_utils::validate_input(input)?;
    }
    fs_utils::ensure_output_dir(&output_dir)?;
    // Free-version limits are enforced here, not in the UI (spec §7.3).
    let limits = prefs.get().apply(licenses.limits_for(tool, chrono::Utc::now()));
    let sizes = inputs.iter().map(|p| std::fs::metadata(p).map(|m| m.len())).collect::<Result<Vec<_>, _>>()?;
    limits.check_batch(&sizes)?;
    // Remember license time between runs (off the UI thread; the keychain can be slow).
    let seen = licenses.seen();
    std::thread::spawn(move || crate::license::store::save_seen(seen));
    // Validate tool options up front so bad options fail the request, not every job.
    let combine = match tool {
        ToolId::Image => {
            let o = ImageOptions::from_json(&options)?;
            if o.remove_background {
                needs_ai(&limits)?;
                models::require(ModelId::Background)?;
            }
            if o.blur_faces {
                needs_ai(&limits)?;
                models::require(ModelId::Faces)?;
            }
            if o.upscale.is_some() {
                needs_ai(&limits)?;
                models::require(ModelId::Upscale)?;
            }
            o.combines_inputs()
        }
        ToolId::Video => {
            let o = VideoOptions::from_json(&options)?;
            if let Some(a) = &o.auto_subtitles {
                needs_ai(&limits)?;
                models::require(a.model.id())?;
            }
            o.combines_inputs()
        }
        ToolId::Compress => {
            CompressOptions::from_json(&options)?;
            false
        }
        ToolId::Docs => {
            DocOptions::from_json(&options)?;
            false
        }
        ToolId::Pdf => {
            let o = PdfOptions::from_json(&options)?;
            if matches!(o, PdfOptions::Summarize { .. } | PdfOptions::Translate { .. }) {
                needs_ai(&limits)?;
                models::require(ModelId::Assistant)?;
            }
            o.combines_inputs()
        }
        ToolId::Screenshot => return Err(crate::error::AppError::InvalidOptions("screenshots are taken with the capture commands".into())),
        ToolId::Audio => {
            crate::engines::audio::AudioOptions::from_json(&options)?;
            false
        }
        ToolId::Recorder => {
            crate::engines::recorder::ExportOptions::from_json(&options)?;
            false
        }
    };
    // Free plan: uses per day (one file = one use). Recorder exports are not counted: the
    // recording itself was (see recorder::start_session).
    if tool != ToolId::Recorder {
        let day = crate::license::daily::day_of(licenses.clock(chrono::Utc::now()));
        usage.take(tool, inputs.len() as u32, limits.daily, &day)?;
    }
    let runner = runner_for(tool, limits);
    Ok(if combine && !inputs.is_empty() {
        vec![queue.enqueue_one(tool, inputs, output_dir, options, runner)]
    } else {
        queue.enqueue(tool, inputs, output_dir, options, runner)
    })
}

#[tauri::command]
pub fn cancel_job(queue: State<'_, JobQueue>, id: Uuid) -> bool {
    queue.cancel(id)
}

#[tauri::command]
pub fn cancel_all(queue: State<'_, JobQueue>) {
    queue.cancel_all()
}

#[tauri::command]
pub fn list_jobs(queue: State<'_, JobQueue>) -> Vec<Job> {
    queue.list()
}

#[tauri::command]
pub fn expand_inputs(paths: Vec<PathBuf>, recursive: bool) -> Vec<PathBuf> {
    fs_utils::expand_inputs(&paths, recursive)
}

#[tauri::command]
pub fn default_output_dir() -> PathBuf {
    fs_utils::default_output_dir()
}

/// Media info (duration, resolution, codecs, size) for the Video Converter file list.
#[tauri::command]
pub async fn probe_media(path: PathBuf) -> AppResult<MediaInfo> {
    fs_utils::validate_input(&path)?;
    video::probe(&path).await
}

/// Video Compressor: output size and resolution estimate for one file, before starting.
#[tauri::command]
pub async fn estimate_compress(path: PathBuf, options: serde_json::Value) -> AppResult<CompressPlan> {
    fs_utils::validate_input(&path)?;
    compress::estimate(&path, &CompressOptions::from_json(&options)?).await
}

/// Document Converter: where LibreOffice is (custom soffice path first), or null if not installed.
#[tauri::command]
pub fn detect_libreoffice(custom: Option<PathBuf>) -> Option<PathBuf> {
    docs::detect_libreoffice(custom.as_deref())
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LoProgress {
    phase: crate::engines::lo_install::Phase,
    done: u64,
    total: u64,
}

/// Document Converter: download, verify and install LibreOffice, then return where it is.
/// Progress goes out as "libreoffice://progress" events.
#[tauri::command]
pub async fn install_libreoffice(app: tauri::AppHandle) -> AppResult<Option<PathBuf>> {
    use tauri::Emitter;
    let last = std::sync::Mutex::new(std::time::Instant::now() - std::time::Duration::from_secs(1));
    crate::engines::lo_install::install(&|phase, done, total| {
        // At most ~10 events a second during the download.
        let mut l = last.lock().unwrap();
        if l.elapsed() >= std::time::Duration::from_millis(100) || done == total {
            *l = std::time::Instant::now();
            let _ = app.emit("libreoffice://progress", LoProgress { phase, done, total });
        }
    })
    .await?;
    Ok(docs::detect_libreoffice(None))
}

/// AI features (automatic subtitles, background removal) are in Pro (spec pricing).
fn needs_ai(limits: &crate::license::Limits) -> AppResult<()> {
    if limits.ai { Ok(()) } else { Err(crate::error::AppError::Limit("AI features (automatic subtitles, background removal, face blurring, upscaling) are in Pro".into())) }
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelProgress {
    id: ModelId,
    done: u64,
    total: u64,
}

static MODEL_CANCEL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Which AI models are downloaded, and their sizes.
#[tauri::command]
pub fn model_status() -> Vec<models::ModelStatus> {
    models::status()
}

/// Downloads one AI model (checked against its pinned SHA-256). Progress goes out as
/// "model://progress" events.
#[tauri::command]
pub async fn download_model(app: tauri::AppHandle, id: ModelId) -> AppResult<()> {
    use std::sync::atomic::Ordering;
    use tauri::Emitter;
    MODEL_CANCEL.store(false, Ordering::SeqCst);
    let last = std::sync::Mutex::new(std::time::Instant::now() - std::time::Duration::from_secs(1));
    models::download(
        id,
        &|done, total| {
            let mut l = last.lock().unwrap();
            if l.elapsed() >= std::time::Duration::from_millis(100) || done == total {
                *l = std::time::Instant::now();
                let _ = app.emit("model://progress", ModelProgress { id, done, total });
            }
        },
        &|| MODEL_CANCEL.load(Ordering::SeqCst),
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub fn cancel_model_download() {
    MODEL_CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
pub fn remove_model(id: ModelId) -> AppResult<()> {
    models::remove(id)
}

/// PDF "Fill & add text": the form fields of a PDF.
#[tauri::command]
pub async fn pdf_form_fields(path: PathBuf) -> AppResult<Vec<crate::engines::pdf_form::FormField>> {
    fs_utils::validate_input(&path)?;
    pdf::form_fields(&path).await
}

/// PDF page editor: a JPEG data URL per page (up to 500 pages), rendered off the UI thread.
#[tauri::command]
pub async fn pdf_thumbnails(path: PathBuf, width: u16) -> AppResult<Vec<String>> {
    fs_utils::validate_input(&path)?;
    let width = width.clamp(40, 400);
    tauri::async_runtime::spawn_blocking(move || pdf::thumbnails(&path, width, 500))
        .await
        .map_err(|e| crate::error::AppError::Other(format!("worker crashed: {e}")))?
}

/// Size of a file in bytes, for "% saved" after compressing.
#[tauri::command]
pub fn file_size(path: PathBuf) -> AppResult<u64> {
    fs_utils::validate_input(&path)?;
    Ok(std::fs::metadata(&path)?.len())
}
