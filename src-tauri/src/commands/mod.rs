//! `#[tauri::command]` functions. Grouped by area; tool-specific ones come later.

use crate::engines::compress::{self, CompressOptions, CompressPlan};
use crate::engines::docs::{self, DocOptions};
use crate::engines::ffmpeg::{MediaInfo, VideoOptions};
use crate::engines::image::ImageOptions;
use crate::engines::video;
use crate::error::AppResult;
use crate::fs_utils;
use crate::jobs::{runner::runner_for, Job, JobQueue, ToolId};
use std::path::PathBuf;
use tauri::State;
use uuid::Uuid;

#[tauri::command]
pub fn enqueue_jobs(
    queue: State<'_, JobQueue>,
    tool: ToolId,
    inputs: Vec<PathBuf>,
    options: serde_json::Value,
    output_dir: PathBuf,
) -> AppResult<Vec<Uuid>> {
    for input in &inputs {
        fs_utils::validate_input(input)?;
    }
    fs_utils::ensure_output_dir(&output_dir)?;
    // Validate tool options up front so bad options fail the request, not every job.
    let combine = match tool {
        ToolId::Image => ImageOptions::from_json(&options)?.combines_inputs(),
        ToolId::Video => {
            VideoOptions::from_json(&options)?;
            false
        }
        ToolId::Compress => {
            CompressOptions::from_json(&options)?;
            false
        }
        ToolId::Docs => {
            DocOptions::from_json(&options)?;
            false
        }
        _ => false,
    };
    let runner = runner_for(tool);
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
