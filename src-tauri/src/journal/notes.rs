//! Phase 3: the trade journal (notes, rating, setup, grade), daily pages, note templates and
//! media (screenshots and voice notes) (docs/TRADING_JOURNAL_SPEC.md F-2, F-3).
//! Media files live in `media/screenshots` and `media/voice`; the database keeps only the name.

use super::{bad, db_err, get_trade, new_id, now, Journal, Trade};
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

/// Biggest screenshot or voice note we accept (25 MB).
const MAX_MEDIA: usize = 25 * 1024 * 1024;

// ---------- trade journal ----------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeJournal {
    pub id: String,
    pub notes: String,
    pub rating: Option<i64>,
    #[serde(default)]
    pub setup: String,
    #[serde(default)]
    pub grade: String,
    #[serde(default)]
    pub playbook_id: Option<String>,
    #[serde(default)]
    pub rules_checked: Vec<usize>,
    #[serde(default)]
    pub tag_ids: Vec<String>,
}

pub fn save_trade_journal(conn: &Connection, j: &TradeJournal) -> AppResult<Trade> {
    get_trade(conn, &j.id)?;
    if let Some(r) = j.rating
        && !(1..=5).contains(&r)
    {
        return Err(bad("Rating must be 1 to 5 stars."));
    }
    if j.setup.chars().count() > 100 || j.grade.chars().count() > 20 || j.notes.len() > 200_000 {
        return Err(bad("Text is too long."));
    }
    // A linked playbook fills the setup name; ticked rules must exist in its checklist.
    let mut setup = j.setup.trim().to_string();
    let mut rules: Vec<usize> = Vec::new();
    if let Some(pid) = &j.playbook_id {
        let pb = super::playbook::get_playbook(conn, pid)?;
        setup = pb.name.clone();
        rules = j.rules_checked.iter().copied().filter(|i| *i < pb.rules.len()).collect();
        rules.sort_unstable();
        rules.dedup();
    }
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute(
        "UPDATE trades SET notes=?2, rating=?3, setup=?4, grade=?5, playbook_id=?6, rules_checked=?7, updated_at=?8 WHERE id=?1",
        params![j.id, j.notes, j.rating, setup, j.grade.trim(), j.playbook_id, serde_json::to_string(&rules).unwrap_or_default(), now()],
    )
    .map_err(db_err)?;
    super::playbook::set_trade_tags(&tx, &j.id, &j.tag_ids)?;
    tx.commit().map_err(db_err)?;
    get_trade(conn, &j.id)
}

// ---------- daily journal ----------

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Day {
    /// YYYY-MM-DD in the journal's time zone.
    pub date: String,
    pub plan: String,
    pub review: String,
    /// 1 (bad) to 5 (great).
    pub mood: Option<i64>,
    pub notes: String,
}

fn valid_date(d: &str) -> AppResult<()> {
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|_| ()).map_err(|_| bad("Invalid date."))
}

pub fn get_day(conn: &Connection, date: &str) -> AppResult<Day> {
    valid_date(date)?;
    let day = conn
        .query_row(
            "SELECT date, plan, review, mood, notes FROM days WHERE date=?1 AND deleted_at IS NULL",
            [date],
            |r| Ok(Day { date: r.get(0)?, plan: r.get(1)?, review: r.get(2)?, mood: r.get(3)?, notes: r.get(4)? }),
        )
        .optional()
        .map_err(db_err)?;
    Ok(day.unwrap_or(Day { date: date.into(), ..Default::default() }))
}

pub fn save_day(conn: &Connection, d: &Day) -> AppResult<Day> {
    valid_date(&d.date)?;
    if let Some(m) = d.mood
        && !(1..=5).contains(&m)
    {
        return Err(bad("Mood must be 1 to 5."));
    }
    if d.plan.len() + d.review.len() + d.notes.len() > 300_000 {
        return Err(bad("Text is too long."));
    }
    conn.execute(
        "INSERT INTO days(date, plan, review, mood, notes, updated_at) VALUES (?1,?2,?3,?4,?5,?6)
         ON CONFLICT(date) DO UPDATE SET plan=?2, review=?3, mood=?4, notes=?5, updated_at=?6, deleted_at=NULL",
        params![d.date, d.plan, d.review, d.mood, d.notes, now()],
    )
    .map_err(db_err)?;
    get_day(conn, &d.date)
}

