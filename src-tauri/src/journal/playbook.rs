//! Phase 5: playbooks (setups with a rules checklist and grades), tags (mistakes and custom
//! labels) and saved filters (docs/TRADING_JOURNAL_SPEC.md F-6, F-7). Filtering itself runs in
//! the UI over the loaded trades, so every page applies the same filter the same way.

use super::{bad, db_err, new_id, now, Journal};
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use tauri::State;

// ---------- playbooks ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Playbook {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// The checklist, in order. A trade stores which indexes were ticked.
    #[serde(default)]
    pub rules: Vec<String>,
    /// Grade names, best first (e.g. A+, A, B).
    #[serde(default)]
    pub grades: Vec<String>,
    #[serde(default)]
    pub archived: bool,
}

fn json<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "[]".into())
}

pub fn list_playbooks(conn: &Connection) -> AppResult<Vec<Playbook>> {
    let mut st = conn
        .prepare("SELECT id, name, description, rules, grades, archived FROM playbooks WHERE deleted_at IS NULL ORDER BY archived, name")
        .map_err(db_err)?;
    let rows = st
        .query_map([], |r| {
            Ok(Playbook {
                id: r.get(0)?,
                name: r.get(1)?,
                description: r.get(2)?,
                rules: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default(),
                grades: serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or_default(),
                archived: r.get::<_, i64>(5)? != 0,
            })
        })
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

pub(crate) fn get_playbook(conn: &Connection, id: &str) -> AppResult<Playbook> {
    list_playbooks(conn)?.into_iter().find(|p| p.id.as_deref() == Some(id)).ok_or_else(|| bad("Playbook not found."))
}

fn clean_list(items: &[String], max: usize, max_len: usize, what: &str) -> AppResult<Vec<String>> {
    let out: Vec<String> = items.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
    if out.len() > max || out.iter().any(|s| s.chars().count() > max_len) {
        return Err(bad(&format!("Too many {what}, or one is too long.")));
    }
    Ok(out)
}

pub fn save_playbook(conn: &Connection, p: &Playbook) -> AppResult<Playbook> {
    let name = p.name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(bad("Playbook name must be 1 to 80 characters."));
    }
    if p.description.len() > 50_000 {
        return Err(bad("Description is too long."));
    }
    let rules = clean_list(&p.rules, 50, 200, "rules")?;
    let grades = clean_list(&p.grades, 10, 10, "grades")?;
    let id = match &p.id {
        Some(id) => {
            get_playbook(conn, id)?;
            id.clone()
        }
        None => new_id(),
    };
    conn.execute(
        "INSERT INTO playbooks(id, name, description, rules, grades, archived, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT(id) DO UPDATE SET name=?2, description=?3, rules=?4, grades=?5, archived=?6, updated_at=?7",
        params![id, name, p.description, json(&rules), json(&grades), p.archived as i64, now()],
    )
    .map_err(db_err)?;
    get_playbook(conn, &id)
}

/// Soft-deletes the playbook; trades keep their setup name but lose the link.
pub fn delete_playbook(conn: &Connection, id: &str) -> AppResult<()> {
    get_playbook(conn, id)?;
    let ts = now();
    conn.execute("UPDATE playbooks SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, ts]).map_err(db_err)?;
    conn.execute("UPDATE trades SET playbook_id=NULL, rules_checked='[]', updated_at=?2 WHERE playbook_id=?1", params![id, ts])
        .map_err(db_err)?;
    Ok(())
}

// ---------- tags ----------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    /// "mistake" or "custom".
    pub kind: String,
    /// "#rrggbb".
    pub color: String,
}

fn valid_color(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit())
}

