//! `#[tauri::command]` functions. Grouped by area; tool-specific ones come later.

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
    Ok(queue.enqueue(tool, inputs, output_dir, options, runner_for(tool)))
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
