//! Deposits and withdrawals per account. Added by hand, or read from MT5 balance deals on sync
//! (one row per MT5 ticket). The balance = starting balance + cash flows + net P&L.

use super::mt5::{to_minor, utc_from_server};
use super::{bad, calc, db_err, get_account, new_id, now, Account, Journal};
use crate::error::AppResult;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CashFlow {
    pub id: String,
    pub account_id: String,
    /// UTC RFC 3339.
    pub time: String,
    /// Minor units: + deposit, - withdrawal.
    pub amount: i64,
    pub note: String,
    /// True when it came from MT5 (it would come back on the next sync if deleted).
    pub from_mt5: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashInput {
    pub id: Option<String>,
    pub account_id: String,
    pub time: String,
    /// Decimal string in the account currency; negative = withdrawal.
    pub amount: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CashDeal {
    pub ticket: String,
    pub time_msc: i64,
    pub amount: f64,
    #[serde(default)]
    pub comment: String,
}

fn row(r: &rusqlite::Row) -> rusqlite::Result<CashFlow> {
    Ok(CashFlow { id: r.get(0)?, account_id: r.get(1)?, time: r.get(2)?, amount: r.get(3)?, note: r.get(4)?, from_mt5: r.get::<_, Option<String>>(5)?.is_some() })
}

pub fn list(conn: &Connection, account_id: Option<&str>) -> AppResult<Vec<CashFlow>> {
    let mut st = conn
        .prepare(
            "SELECT id, account_id, time, amount, note, ticket FROM cash_flows
             WHERE deleted_at IS NULL AND (?1 IS NULL OR account_id=?1) ORDER BY time DESC",
        )
        .map_err(db_err)?;
    let rows = st.query_map([account_id], row).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

pub fn save(conn: &Connection, c: &CashInput) -> AppResult<CashFlow> {
    let account = get_account(conn, &c.account_id)?;
    let amount = calc::parse_money(c.amount.trim(), calc::currency_decimals(&account.currency)).filter(|v| *v != 0).ok_or_else(|| bad("Enter an amount (negative for a withdrawal)."))?;
    let time = chrono::DateTime::parse_from_rfc3339(c.time.trim()).map_err(|_| bad("Invalid date."))?.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let note: String = c.note.trim().chars().take(200).collect();
    let ts = now();
    let id = match &c.id {
        Some(id) => {
            let n = conn
                .execute(
                    "UPDATE cash_flows SET time=?2, amount=?3, note=?4, updated_at=?5 WHERE id=?1 AND account_id=?6 AND deleted_at IS NULL",
                    params![id, time, amount, note, ts, account.id],
                )
                .map_err(db_err)?;
            if n == 0 {
                return Err(bad("Deposit or withdrawal not found."));
            }
            id.clone()
        }
        None => {
            let id = new_id();
            conn.execute(
                "INSERT INTO cash_flows(id, account_id, time, amount, note, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?6)",
                params![id, account.id, time, amount, note, ts],
            )
            .map_err(db_err)?;
            id
        }
    };
    conn.query_row("SELECT id, account_id, time, amount, note, ticket FROM cash_flows WHERE id=?1", [&id], row).map_err(db_err)
}

pub fn delete(conn: &Connection, id: &str) -> AppResult<()> {
    conn.execute("UPDATE cash_flows SET deleted_at=?2, updated_at=?2 WHERE id=?1 AND deleted_at IS NULL", params![id, now()]).map_err(db_err)?;
    Ok(())
}

/// Stores MT5 balance deals once each (by ticket); a deleted one stays deleted.
pub fn import_mt5(conn: &Connection, account: &Account, deals: &[CashDeal]) -> AppResult<usize> {
    let d = calc::currency_decimals(&account.currency);
    let offset = account.server_offset_min.unwrap_or(0);
    let ts = now();
    let mut n = 0;
    for deal in deals {
        let amount = to_minor(deal.amount, d);
        if amount == 0 {
            continue;
        }
        let note: String = deal.comment.trim().chars().take(200).collect();
        n += conn
            .execute(
                "INSERT OR IGNORE INTO cash_flows(id, account_id, time, amount, note, ticket, created_at, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?7)",
                params![new_id(), account.id, utc_from_server(deal.time_msc, offset), amount, note, deal.ticket, ts],
            )
            .map_err(db_err)?;
    }
    Ok(n)
}

#[tauri::command]
pub fn journal_cash(j: State<'_, Journal>, account_id: Option<String>) -> AppResult<Vec<CashFlow>> {
    j.with(|c| list(c, account_id.as_deref()))
}
#[tauri::command]
pub fn journal_save_cash(j: State<'_, Journal>, lic: State<'_, crate::license::LicenseManager>, cash: CashInput) -> AppResult<CashFlow> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    j.with(|c| {
        super::access::check_writable(c, &cash.account_id, unlocked)?;
        save(c, &cash)
    })
}
#[tauri::command]
pub fn journal_delete_cash(j: State<'_, Journal>, lic: State<'_, crate::license::LicenseManager>, id: String) -> AppResult<()> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    j.with(|c| {
        if let Some(flow) = list(c, None)?.into_iter().find(|f| f.id == id) {
            super::access::check_writable(c, &flow.account_id, unlocked)?;
        }
        delete(c, &id)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, save_account, AccountInput};

    fn account(c: &Connection) -> Account {
        save_account(c, &AccountInput { name: "A".into(), kind: "live".into(), platform: "mt5".into(), currency: "USD".into(), starting_balance: "0".into(), ..Default::default() }).unwrap()
    }

    #[test]
    fn saves_edits_and_deletes() {
        let c = db::memory();
        let a = account(&c);
        let add = |amount: &str| CashInput { id: None, account_id: a.id.clone(), time: "2026-12-01T10:00:00+03:00".into(), amount: amount.into(), note: " top up ".into() };
        assert!(save(&c, &add("0")).is_err());
        let f = save(&c, &add("1000.50")).unwrap();
        assert_eq!((f.amount, f.time.as_str(), f.note.as_str(), f.from_mt5), (100_050, "2026-12-01T07:00:00Z", "top up", false));
        save(&c, &add("-200")).unwrap();
        assert_eq!(list(&c, Some(&a.id)).unwrap().iter().map(|x| x.amount).sum::<i64>(), 80_050);
        delete(&c, &f.id).unwrap();
        assert_eq!(list(&c, None).unwrap().len(), 1);
    }

    #[test]
    fn mt5_balance_deals_import_once() {
        let c = db::memory();
        let a = account(&c);
        let deals = vec![CashDeal { ticket: "9".into(), time_msc: 1_765_000_000_000, amount: 5000.0, comment: "Deposit".into() }];
        assert_eq!(import_mt5(&c, &a, &deals).unwrap(), 1);
        assert_eq!(import_mt5(&c, &a, &deals).unwrap(), 0);
        let l = list(&c, None).unwrap();
        assert_eq!((l[0].amount, l[0].from_mt5), (500_000, true));
    }
}