pub fn list_tags(conn: &Connection) -> AppResult<Vec<Tag>> {
    let mut st = conn.prepare("SELECT id, name, kind, color FROM tags WHERE deleted_at IS NULL ORDER BY kind, name").map_err(db_err)?;
    let rows = st
        .query_map([], |r| Ok(Tag { id: r.get(0)?, name: r.get(1)?, kind: r.get(2)?, color: r.get(3)? }))
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

pub fn save_tag(conn: &Connection, t: &Tag) -> AppResult<Tag> {
    let name = t.name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(bad("Tag name must be 1 to 40 characters."));
    }
    if t.kind != "mistake" && t.kind != "custom" {
        return Err(bad("Unknown tag type."));
    }
    if !valid_color(&t.color) {
        return Err(bad("Pick a colour."));
    }
    let clash: Option<String> = conn
        .query_row(
            "SELECT id FROM tags WHERE deleted_at IS NULL AND kind=?1 AND lower(name)=lower(?2) AND id <> ?3",
            params![t.kind, name, t.id.clone().unwrap_or_default()],
            |r| r.get(0),
        )
        .optional()
        .map_err(db_err)?;
    if clash.is_some() {
        return Err(bad("A tag with this name already exists."));
    }
    let id = t.id.clone().unwrap_or_else(new_id);
    conn.execute(
        "INSERT INTO tags(id, name, kind, color, updated_at) VALUES (?1,?2,?3,?4,?5)
         ON CONFLICT(id) DO UPDATE SET name=?2, kind=?3, color=?4, updated_at=?5",
        params![id, name, t.kind, t.color.to_ascii_lowercase(), now()],
    )
    .map_err(db_err)?;
    Ok(Tag { id: Some(id), name: name.into(), kind: t.kind.clone(), color: t.color.to_ascii_lowercase() })
}

pub fn delete_tag(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM trade_tags WHERE tag_id=?1", [id]).map_err(db_err)?;
    conn.execute("UPDATE tags SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, now()]).map_err(db_err)?;
    Ok(())
}

/// Tag ids per trade, for every trade (live tags only).
pub(crate) fn all_trade_tags(conn: &Connection) -> AppResult<HashMap<String, Vec<String>>> {
    let mut st = conn
        .prepare("SELECT tt.trade_id, tt.tag_id FROM trade_tags tt JOIN tags g ON g.id = tt.tag_id WHERE g.deleted_at IS NULL")
        .map_err(db_err)?;
    let mut map: HashMap<String, Vec<String>> = HashMap::new();
    let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))).map_err(db_err)?;
    for row in rows {
        let (trade, tag) = row.map_err(db_err)?;
        map.entry(trade).or_default().push(tag);
    }
    Ok(map)
}

pub(crate) fn trade_tags(conn: &Connection, trade_id: &str) -> AppResult<Vec<String>> {
    let mut st = conn
        .prepare("SELECT tt.tag_id FROM trade_tags tt JOIN tags g ON g.id = tt.tag_id WHERE g.deleted_at IS NULL AND tt.trade_id=?1")
        .map_err(db_err)?;
    let rows = st.query_map([trade_id], |r| r.get(0)).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// Replaces a trade's tags. Unknown or deleted tag ids are refused.
pub(crate) fn set_trade_tags(conn: &Connection, trade_id: &str, tag_ids: &[String]) -> AppResult<()> {
    let live: Vec<String> = list_tags(conn)?.into_iter().filter_map(|t| t.id).collect();
    if tag_ids.iter().any(|id| !live.contains(id)) {
        return Err(bad("Tag not found."));
    }
    conn.execute("DELETE FROM trade_tags WHERE trade_id=?1", [trade_id]).map_err(db_err)?;
    for id in tag_ids {
        conn.execute("INSERT OR IGNORE INTO trade_tags(trade_id, tag_id) VALUES (?1,?2)", [trade_id, id]).map_err(db_err)?;
    }
    Ok(())
}

// ---------- saved filters ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFilter {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    /// The UI's filter object, stored as-is.
    pub filter: serde_json::Value,
}

pub fn list_filters(conn: &Connection) -> AppResult<Vec<SavedFilter>> {
    let mut st = conn.prepare("SELECT id, name, filter FROM saved_filters WHERE deleted_at IS NULL ORDER BY name").map_err(db_err)?;
    let rows = st
        .query_map([], |r| {
            Ok(SavedFilter { id: r.get(0)?, name: r.get(1)?, filter: serde_json::from_str(&r.get::<_, String>(2)?).unwrap_or_default() })
        })
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

pub fn save_filter(conn: &Connection, f: &SavedFilter) -> AppResult<SavedFilter> {
    let name = f.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Filter name must be 1 to 60 characters."));
    }
    let body = f.filter.to_string();
    if !f.filter.is_object() || body.len() > 20_000 {
        return Err(bad("Invalid filter."));
    }
    let id = f.id.clone().unwrap_or_else(new_id);
    conn.execute(
        "INSERT INTO saved_filters(id, name, filter, updated_at) VALUES (?1,?2,?3,?4)
         ON CONFLICT(id) DO UPDATE SET name=?2, filter=?3, updated_at=?4, deleted_at=NULL",
        params![id, name, body, now()],
    )
    .map_err(db_err)?;
    Ok(SavedFilter { id: Some(id), name: name.into(), filter: f.filter.clone() })
}

