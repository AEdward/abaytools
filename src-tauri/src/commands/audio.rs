//! Audio editor commands (see engines::audio_edit). The window loads the editor's WAV through the
//! asset protocol, so each WAV handed to it is allowed there first.

use crate::engines::audio::AudioOptions;
use crate::engines::audio_edit::{self, EditFile};
use crate::engines::audio_join;
use crate::engines::audio_tags::{self, TagEdit, TagInfo, TagResult};
use crate::error::{AppError, AppResult};
use crate::jobs::ToolId;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

fn allow(app: &AppHandle, f: EditFile) -> EditFile {
    let _ = app.asset_protocol_scope().allow_file(&f.wav);
    f
}

#[tauri::command]
pub async fn audio_open(app: AppHandle, path: PathBuf) -> AppResult<EditFile> {
    Ok(allow(&app, audio_edit::open(&path).await?))
}

#[tauri::command]
pub async fn audio_speed(app: AppHandle, wav: PathBuf, factor: f64) -> AppResult<EditFile> {
    Ok(allow(&app, audio_edit::speed(&wav, factor).await?))
}

/// The edited sound, sent by the window as the raw bytes of a WAV file.
#[tauri::command]
pub fn audio_store(request: tauri::ipc::Request<'_>) -> AppResult<PathBuf> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => audio_edit::store(bytes),
        _ => Err(AppError::InvalidOptions("expected the WAV bytes".into())),
    }
}

/// Saving counts as one use of the app on the free plan.
#[tauri::command]
pub async fn audio_save(app: AppHandle, wav: PathBuf, original: Option<PathBuf>, output_dir: PathBuf, options: serde_json::Value, ringtone: Option<bool>) -> AppResult<PathBuf> {
    let o = AudioOptions::from_json(&options)?;
    super::settings::take_daily(&app, ToolId::Audio, 1)?;
    audio_edit::save(&wav, original.as_deref(), &output_dir, &o, ringtone.unwrap_or(false)).await
}

/// Joining counts as one use of the app on the free plan, however many files are joined.
#[tauri::command]
pub async fn audio_join(app: AppHandle, inputs: Vec<PathBuf>, fade: f64, output_dir: PathBuf, options: serde_json::Value) -> AppResult<PathBuf> {
    let o = AudioOptions::from_json(&options)?;
    audio_join::check(inputs.len(), fade, &[])?;
    super::settings::take_daily(&app, ToolId::Audio, 1)?;
    audio_join::join(&inputs, fade, &output_dir, &o).await
}

/// Tags of each file; a file that can't be read comes back as an error string in its place.
#[tauri::command]
pub async fn audio_tags_read(paths: Vec<PathBuf>) -> AppResult<Vec<Result<TagInfo, String>>> {
    if paths.len() > audio_tags::MAX_FILES {
        return Err(AppError::InvalidOptions(format!("choose up to {} files", audio_tags::MAX_FILES)));
    }
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        out.push(audio_tags::read(&p).await.map_err(|e| e.to_string()));
    }
    Ok(out)
}

/// Each saved file counts as one use on the free plan.
#[tauri::command]
pub async fn audio_tags_write(app: AppHandle, edits: Vec<TagEdit>, output_dir: PathBuf) -> AppResult<Vec<TagResult>> {
    if edits.is_empty() || edits.len() > audio_tags::MAX_FILES {
        return Err(AppError::InvalidOptions(format!("choose 1 to {} files", audio_tags::MAX_FILES)));
    }
    super::settings::take_daily(&app, ToolId::Audio, edits.len() as u32)?;
    audio_tags::write(&edits, &output_dir).await
}