/// Dates (in a range) that have a written daily page, for the calendar.
pub fn days_with_notes(conn: &Connection, from: &str, to: &str) -> AppResult<Vec<String>> {
    let mut st = conn
        .prepare(
            "SELECT date FROM days WHERE deleted_at IS NULL AND date >= ?1 AND date <= ?2
               AND (plan <> '' OR review <> '' OR notes <> '' OR mood IS NOT NULL) ORDER BY date",
        )
        .map_err(db_err)?;
    let rows = st.query_map([from, to], |r| r.get(0)).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// Every day with something written or a mood, newest first (the Daily journal list).
pub fn list_days(conn: &Connection) -> AppResult<Vec<Day>> {
    let mut st = conn
        .prepare(
            "SELECT date, plan, review, mood, notes FROM days WHERE deleted_at IS NULL
               AND (plan <> '' OR review <> '' OR notes <> '' OR mood IS NOT NULL) ORDER BY date DESC",
        )
        .map_err(db_err)?;
    let rows = st.query_map([], |r| Ok(Day { date: r.get(0)?, plan: r.get(1)?, review: r.get(2)?, mood: r.get(3)?, notes: r.get(4)? })).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

// ---------- templates ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    #[serde(default)]
    pub id: Option<String>,
    pub kind: String,
    pub name: String,
    pub body: String,
    #[serde(default)]
    pub builtin: bool,
}

pub fn list_templates(conn: &Connection) -> AppResult<Vec<Template>> {
    let mut st = conn
        .prepare("SELECT id, kind, name, body, builtin FROM templates WHERE deleted_at IS NULL ORDER BY builtin DESC, name")
        .map_err(db_err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Template { id: r.get(0)?, kind: r.get(1)?, name: r.get(2)?, body: r.get(3)?, builtin: r.get::<_, i64>(4)? != 0 })
        })
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

fn is_builtin(conn: &Connection, id: &str) -> AppResult<bool> {
    let b: Option<i64> =
        conn.query_row("SELECT builtin FROM templates WHERE id=?1", [id], |r| r.get(0)).optional().map_err(db_err)?;
    Ok(b == Some(1))
}

pub fn save_template(conn: &Connection, t: &Template) -> AppResult<Template> {
    if t.kind != "trade" && t.kind != "day" {
        return Err(bad("Unknown template type."));
    }
    let name = t.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Template name must be 1 to 60 characters."));
    }
    if t.body.len() > 50_000 {
        return Err(bad("Template is too long."));
    }
    let id = match &t.id {
        Some(id) => {
            if is_builtin(conn, id)? {
                return Err(bad("Built-in templates can't be changed. Save a copy instead."));
            }
            id.clone()
        }
        None => new_id(),
    };
    conn.execute(
        "INSERT INTO templates(id, kind, name, body, builtin, updated_at) VALUES (?1,?2,?3,?4,0,?5)
         ON CONFLICT(id) DO UPDATE SET kind=?2, name=?3, body=?4, updated_at=?5, deleted_at=NULL",
        params![id, t.kind, name, t.body, now()],
    )
    .map_err(db_err)?;
    Ok(Template { id: Some(id), kind: t.kind.clone(), name: name.into(), body: t.body.clone(), builtin: false })
}

pub fn delete_template(conn: &Connection, id: &str) -> AppResult<()> {
    if is_builtin(conn, id)? {
        return Err(bad("Built-in templates can't be deleted."));
    }
    conn.execute("UPDATE templates SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, now()]).map_err(db_err)?;
    Ok(())
}

// ---------- media ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub id: String,
    pub owner_kind: String,
    pub owner_id: String,
    pub kind: String,
    pub file: String,
    pub created_at: String,
}

