//! Phase 6: prop firm rule sets (one per account) and CSV export (docs/TRADING_JOURNAL_SPEC.md
//! F-8.3, F-9). The meters and the reports themselves are worked out in the UI from the trades.

use super::{bad, db_err, get_account, now, Journal};
use crate::error::AppResult;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::State;

/// Amounts are decimal strings in the account currency; percentages are plain numbers.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PropRules {
    /// Preset name it started from ("custom" when hand-made). Only shown to the user.
    pub preset: String,
    /// Max loss in one day.
    pub daily_loss: Option<String>,
    /// Max total drawdown.
    pub max_drawdown: Option<String>,
    /// "fixed" (from the starting balance) or "trailing" (from the highest balance).
    pub drawdown_mode: String,
    pub profit_target: Option<String>,
    pub min_days: Option<u32>,
    /// Best day may be at most this % of total profit.
    pub consistency_pct: Option<f64>,
}

fn check_amount(v: &Option<String>, what: &str) -> AppResult<()> {
    if let Some(s) = v {
        let ok = s.trim().parse::<f64>().map(|x| x.is_finite() && x > 0.0).unwrap_or(false);
        if !ok {
            return Err(bad(&format!("{what} must be a positive amount.")));
        }
    }
    Ok(())
}

pub fn get_prop_rules(conn: &Connection, account_id: &str) -> AppResult<Option<PropRules>> {
    let raw: Option<String> = conn
        .query_row("SELECT rules FROM prop_rules WHERE account_id=?1", [account_id], |r| r.get(0))
        .optional()
        .map_err(db_err)?;
    Ok(raw.and_then(|s| serde_json::from_str(&s).ok()))
}

pub fn save_prop_rules(conn: &Connection, account_id: &str, r: &PropRules) -> AppResult<PropRules> {
    get_account(conn, account_id)?;
    check_amount(&r.daily_loss, "Daily loss")?;
    check_amount(&r.max_drawdown, "Max drawdown")?;
    check_amount(&r.profit_target, "Profit target")?;
    if r.drawdown_mode != "fixed" && r.drawdown_mode != "trailing" {
        return Err(bad("Pick fixed or trailing drawdown."));
    }
    if r.min_days.is_some_and(|d| d > 365) {
        return Err(bad("Minimum days must be 365 or less."));
    }
    if r.consistency_pct.is_some_and(|p| !(1.0..=100.0).contains(&p)) {
        return Err(bad("Consistency must be 1 to 100%."));
    }
    if r.preset.chars().count() > 60 {
        return Err(bad("Preset name is too long."));
    }
    conn.execute(
        "INSERT INTO prop_rules(account_id, rules, updated_at) VALUES (?1,?2,?3)
         ON CONFLICT(account_id) DO UPDATE SET rules=?2, updated_at=?3",
        params![account_id, serde_json::to_string(r).unwrap_or_default(), now()],
    )
    .map_err(db_err)?;
    Ok(r.clone())
}

pub fn delete_prop_rules(conn: &Connection, account_id: &str) -> AppResult<()> {
    conn.execute("DELETE FROM prop_rules WHERE account_id=?1", [account_id]).map_err(db_err)?;
    Ok(())
}

/// Writes an export the user chose a place for. Only .csv files, at most 50 MB.
fn write_csv(path: &str, content: &str) -> AppResult<()> {
    let p = PathBuf::from(path);
    let ext_ok = p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("csv"));
    if !ext_ok {
        return Err(bad("Exports must be saved as .csv files."));
    }
    if content.len() > 50 * 1024 * 1024 {
        return Err(bad("The export is too big."));
    }
    let dir = p.parent().ok_or_else(|| bad("Pick a folder."))?;
    if !dir.is_dir() {
        return Err(crate::error::AppError::NotADir(dir.to_path_buf()));
    }
    // A BOM lets Excel open UTF-8 correctly.
    std::fs::write(&p, format!("\u{feff}{content}"))?;
    Ok(())
}

#[tauri::command]
pub fn journal_prop_rules(j: State<'_, Journal>, account_id: String) -> AppResult<Option<PropRules>> {
    j.with(|c| get_prop_rules(c, &account_id))
}
#[tauri::command]
pub fn journal_save_prop_rules(j: State<'_, Journal>, account_id: String, rules: PropRules) -> AppResult<PropRules> {
    j.with(|c| save_prop_rules(c, &account_id, &rules))
}
#[tauri::command]
pub fn journal_delete_prop_rules(j: State<'_, Journal>, account_id: String) -> AppResult<()> {
    j.with(|c| delete_prop_rules(c, &account_id))
}
#[tauri::command]
pub fn journal_save_csv(path: String, content: String) -> AppResult<()> {
    write_csv(&path, &content)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, save_account, AccountInput};

    #[test]
    fn prop_rules_round_trip_and_checks() {
        let c = db::memory();
        let a = save_account(
            &c,
            &AccountInput { name: "FTMO".into(), kind: "prop".into(), platform: "manual".into(), currency: "USD".into(), ..Default::default() },
        )
        .unwrap();
        let id = a.id.clone();
        assert_eq!(get_prop_rules(&c, &id).unwrap(), None);
        let r = PropRules {
            preset: "custom".into(),
            daily_loss: Some("500".into()),
            max_drawdown: Some("1000".into()),
            drawdown_mode: "trailing".into(),
            profit_target: Some("1000".into()),
            min_days: Some(4),
            consistency_pct: Some(40.0),
        };
        save_prop_rules(&c, &id, &r).unwrap();
        assert_eq!(get_prop_rules(&c, &id).unwrap(), Some(r.clone()));
        assert!(save_prop_rules(&c, &id, &PropRules { daily_loss: Some("-5".into()), ..r.clone() }).is_err());
        assert!(save_prop_rules(&c, &id, &PropRules { drawdown_mode: "x".into(), ..r.clone() }).is_err());
        assert!(save_prop_rules(&c, "nope", &r).is_err());
        delete_prop_rules(&c, &id).unwrap();
        assert_eq!(get_prop_rules(&c, &id).unwrap(), None);
    }

    #[test]
    fn csv_export_only_writes_csv() {
        let dir = std::env::temp_dir();
        assert!(write_csv(dir.join("x.exe").to_str().unwrap(), "a").is_err());
        let p = dir.join(format!("abay-export-{}.csv", uuid::Uuid::now_v7()));
        write_csv(p.to_str().unwrap(), "a,b\n1,2\n").unwrap();
        assert!(std::fs::read_to_string(&p).unwrap().ends_with("a,b\n1,2\n"));
        let _ = std::fs::remove_file(p);
    }
}
