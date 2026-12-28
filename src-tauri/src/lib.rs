//! Abay All-in-One Tools backend. See docs/DEVELOPER_SPEC.md.

mod commands;
mod engines;
mod error;
mod flavor;
mod fs_utils;
mod jobs;
mod journal;
mod license;

use jobs::{Emit, JobEvent, JobQueue};
use std::sync::Arc;
use tauri::{Emitter, Manager};

/// Free mode runs one job at a time (spec §7.3). Raised for paid licenses in phase 7.
const FREE_MAX_PARALLEL: usize = 1;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be first: a second launch (e.g. clicking the shortcut again) just shows this one.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| commands::background::show_main(app)))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![commands::background::MINIMIZED_ARG]),
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        // Signed auto-updates (public key + endpoint in tauri.conf.json; see docs/RELEASING.md).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            if let Ok(dir) = app.path().resource_dir() {
                engines::sidecar::set_resource_dir(dir);
            }
            if let Ok(dir) = app.path().app_local_data_dir() {
                engines::models::set_dir(dir.join("models"));
                commands::crash::install_panic_hook(dir.join("crashes"));
            }
            app.manage(license::daily::DailyUsage::load(app.path().app_local_data_dir().ok().map(|d| d.join("usage.json"))));
            let handle = app.handle().clone();
            let emit: Emit = Arc::new(move |event| {
                let name = match event {
                    JobEvent::Progress { .. } => "job://progress",
                    JobEvent::Status { .. } => "job://status",
                };
                let _ = handle.emit(name, event);
            });
            app.manage(JobQueue::new(FREE_MAX_PARALLEL, emit));
            app.manage(license::LicenseManager::with_seen(license::device_id(), license::store::load_seen().unwrap_or(chrono::DateTime::<chrono::Utc>::MIN_UTC)));
            app.manage(commands::recorder::Recorder::default());
            app.manage(commands::capture::Capture::default());
            app.manage(commands::background::PendingIntent::default());
            app.manage(commands::settings::load(app.handle()));
            app.manage(journal::Journal::default());
            commands::license::start(app.handle());

            // Background mode: tray + global shortcuts work with the window closed.
            let background = flavor::background_mode();
            if background {
                commands::background::build_tray(app.handle())?;
                commands::background::register_shortcuts_at_startup(app.handle());
                commands::background::init_autostart(app.handle());
            }
            // Started by Windows at login: stay in the tray; otherwise show the window.
            if !background || !std::env::args().any(|a| a == commands::background::MINIMIZED_ARG) {
                commands::background::show_main(app.handle());
            }
            Ok(())
        })
        // Closing the main window keeps the app in the tray (Quit is in the tray menu). The window
        // is destroyed to free memory, unless a job or a Recorder-page recording still needs it.
        .on_window_event(|window, event| {
            if window.label() == "main"
                && flavor::background_mode()
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
            {
                let app = window.app_handle();
                if commands::background::main_busy(app) {
                    api.prevent_close();
                    let _ = window.hide();
                }
                commands::background::first_close_notice(app);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::enqueue_jobs,
            commands::crash::flush_crash_reports,
            commands::crash::send_error_report,
            commands::install_libreoffice,
            commands::model_status,
            commands::settings::daily_left,
            commands::download_model,
            commands::cancel_model_download,
            commands::remove_model,
            commands::pdf_form_fields,
            commands::cancel_job,
            commands::cancel_all,
            commands::list_jobs,
            commands::expand_inputs,
            commands::default_output_dir,
            commands::probe_media,
            commands::audio::audio_open,
            commands::audio::audio_speed,
            commands::audio::audio_store,
            commands::audio::audio_save,
            commands::audio::audio_join,
            commands::audio::audio_tags_read,
            commands::audio::audio_tags_write,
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
            commands::capture::capture_start,
            commands::capture::capture_info,
            commands::capture::capture_finish,
            commands::capture::capture_cancel,
            commands::capture::preview_info,
            commands::capture::preview_action,
            commands::capture::capture_settings,
            commands::capture::set_capture_settings,
            commands::capture::save_annotated,
            commands::capture::image_data_url,
            commands::capture::open_prtscn_settings,
            commands::background::snipping_tool_owns_prtscn,
            commands::background::autostart_enabled,
            commands::background::set_autostart,
            commands::background::capture_shortcuts,
            commands::background::take_intent,
            commands::settings::app_prefs,
            commands::settings::set_app_prefs,
            commands::apps::more_apps,
            journal::journal_dir,
            journal::journal_settings,
            journal::journal_set_settings,
            journal::journal_get_value,
            journal::journal_set_value,
            journal::journal_accounts,
            journal::journal_save_account,
            journal::journal_archive_account,
            journal::journal_delete_account,
            journal::journal_trades,
            journal::journal_save_trade,
            journal::journal_delete_trade,
            journal::mt5::journal_mt5_terminals,
            journal::mt5::journal_mt5_account,
            journal::mt5::journal_mt5_sync,
            journal::import::journal_import_preview,
            journal::import::journal_import,
            journal::notes::journal_save_trade_journal,
            journal::notes::journal_day,
            journal::notes::journal_save_day,
            journal::notes::journal_days_with_notes,
            journal::notes::journal_list_days,
            journal::notes::journal_templates,
            journal::notes::journal_save_template,
            journal::notes::journal_delete_template,
            journal::notes::journal_media,
            journal::notes::journal_add_media,
            journal::notes::journal_add_media_file,
            journal::notes::journal_read_media,
            journal::notes::journal_delete_media,
            journal::playbook::journal_playbooks,
            journal::playbook::journal_save_playbook,
            journal::playbook::journal_delete_playbook,
            journal::playbook::journal_tags,
            journal::playbook::journal_save_tag,
            journal::playbook::journal_delete_tag,
            journal::playbook::journal_filters,
            journal::playbook::journal_save_filter,
            journal::playbook::journal_delete_filter,
            journal::reports::journal_prop_rules,
            journal::reports::journal_save_prop_rules,
            journal::reports::journal_delete_prop_rules,
            journal::reports::journal_save_csv,
            journal::candles::journal_trade_chart,
            journal::candles::journal_compute_excursions,
            journal::candles::journal_candles,
            journal::candles::journal_mt5_symbols,
            journal::access::journal_free_account,
            journal::access::journal_choose_free_account,
            journal::backup::journal_backup,
            journal::backup::journal_auto_backup,
            journal::backup::journal_backups_dir,
            journal::backup::journal_restore,
            journal::cloud::journal_cloud_connect,
            journal::cloud::journal_cloud_status,
            journal::cloud::journal_cloud_disconnect,
            journal::cloud::journal_cloud_backup,
            journal::news::journal_news,
            journal::news::journal_economic_calendar,
            journal::cash::journal_cash,
            journal::cash::journal_save_cash,
            journal::cash::journal_delete_cash,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, event| {
            // Last window closed: keep running in the tray. Only Quit (an explicit exit code) exits.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event
                && flavor::background_mode()
            {
                api.prevent_exit();
            }
        });
}