fn media_ext(kind: &str, ext: &str) -> AppResult<String> {
    let ext = ext.trim_start_matches('.').to_ascii_lowercase();
    let ok: &[&str] = match kind {
        "screenshot" => &["png", "jpg", "jpeg", "webp", "gif"],
        "voice" => &["webm", "ogg", "wav", "mp3", "m4a"],
        _ => return Err(bad("Unknown media type.")),
    };
    if ok.contains(&ext.as_str()) {
        Ok(ext)
    } else {
        Err(bad("This file type isn't supported."))
    }
}

fn sub_dir(kind: &str) -> &'static str {
    if kind == "voice" {
        "voice"
    } else {
        "screenshots"
    }
}

fn check_owner(conn: &Connection, owner_kind: &str, owner_id: &str) -> AppResult<()> {
    match owner_kind {
        "trade" => get_trade(conn, owner_id).map(|_| ()),
        "day" => valid_date(owner_id),
        "playbook" => super::playbook::get_playbook(conn, owner_id).map(|_| ()),
        _ => Err(bad("Unknown owner.")),
    }
}

/// Saves the bytes as a new media file under `root/media/...` and records it.
pub fn add_media(
    conn: &Connection,
    root: &Path,
    owner_kind: &str,
    owner_id: &str,
    kind: &str,
    ext: &str,
    bytes: &[u8],
) -> AppResult<Media> {
    check_owner(conn, owner_kind, owner_id)?;
    let ext = media_ext(kind, ext)?;
    if bytes.is_empty() || bytes.len() > MAX_MEDIA {
        return Err(bad("The file is empty or bigger than 25 MB."));
    }
    let id = new_id();
    let file = format!("{id}.{ext}");
    let dir = root.join("media").join(sub_dir(kind));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join(&file), bytes)?;
    let created_at = now();
    conn.execute(
        "INSERT INTO media(id, owner_kind, owner_id, kind, file, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        params![id, owner_kind, owner_id, kind, file, created_at],
    )
    .map_err(db_err)?;
    Ok(Media { id, owner_kind: owner_kind.into(), owner_id: owner_id.into(), kind: kind.into(), file, created_at })
}