pub fn delete_filter(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("UPDATE saved_filters SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, now()]).map_err(db_err)?;
    Ok(())
}

// ---------- Tauri commands ----------

#[tauri::command]
pub fn journal_playbooks(j: State<'_, Journal>) -> AppResult<Vec<Playbook>> {
    j.with(list_playbooks)
}
#[tauri::command]
pub fn journal_save_playbook(j: State<'_, Journal>, playbook: Playbook) -> AppResult<Playbook> {
    j.with(|c| save_playbook(c, &playbook))
}
#[tauri::command]
pub fn journal_delete_playbook(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_playbook(c, &id))
}
#[tauri::command]
pub fn journal_tags(j: State<'_, Journal>) -> AppResult<Vec<Tag>> {
    j.with(list_tags)
}
#[tauri::command]
pub fn journal_save_tag(j: State<'_, Journal>, tag: Tag) -> AppResult<Tag> {
    j.with(|c| save_tag(c, &tag))
}
#[tauri::command]
pub fn journal_delete_tag(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_tag(c, &id))
}
#[tauri::command]
pub fn journal_filters(j: State<'_, Journal>) -> AppResult<Vec<SavedFilter>> {
    j.with(list_filters)
}
#[tauri::command]
pub fn journal_save_filter(j: State<'_, Journal>, filter: SavedFilter) -> AppResult<SavedFilter> {
    j.with(|c| save_filter(c, &filter))
}
#[tauri::command]
pub fn journal_delete_filter(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_filter(c, &id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::db;

    fn pb(name: &str) -> Playbook {
        Playbook {
            id: None,
            name: name.into(),
            description: String::new(),
            rules: vec!["4H trend".into(), " ".into(), "1H break".into()],
            grades: vec!["A+".into(), "A".into()],
            archived: false,
        }
    }

    #[test]
    fn playbook_round_trip_drops_blank_rules() {
        let c = db::memory();
        let p = save_playbook(&c, &pb("ICC")).unwrap();
        assert_eq!(p.rules, vec!["4H trend", "1H break"]);
        assert_eq!(list_playbooks(&c).unwrap(), vec![p.clone()]);
        assert!(save_playbook(&c, &pb(" ")).is_err());
        delete_playbook(&c, p.id.as_deref().unwrap()).unwrap();
        assert!(list_playbooks(&c).unwrap().is_empty());
    }

    #[test]
    fn tags_are_unique_per_kind_and_checked() {
        let c = db::memory();
        let builtin = list_tags(&c).unwrap().len();
        assert!(builtin >= 8);
        let t = Tag { id: None, name: "Late entry".into(), kind: "mistake".into(), color: "#AA0000".into() };
        let saved = save_tag(&c, &t).unwrap();
        assert_eq!(saved.color, "#aa0000");
        assert!(save_tag(&c, &Tag { name: "late ENTRY".into(), ..t.clone() }).is_err());
        assert!(save_tag(&c, &Tag { name: "x".into(), color: "red".into(), ..t.clone() }).is_err());
        delete_tag(&c, saved.id.as_deref().unwrap()).unwrap();
        assert_eq!(list_tags(&c).unwrap().len(), builtin);
    }

    #[test]
    fn saved_filters_round_trip() {
        let c = db::memory();
        let f = save_filter(&c, &SavedFilter { id: None, name: "Gold".into(), filter: serde_json::json!({"symbols": ["XAUUSD"]}) }).unwrap();
        assert_eq!(list_filters(&c).unwrap()[0].filter["symbols"][0], "XAUUSD");
        assert!(save_filter(&c, &SavedFilter { id: None, name: "Bad".into(), filter: serde_json::json!([1]) }).is_err());
        delete_filter(&c, f.id.as_deref().unwrap()).unwrap();
        assert!(list_filters(&c).unwrap().is_empty());
    }
}
