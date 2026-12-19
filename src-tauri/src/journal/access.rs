//! What the free version may change. One trading account is active; when a plan ends with more of
//! them, the others become read-only: everything stays visible, but they no longer sync, import or
//! take edits until the plan is renewed. The user picks the active one (changeable every 30 days,
//! so it can't be swapped around daily). Backtest accounts are free and never locked.

use super::{bad, db_err, get_trade, AccountInput, Journal};
use crate::error::AppResult;
use crate::license::LicenseManager;
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::State;

const KEY: &str = "free_account";
const CHANGE_AFTER_DAYS: i64 = 30;

#[derive(Serialize, Deserialize)]
struct Choice {
    id: String,
    at: DateTime<Utc>,
}

/// Trading accounts (not backtest), open ones first, oldest first.
fn trading_accounts(conn: &Connection) -> AppResult<Vec<String>> {
    let mut st = conn.prepare("SELECT id FROM accounts WHERE deleted_at IS NULL AND kind <> 'backtest' ORDER BY archived, created_at, id").map_err(db_err)?;
    let rows = st.query_map([], |r| r.get(0)).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

/// The user's choice, while that account still exists.
fn choice(conn: &Connection, ids: &[String]) -> AppResult<Option<Choice>> {
    let raw: Option<String> = conn.query_row("SELECT value FROM settings WHERE key=?1", [KEY], |r| r.get(0)).optional().map_err(db_err)?;
    Ok(raw.and_then(|r| serde_json::from_str::<Choice>(&r).ok()).filter(|c| ids.contains(&c.id)))
}

/// The one account the free version keeps up to date: the chosen one, else the oldest.
fn active(conn: &Connection, ids: &[String]) -> AppResult<Option<String>> {
    Ok(choice(conn, ids)?.map(|c| c.id).or_else(|| ids.first().cloned()))
}

/// Errors when the account is read-only.
pub(crate) fn check_writable(conn: &Connection, account_id: &str, unlocked: bool) -> AppResult<()> {
    if unlocked {
        return Ok(());
    }
    let ids = trading_accounts(conn)?;
    if ids.iter().any(|i| i == account_id) && active(conn, &ids)?.as_deref() != Some(account_id) {
        return Err(bad("This account is read-only: the free version keeps 1 trading account up to date. Any Abay plan unlocks them all."));
    }
    Ok(())
}

pub(crate) fn check_trade_writable(conn: &Connection, trade_id: &str, unlocked: bool) -> AppResult<()> {
    if unlocked {
        return Ok(());
    }
    check_writable(conn, &get_trade(conn, trade_id)?.account_id, false)
}

/// Adding or editing an account: one trading account; the active one can always be edited.
pub(crate) fn check_account_limit(conn: &Connection, a: &AccountInput, unlocked: bool) -> AppResult<()> {
    if unlocked {
        return Ok(());
    }
    if let Some(id) = &a.id {
        check_writable(conn, id, false)?; // also stops turning a read-only account into a backtest one
    }
    let ids = trading_accounts(conn)?;
    let known = a.id.as_ref().is_some_and(|id| ids.contains(id));
    if a.kind != "backtest" && !known && !ids.is_empty() {
        return Err(bad("The free version has 1 trading account (backtest accounts are free). Get any Abay plan for unlimited accounts."));
    }
    Ok(())
}

/// Backtest accounts are free because they hold practice trades, not a live account's.
pub(crate) fn check_sync(conn: &Connection, account_id: &str, kind: &str, unlocked: bool) -> AppResult<()> {
    if !unlocked && kind == "backtest" {
        return Err(bad("The free version doesn't sync MT5 trades into a backtest account."));
    }
    check_writable(conn, account_id, unlocked)
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FreeAccount {
    pub active: Option<String>,
    /// Read-only accounts; empty with a plan, or with a single trading account.
    pub locked: Vec<String>,
    /// When another account can be picked; null = now.
    pub change_after: Option<String>,
}

fn state(conn: &Connection, unlocked: bool, now: DateTime<Utc>) -> AppResult<FreeAccount> {
    let ids = trading_accounts(conn)?;
    if unlocked || ids.len() < 2 {
        return Ok(FreeAccount { active: None, locked: vec![], change_after: None });
    }
    let active = active(conn, &ids)?;
    let until = choice(conn, &ids)?.map(|c| c.at + Duration::days(CHANGE_AFTER_DAYS)).filter(|t| *t > now);
    Ok(FreeAccount { locked: ids.into_iter().filter(|i| Some(i) != active.as_ref()).collect(), active, change_after: until.map(|t| t.to_rfc3339()) })
}

fn choose(conn: &Connection, id: &str, unlocked: bool, now: DateTime<Utc>) -> AppResult<FreeAccount> {
    let s = state(conn, unlocked, now)?;
    if s.change_after.is_some() {
        return Err(bad("You can change the active account once every 30 days."));
    }
    if !s.locked.iter().any(|i| i == id) && s.active.as_deref() != Some(id) {
        return Err(bad("Account not found."));
    }
    let json = serde_json::to_string(&Choice { id: id.into(), at: now }).map_err(|e| crate::error::AppError::Other(e.to_string()))?;
    conn.execute("INSERT INTO settings(key, value) VALUES (?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![KEY, json]).map_err(db_err)?;
    state(conn, unlocked, now)
}

#[tauri::command]
pub fn journal_free_account(j: State<'_, Journal>, lic: State<'_, LicenseManager>) -> AppResult<FreeAccount> {
    let now = lic.clock(Utc::now());
    j.with(|c| state(c, lic.journal_unlocked(now), now))
}

#[tauri::command]
pub fn journal_choose_free_account(j: State<'_, Journal>, lic: State<'_, LicenseManager>, id: String) -> AppResult<FreeAccount> {
    let now = lic.clock(Utc::now());
    j.with(|c| choose(c, &id, lic.journal_unlocked(now), now))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, delete_account, save_account};

    fn add(c: &Connection, kind: &str) -> String {
        save_account(c, &input(None, kind)).unwrap().id
    }
    fn input(id: Option<&str>, kind: &str) -> AccountInput {
        AccountInput { id: id.map(Into::into), name: "x".into(), kind: kind.into(), platform: "manual".into(), currency: "USD".into(), ..Default::default() }
    }

    #[test]
    fn free_version_allows_one_trading_account() {
        let c = db::memory();
        assert!(check_account_limit(&c, &input(None, "live"), false).is_ok());
        let first = add(&c, "live");
        assert!(check_account_limit(&c, &input(None, "demo"), false).is_err());
        assert!(check_account_limit(&c, &input(None, "demo"), true).is_ok());
        assert!(check_account_limit(&c, &input(None, "backtest"), false).is_ok());
        assert!(check_account_limit(&c, &input(Some(&first), "live"), false).is_ok());
    }

    #[test]
    fn when_a_plan_ends_one_account_stays_active() {
        let c = db::memory();
        let (a, b, test) = (add(&c, "live"), add(&c, "prop"), add(&c, "backtest"));
        let now = Utc::now();
        assert_eq!(state(&c, true, now).unwrap().locked, Vec::<String>::new());
        let s = state(&c, false, now).unwrap();
        assert_eq!((s.active.as_ref(), &s.locked), (Some(&a), &vec![b.clone()]));
        assert!(check_writable(&c, &a, false).is_ok());
        assert!(check_writable(&c, &test, false).is_ok());
        assert!(check_writable(&c, &b, false).is_err());
        assert!(check_writable(&c, &b, true).is_ok());
        // The active one can be edited; the other can't, not even by calling it a backtest account.
        assert!(check_account_limit(&c, &input(Some(&a), "live"), false).is_ok());
        assert!(check_account_limit(&c, &input(Some(&b), "backtest"), false).is_err());
        assert!(check_account_limit(&c, &input(Some(&test), "live"), false).is_err());
        assert!(check_sync(&c, &test, "backtest", false).is_err());
    }

    #[test]
    fn the_active_account_changes_once_in_30_days() {
        let c = db::memory();
        let (a, b) = (add(&c, "live"), add(&c, "live"));
        let now = Utc::now();
        let s = choose(&c, &b, false, now).unwrap();
        assert_eq!((s.active.as_ref(), &s.locked), (Some(&b), &vec![a.clone()]));
        assert!(choose(&c, &a, false, now + Duration::days(29)).is_err());
        assert_eq!(choose(&c, &a, false, now + Duration::days(31)).unwrap().active.as_ref(), Some(&a));
        assert!(choose(&c, "nope", false, now + Duration::days(99)).is_err());
        // Deleting the active account frees the place for the other.
        delete_account(&c, &a).unwrap();
        assert!(check_writable(&c, &b, false).is_ok());
        assert!(state(&c, false, now).unwrap().locked.is_empty());
    }
}
