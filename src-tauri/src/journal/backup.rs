//! Backup and restore (spec F-14.2). A backup is one .zip holding `journal.db` (a clean copy made
//! with `VACUUM INTO`) and the `media` folder. It can go to any folder (OneDrive / Google Drive
//! folders work). An automatic backup goes to `backups\` once a day; the newest 7 are kept.
//! Restore first backs up the current data, then swaps the database and media in.

use super::{bad, data_dir, db, db_err, Journal};
use crate::error::{AppError, AppResult};
use rusqlite::Connection;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use tauri::State;

const AUTO_PREFIX: &str = "Auto backup ";
const KEEP_AUTO: usize = 7;

fn zip_err(e: zip::result::ZipError) -> AppError {
    AppError::Other(format!("Backup file problem: {e}"))
}

fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H%M%S").to_string()
}

/// Writes a backup zip of the open database plus `media_dir` into `out`.
pub(crate) fn write_backup(conn: &Connection, media_dir: &Path, out: &Path) -> AppResult<()> {
    use zip::write::SimpleFileOptions;
    let tmp = out.with_extension("db.tmp");
    let _ = std::fs::remove_file(&tmp);
    conn.execute("VACUUM INTO ?1", [tmp.to_string_lossy()]).map_err(db_err)?;
    let result = (|| -> AppResult<()> {
        let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut z = zip::ZipWriter::new(File::create(out)?);
        z.start_file("journal.db", opts).map_err(zip_err)?;
        std::io::copy(&mut File::open(&tmp)?, &mut z)?;
        if media_dir.is_dir() {
            add_dir(&mut z, media_dir, "media", opts)?;
        }
        z.finish().map_err(zip_err)?;
        Ok(())
    })();
    let _ = std::fs::remove_file(&tmp);
    if result.is_err() {
        let _ = std::fs::remove_file(out);
    }
    result
}

fn add_dir(z: &mut zip::ZipWriter<File>, dir: &Path, prefix: &str, opts: zip::write::SimpleFileOptions) -> AppResult<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = format!("{prefix}/{}", entry.file_name().to_string_lossy());
        let path = entry.path();
        if path.is_dir() {
            add_dir(z, &path, &name, opts)?;
        } else if path.is_file() {
            z.start_file(&name, opts).map_err(zip_err)?;
            std::io::copy(&mut File::open(&path)?, z)?;
        }
    }
    Ok(())
}

/// Safe relative path inside the zip: only `journal.db` and `media/...`, no `..` or roots.
fn entry_target(name: &str) -> Option<PathBuf> {
    let p = Path::new(name);
    if !p.components().all(|c| matches!(c, std::path::Component::Normal(_))) {
        return None;
    }
    (name == "journal.db" || name.starts_with("media/")).then(|| p.to_path_buf())
}

/// Unpacks a backup into `into` and checks the database is a journal this app can open.
pub(crate) fn unpack(zip_path: &Path, into: &Path) -> AppResult<()> {
    let mut z = zip::ZipArchive::new(File::open(zip_path)?).map_err(|_| bad("That file isn't an Abay Trading Journal backup."))?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(zip_err)?;
        if f.is_dir() {
            continue;
        }
        let Ok(name) = f.name() else { continue };
        let Some(rel) = entry_target(&name) else { continue };
        let dest = into.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut buf = Vec::new();
        f.read_to_end(&mut buf)?;
        File::create(&dest)?.write_all(&buf)?;
    }
    let db_path = into.join("journal.db");
    if !db_path.is_file() {
        return Err(bad("That file isn't an Abay Trading Journal backup."));
    }
    let conn = Connection::open(&db_path).map_err(db_err)?;
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|_| bad("The backup's database is damaged."))?;
    let has_trades: i64 = conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='trades'", [], |r| r.get(0))
        .map_err(|_| bad("The backup's database is damaged."))?;
    if has_trades == 0 {
        return Err(bad("That file isn't an Abay Trading Journal backup."));
    }
    if version as usize > db::MIGRATIONS.len() {
        return Err(bad("This backup was made by a newer version. Update the app first."));
    }
    Ok(())
}

/// Newest-first list of automatic backups in `dir`.
fn auto_backups(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.extension().is_some_and(|e| e == "zip") && p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(AUTO_PREFIX)))
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v.reverse();
    v
}