pub fn list_media(conn: &Connection, owner_kind: &str, owner_id: &str) -> AppResult<Vec<Media>> {
    let mut st = conn
        .prepare(
            "SELECT id, owner_kind, owner_id, kind, file, created_at FROM media
             WHERE owner_kind=?1 AND owner_id=?2 AND deleted_at IS NULL ORDER BY created_at",
        )
        .map_err(db_err)?;
    let rows = st
        .query_map([owner_kind, owner_id], |r| {
            Ok(Media {
                id: r.get(0)?,
                owner_kind: r.get(1)?,
                owner_id: r.get(2)?,
                kind: r.get(3)?,
                file: r.get(4)?,
                created_at: r.get(5)?,
            })
        })
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

fn media_path(conn: &Connection, root: &Path, id: &str) -> AppResult<PathBuf> {
    let (kind, file): (String, String) = conn
        .query_row("SELECT kind, file FROM media WHERE id=?1 AND deleted_at IS NULL", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(db_err)?
        .ok_or_else(|| bad("Media not found."))?;
    Ok(root.join("media").join(sub_dir(&kind)).join(file))
}

pub fn read_media(conn: &Connection, root: &Path, id: &str) -> AppResult<Vec<u8>> {
    Ok(std::fs::read(media_path(conn, root, id)?)?)
}

/// Deletes the record and its file (the file goes; backups keep older copies).
pub fn delete_media(conn: &Connection, root: &Path, id: &str) -> AppResult<()> {
    let path = media_path(conn, root, id)?;
    conn.execute("UPDATE media SET deleted_at=?2 WHERE id=?1", params![id, now()]).map_err(db_err)?;
    let _ = std::fs::remove_file(path);
    Ok(())
}

/// Media can also come from a file the user dropped or picked.
fn read_source_file(path: &str) -> AppResult<(String, Vec<u8>)> {
    let p = PathBuf::from(path);
    if !p.is_file() {
        return Err(crate::error::AppError::NotFound(p));
    }
    if std::fs::metadata(&p)?.len() as usize > MAX_MEDIA {
        return Err(bad("The file is bigger than 25 MB."));
    }
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_string();
    Ok((ext, std::fs::read(&p)?))
}

// ---------- Tauri commands ----------

#[tauri::command]
pub fn journal_save_trade_journal(j: State<'_, Journal>, lic: State<'_, crate::license::LicenseManager>, entry: TradeJournal) -> AppResult<Trade> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    j.with(|c| {
        super::access::check_trade_writable(c, &entry.id, unlocked)?;
        save_trade_journal(c, &entry)
    })
}
#[tauri::command]
pub fn journal_day(j: State<'_, Journal>, date: String) -> AppResult<Day> {
    j.with(|c| get_day(c, &date))
}
#[tauri::command]
pub fn journal_save_day(j: State<'_, Journal>, day: Day) -> AppResult<Day> {
    j.with(|c| save_day(c, &day))
}
#[tauri::command]
pub fn journal_days_with_notes(j: State<'_, Journal>, from: String, to: String) -> AppResult<Vec<String>> {
    j.with(|c| days_with_notes(c, &from, &to))
}
#[tauri::command]
pub fn journal_list_days(j: State<'_, Journal>) -> AppResult<Vec<Day>> {
    j.with(list_days)
}
#[tauri::command]
pub fn journal_templates(j: State<'_, Journal>) -> AppResult<Vec<Template>> {
    j.with(list_templates)
}
#[tauri::command]
pub fn journal_save_template(j: State<'_, Journal>, template: Template) -> AppResult<Template> {
    j.with(|c| save_template(c, &template))
}
#[tauri::command]
pub fn journal_delete_template(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_template(c, &id))
}
#[tauri::command]
pub fn journal_media(j: State<'_, Journal>, owner_kind: String, owner_id: String) -> AppResult<Vec<Media>> {
    j.with(|c| list_media(c, &owner_kind, &owner_id))
}
#[tauri::command]
pub fn journal_add_media(
    j: State<'_, Journal>,
    owner_kind: String,
    owner_id: String,
    kind: String,
    ext: String,
    bytes: Vec<u8>,
) -> AppResult<Media> {
    j.with(|c| add_media(c, &super::data_dir(), &owner_kind, &owner_id, &kind, &ext, &bytes))
}
#[tauri::command]
pub fn journal_add_media_file(
    j: State<'_, Journal>,
    owner_kind: String,
    owner_id: String,
    kind: String,
    path: String,
) -> AppResult<Media> {
    let (ext, bytes) = read_source_file(&path)?;
    j.with(|c| add_media(c, &super::data_dir(), &owner_kind, &owner_id, &kind, &ext, &bytes))
}
#[tauri::command]
pub fn journal_read_media(j: State<'_, Journal>, id: String) -> AppResult<tauri::ipc::Response> {
    j.with(|c| read_media(c, &super::data_dir(), &id)).map(tauri::ipc::Response::new)
}
#[tauri::command]
pub fn journal_delete_media(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_media(c, &super::data_dir(), &id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, save_account, save_trade, AccountInput, TradeInput};

    fn trade(conn: &Connection) -> Trade {
        let a = save_account(
            conn,
            &AccountInput { name: "A".into(), kind: "demo".into(), platform: "manual".into(), currency: "USD".into(), ..Default::default() },
        )
        .unwrap();
        save_trade(
            conn,
            &TradeInput {
                id: None,
                account_id: a.id,
                symbol: "XAUUSD".into(),
                side: "buy".into(),
                open_time: "2026-12-10T08:00:00Z".into(),
                close_time: Some("2026-12-10T09:00:00Z".into()),
                entry: "2000".into(),
                exit: Some("2010".into()),
                volume: "1".into(),
                stop: None,
                target: None,
                gross_pnl: "100".into(),
                commission: String::new(),
                swap: String::new(),
                fees: String::new(),
                notes: String::new(),
            },
        )
        .unwrap()
    }

    impl TradeJournal {
        fn clone_for_test(&self) -> TradeJournal {
            TradeJournal {
                id: self.id.clone(),
                notes: self.notes.clone(),
                rating: self.rating,
                setup: self.setup.clone(),
                grade: self.grade.clone(),
                playbook_id: self.playbook_id.clone(),
                rules_checked: self.rules_checked.clone(),
                tag_ids: self.tag_ids.clone(),
            }
        }
    }

    #[test]
    fn trade_journal_saves_and_checks_rating() {
        let c = db::memory();
        let t = trade(&c);
        let e = TradeJournal {
            id: t.id.clone(),
            notes: "good".into(),
            rating: Some(4),
            setup: "A+".into(),
            grade: "A".into(),
            playbook_id: None,
            rules_checked: vec![],
            tag_ids: vec!["builtin-fomo".into()],
        };
        let saved = save_trade_journal(&c, &e).unwrap();
        assert_eq!((saved.rating, saved.setup.as_str(), saved.notes.as_str()), (Some(4), "A+", "good"));
        assert_eq!(saved.tag_ids, vec!["builtin-fomo".to_string()]);
        assert!(save_trade_journal(&c, &TradeJournal { tag_ids: vec!["nope".into()], ..e.clone_for_test() }).is_err());
        // a playbook renames the setup and keeps only real rule indexes
        let pb = crate::journal::playbook::save_playbook(
            &c,
            &crate::journal::playbook::Playbook { id: None, name: "ICC".into(), description: String::new(), rules: vec!["a".into(), "b".into()], grades: vec![], archived: false },
        )
        .unwrap();
        let linked = save_trade_journal(&c, &TradeJournal { playbook_id: pb.id.clone(), rules_checked: vec![1, 1, 7], ..e.clone_for_test() }).unwrap();
        assert_eq!((linked.setup.as_str(), linked.rules_checked.clone()), ("ICC", vec![1]));
        assert!(save_trade_journal(&c, &TradeJournal { rating: Some(6), ..e }).is_err());
    }

    #[test]
    fn day_round_trip() {
        let c = db::memory();
        assert_eq!(get_day(&c, "2026-12-10").unwrap().plan, "");
        let d = Day { date: "2026-12-10".into(), plan: "bias up".into(), mood: Some(3), ..Default::default() };
        assert_eq!(save_day(&c, &d).unwrap(), d);
        assert_eq!(days_with_notes(&c, "2026-12-01", "2026-12-31").unwrap(), vec!["2026-12-10".to_string()]);
        assert!(get_day(&c, "2026-13-40").is_err());
        // The list: newest first, empty days left out.
        save_day(&c, &Day { date: "2026-12-12".into(), notes: "x".into(), ..Default::default() }).unwrap();
        save_day(&c, &Day { date: "2026-12-11".into(), ..Default::default() }).unwrap();
        let dates: Vec<String> = list_days(&c).unwrap().into_iter().map(|d| d.date).collect();
        assert_eq!(dates, ["2026-12-12", "2026-12-10"]);
    }

    #[test]
    fn builtin_templates_are_locked() {
        let c = db::memory();
        let all = list_templates(&c).unwrap();
        assert!(all.iter().filter(|t| t.builtin).count() >= 4);
        assert!(delete_template(&c, "builtin-day-plan").is_err());
        let mine = save_template(&c, &Template { id: None, kind: "day".into(), name: "Mine".into(), body: "x".into(), builtin: false }).unwrap();
        delete_template(&c, mine.id.as_deref().unwrap()).unwrap();
        assert_eq!(list_templates(&c).unwrap().len(), all.len());
    }

    #[test]
    fn media_files_are_written_and_removed() {
        let c = db::memory();
        let t = trade(&c);
        let root = std::env::temp_dir().join(format!("abay-journal-test-{}", new_id()));
        let m = add_media(&c, &root, "trade", &t.id, "screenshot", "PNG", b"img").unwrap();
        assert_eq!(read_media(&c, &root, &m.id).unwrap(), b"img");
        assert_eq!(list_media(&c, "trade", &t.id).unwrap().len(), 1);
        assert!(add_media(&c, &root, "trade", &t.id, "screenshot", "exe", b"x").is_err());
        assert!(add_media(&c, &root, "trade", "nope", "voice", "webm", b"x").is_err());
        delete_media(&c, &root, &m.id).unwrap();
        assert!(list_media(&c, "trade", &t.id).unwrap().is_empty());
        assert!(!root.join("media/screenshots").join(&m.file).exists());
        let _ = std::fs::remove_dir_all(root);
    }
}
