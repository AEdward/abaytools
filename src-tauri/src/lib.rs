//! Abay Tools backend. See docs/DEVELOPER_SPEC.md.

mod commands;
mod engines;
mod error;
mod fs_utils;
mod jobs;
mod license;

use jobs::{Emit, JobEvent, JobQueue};
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// Free mode runs one job at a time (spec §7.3). Raised for paid licenses in phase 7.
const FREE_MAX_PARALLEL: usize = 1;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            if let Ok(dir) = app.path().resource_dir() {
                engines::sidecar::set_resource_dir(dir);
            }
            let handle = app.handle().clone();
            let emit: Emit = Arc::new(move |event| {
                let name = match event {
                    JobEvent::Progress { .. } => "job://progress",
                    JobEvent::Status { .. } => "job://status",
                };
                let _ = handle.emit(name, event);
            });
            app.manage(JobQueue::new(FREE_MAX_PARALLEL, emit));
            app.manage(license::LicenseManager::new(license::device_id()));
            app.manage(commands::recorder::Recorder::default());
            commands::license::start(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::enqueue_jobs,
            commands::cancel_job,
            commands::cancel_all,
            commands::list_jobs,
            commands::expand_inputs,
            commands::default_output_dir,
            commands::probe_media,
            commands::estimate_compress,
            commands::detect_libreoffice,
            commands::pdf_thumbnails,
            commands::file_size,
            commands::license::license_info,
            commands::license::activate_license,
            commands::license::deactivate_license,
            commands::license::sign_in,
            commands::license::refresh_license,
            commands::recorder::recorder_sources,
            commands::recorder::recorder_start,
            commands::recorder::recorder_pause,
            commands::recorder::recorder_resume,
            commands::recorder::recorder_stop,
            commands::recorder::recorder_timeline,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