/// Makes the daily backup if the newest one is over a day old; keeps the newest 7.
pub(crate) fn auto_backup(conn: &Connection, data: &Path) -> AppResult<Option<PathBuf>> {
    let dir = data.join("backups");
    std::fs::create_dir_all(&dir)?;
    let list = auto_backups(&dir);
    let fresh = list.first().and_then(|p| p.metadata().ok()?.modified().ok()).is_some_and(|m| m.elapsed().map(|e| e.as_secs() < 86_400).unwrap_or(true));
    if fresh {
        return Ok(None);
    }
    let out = dir.join(format!("{AUTO_PREFIX}{}.zip", stamp()));
    write_backup(conn, &data.join("media"), &out)?;
    for old in auto_backups(&dir).into_iter().skip(KEEP_AUTO) {
        let _ = std::fs::remove_file(old);
    }
    Ok(Some(out))
}

#[tauri::command]
pub fn journal_backup(j: State<'_, Journal>, folder: String) -> AppResult<String> {
    let dir = PathBuf::from(folder.trim());
    if !dir.is_dir() {
        return Err(bad("Pick a folder for the backup."));
    }
    let out = dir.join(format!("Abay Trading Journal backup {}.zip", stamp()));
    j.with(|c| write_backup(c, &data_dir().join("media"), &out))?;
    Ok(out.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn journal_auto_backup(j: State<'_, Journal>) -> AppResult<bool> {
    Ok(j.with(|c| auto_backup(c, &data_dir()))?.is_some())
}

#[tauri::command]
pub fn journal_backups_dir() -> String {
    data_dir().join("backups").to_string_lossy().into_owned()
}

/// Replaces the journal with a backup. The current data is backed up to `backups\` first.
#[tauri::command]
pub fn journal_restore(j: State<'_, Journal>, path: String) -> AppResult<()> {
    let zip_path = PathBuf::from(path.trim());
    if !zip_path.is_file() || !zip_path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        return Err(bad("Pick a backup .zip file."));
    }
    let data = data_dir();
    let staging = data.join("restore-tmp");
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging)?;
    if let Err(e) = unpack(&zip_path, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    let safety = data.join("backups").join(format!("Before restore {}.zip", stamp()));
    j.with(|c| write_backup(c, &data.join("media"), &safety))?;
    j.replace(|| {
        for f in ["journal.db", "journal.db-wal", "journal.db-shm"] {
            let p = data.join(f);
            if p.exists() {
                std::fs::remove_file(p)?;
            }
        }
        std::fs::rename(staging.join("journal.db"), data.join("journal.db"))?;
        let media = data.join("media");
        if staging.join("media").is_dir() {
            let _ = std::fs::remove_dir_all(&media);
            std::fs::rename(staging.join("media"), &media)?;
        }
        Ok(())
    })?;
    let _ = std::fs::remove_dir_all(&staging);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("abay-journal-backup-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn backup_round_trips_db_and_media() {
        let d = temp("rt");
        let conn = db::open(&d.join("journal.db")).unwrap();
        conn.execute("INSERT INTO settings(key, value) VALUES ('probe', 'yes')", []).unwrap();
        std::fs::create_dir_all(d.join("media/screenshots")).unwrap();
        std::fs::write(d.join("media/screenshots/a.png"), b"png").unwrap();
        let out = d.join("b.zip");
        write_backup(&conn, &d.join("media"), &out).unwrap();

        let into = d.join("unpacked");
        unpack(&out, &into).unwrap();
        assert_eq!(std::fs::read(into.join("media/screenshots/a.png")).unwrap(), b"png");
        let back = Connection::open(into.join("journal.db")).unwrap();
        let v: String = back.query_row("SELECT value FROM settings WHERE key='probe'", [], |r| r.get(0)).unwrap();
        assert_eq!(v, "yes");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn rejects_unsafe_paths_and_non_backups() {
        assert!(entry_target("../evil.db").is_none());
        assert!(entry_target("/abs/x").is_none());
        assert!(entry_target("other.txt").is_none());
        assert!(entry_target("media/voice/a.webm").is_some());
        let d = temp("bad");
        let p = d.join("x.zip");
        std::fs::write(&p, b"not a zip").unwrap();
        assert!(unpack(&p, &d.join("u")).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn auto_backup_runs_once_a_day() {
        let d = temp("auto");
        let conn = db::open(&d.join("journal.db")).unwrap();
        assert!(auto_backup(&conn, &d).unwrap().is_some());
        assert!(auto_backup(&conn, &d).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&d);
    }
}
