//! Abay Trading Journal backend (docs/TRADING_JOURNAL_SPEC.md). Offline: all data lives in
//! `Documents\Abay Trading Journal\`. Store functions take a `&Connection` so they can be
//! tested; the `#[tauri::command]`s at the bottom only open the database and call them.

pub mod backup;
pub mod calc;
pub mod candles;
pub mod cash;
pub mod cloud;
pub mod db;
pub mod import;
pub mod mt5;
pub mod news;
pub mod notes;
pub mod playbook;
pub mod reports;

use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::State;

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}
fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}
fn db_err(e: rusqlite::Error) -> AppError {
    AppError::Other(format!("Journal database error: {e}"))
}
fn bad(msg: &str) -> AppError {
    AppError::InvalidOptions(msg.into())
}

// ---------- settings ----------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct JournalSettings {
    /// IANA zone such as "Africa/Addis_Ababa"; None = the PC's own time zone.
    pub timezone: Option<String>,
    /// Currency for totals across accounts.
    pub display_currency: String,
    /// Trades whose net P&L is within ± this amount count as breakeven (decimal string).
    pub breakeven: String,
    /// Let the journal start MetaTrader 5 when it needs it (sync, charts). Off = only while MT5
    /// is already open.
    pub auto_open_mt5: bool,
}

impl Default for JournalSettings {
    fn default() -> Self {
        Self { timezone: None, display_currency: "USD".into(), breakeven: "0".into(), auto_open_mt5: true }
    }
}

pub fn get_settings(conn: &Connection) -> AppResult<JournalSettings> {
    let json: Option<String> =
        conn.query_row("SELECT value FROM settings WHERE key = 'journal'", [], |r| r.get(0)).optional().map_err(db_err)?;
    Ok(json.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default())
}

/// App state saved as JSON under a "ui." key (e.g. backtest sessions), so backups include it.
fn check_ui_key(key: &str) -> AppResult<()> {
    if !key.starts_with("ui.") || key.len() > 64 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_') {
        return Err(bad("Unknown key."));
    }
    Ok(())
}

pub fn get_value(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    check_ui_key(key)?;
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0)).optional().map_err(db_err)
}

pub fn set_value(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    check_ui_key(key)?;
    if value.len() > 8 * 1024 * 1024 || serde_json::from_str::<serde_json::Value>(value).is_err() {
        return Err(bad("Saved data must be JSON under 8 MB."));
    }
    conn.execute("INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value]).map_err(db_err)?;
    Ok(())
}

pub fn set_settings(conn: &Connection, s: &JournalSettings) -> AppResult<()> {
    if !calc::valid_currency(&s.display_currency) {
        return Err(bad("Display currency must be a 3-letter code like USD."));
    }
    if s.timezone.as_deref().is_some_and(|z| z.is_empty() || z.len() > 64) {
        return Err(bad("Unknown time zone."));
    }
    calc::parse_money(&s.breakeven, 3).ok_or_else(|| bad("Breakeven range must be a number."))?;
    let old = get_settings(conn)?;
    conn.execute(
        "INSERT INTO settings(key, value) VALUES('journal', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [serde_json::to_string(s).unwrap()],
    )
    .map_err(db_err)?;
    if old.breakeven != s.breakeven {
        recompute_results(conn)?;
    }
    Ok(())
}

// ---------- accounts ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub broker: String,
    pub platform: String,
    pub login: String,
    pub currency: String,
    /// Minor units.
    pub starting_balance: i64,
    pub archived: bool,
    pub created_at: String,
    /// MT5 terminal64.exe this account syncs from ("" = not linked).
    pub terminal_path: String,
    /// Broker server time minus UTC, in minutes (None = not known yet).
    pub server_offset_min: Option<i64>,
    pub last_sync_at: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInput {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub broker: String,
    pub platform: String,
    #[serde(default)]
    pub login: String,
    pub currency: String,
    /// Decimal string, e.g. "10000".
    #[serde(default)]
    pub starting_balance: String,
    #[serde(default)]
    pub terminal_path: String,
    #[serde(default)]
    pub server_offset_min: Option<i64>,
}

fn account_row(r: &Row) -> rusqlite::Result<Account> {
    Ok(Account {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: r.get(2)?,
        broker: r.get(3)?,
        platform: r.get(4)?,
        login: r.get(5)?,
        currency: r.get(6)?,
        starting_balance: r.get(7)?,
        archived: r.get(8)?,
        created_at: r.get(9)?,
        terminal_path: r.get(10)?,
        server_offset_min: r.get(11)?,
        last_sync_at: r.get(12)?,
    })
}
const ACCOUNT_COLS: &str = "id, name, kind, broker, platform, login, currency, starting_balance, archived, created_at, terminal_path, server_offset_min, last_sync_at";

pub fn list_accounts(conn: &Connection) -> AppResult<Vec<Account>> {
    let mut st = conn
        .prepare(&format!("SELECT {ACCOUNT_COLS} FROM accounts WHERE deleted_at IS NULL ORDER BY archived, created_at"))
        .map_err(db_err)?;
    let rows = st.query_map([], account_row).map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

pub(crate) fn get_account(conn: &Connection, id: &str) -> AppResult<Account> {
    conn.query_row(&format!("SELECT {ACCOUNT_COLS} FROM accounts WHERE id = ?1 AND deleted_at IS NULL"), [id], account_row)
        .optional()
        .map_err(db_err)?
        .ok_or_else(|| bad("Account not found."))
}

pub fn save_account(conn: &Connection, a: &AccountInput) -> AppResult<Account> {
    let name = a.name.trim();
    if name.is_empty() || name.chars().count() > 60 {
        return Err(bad("Account name is required (up to 60 characters)."));
    }
    if !["live", "demo", "prop", "backtest"].contains(&a.kind.as_str()) {
        return Err(bad("Unknown account type."));
    }
    if !["mt5", "mt4", "csv", "manual"].contains(&a.platform.as_str()) {
        return Err(bad("Unknown platform."));
    }
    if !calc::valid_currency(&a.currency) {
        return Err(bad("Currency must be a 3-letter code like USD."));
    }
    if a.broker.chars().count() > 60 || a.login.chars().count() > 40 {
        return Err(bad("Broker or login is too long."));
    }
    let terminal = a.terminal_path.trim();
    if !terminal.is_empty() && (terminal.len() > 400 || !terminal.to_ascii_lowercase().ends_with("terminal64.exe")) {
        return Err(bad("Pick the MT5 terminal (terminal64.exe)."));
    }
    if a.server_offset_min.is_some_and(|m| !(-720..=840).contains(&m) || m % 15 != 0) {
        return Err(bad("Server time offset must be between UTC-12 and UTC+14."));
    }
    let balance = calc::parse_money(&a.starting_balance, calc::currency_decimals(&a.currency))
        .filter(|b| *b >= 0)
        .ok_or_else(|| bad("Starting balance must be a positive number."))?;
    let ts = now();
    let id = match &a.id {
        Some(id) => {
            let old = get_account(conn, id)?;
            let has_trades: bool = conn
                .query_row("SELECT EXISTS(SELECT 1 FROM trades WHERE account_id = ?1 AND deleted_at IS NULL)", [id], |r| r.get(0))
                .map_err(db_err)?;
            if has_trades && old.currency != a.currency {
                return Err(bad("The currency can't change once the account has trades."));
            }
            conn.execute(
                "UPDATE accounts SET name=?2, kind=?3, broker=?4, platform=?5, login=?6, currency=?7, starting_balance=?8, updated_at=?9,
                   terminal_path=?10, server_offset_min=?11 WHERE id=?1",
                params![id, name, a.kind, a.broker.trim(), a.platform, a.login.trim(), a.currency, balance, ts, terminal, a.server_offset_min],
            )
            .map_err(db_err)?;
            if old.server_offset_min != a.server_offset_min {
                mt5::rebuild_all(conn, id)?;
            }
            id.clone()
        }
        None => {
            let id = new_id();
            conn.execute(
                "INSERT INTO accounts(id, name, kind, broker, platform, login, currency, starting_balance, created_at, updated_at, terminal_path, server_offset_min)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10, ?11)",
                params![id, name, a.kind, a.broker.trim(), a.platform, a.login.trim(), a.currency, balance, ts, terminal, a.server_offset_min],
            )
            .map_err(db_err)?;
            id
        }
    };
    get_account(conn, &id)
}

pub fn set_archived(conn: &Connection, id: &str, archived: bool) -> AppResult<()> {
    get_account(conn, id)?;
    conn.execute("UPDATE accounts SET archived=?2, updated_at=?3 WHERE id=?1", params![id, archived, now()]).map_err(db_err)?;
    Ok(())
}

/// Soft-deletes the account and its trades.
pub fn delete_account(conn: &Connection, id: &str) -> AppResult<()> {
    get_account(conn, id)?;
    let ts = now();
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    tx.execute("UPDATE trades SET deleted_at=?2, updated_at=?2 WHERE account_id=?1 AND deleted_at IS NULL", params![id, ts]).map_err(db_err)?;
    tx.execute("UPDATE accounts SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, ts]).map_err(db_err)?;
    tx.commit().map_err(db_err)
}

// ---------- trades ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Trade {
    pub id: String,
    pub account_id: String,
    pub symbol: String,
    pub side: String,
    pub open_time: String,
    pub close_time: Option<String>,
    pub entry: String,
    pub exit: Option<String>,
    pub volume: String,
    pub stop: Option<String>,
    pub target: Option<String>,
    /// Minor units of the account currency.
    pub gross_pnl: i64,
    pub commission: i64,
    pub swap: i64,
    pub fees: i64,
    pub net_pnl: i64,
    pub result: String,
    pub r_multiple: Option<f64>,
    pub notes: String,
    /// "manual", "mt5", "mt4" or "csv".
    pub source: String,
    /// 1-5 stars, set in the trade journal.
    pub rating: Option<i64>,
    pub setup: String,
    pub grade: String,
    pub playbook_id: Option<String>,
    /// Indexes of the playbook rules ticked for this trade.
    pub rules_checked: Vec<usize>,
    pub tag_ids: Vec<String>,
    /// Furthest the price went against / for the trade while open, in price units (phase 7).
    pub mae: Option<f64>,
    pub mfe: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TradeInput {
    pub id: Option<String>,
    pub account_id: String,
    pub symbol: String,
    pub side: String,
    /// RFC 3339 (any offset; stored as UTC).
    pub open_time: String,
    pub close_time: Option<String>,
    pub entry: String,
    pub exit: Option<String>,
    pub volume: String,
    pub stop: Option<String>,
    pub target: Option<String>,
    /// Decimal strings in the account currency.
    pub gross_pnl: String,
    #[serde(default)]
    pub commission: String,
    #[serde(default)]
    pub swap: String,
    #[serde(default)]
    pub fees: String,
    #[serde(default)]
    pub notes: String,
}

const TRADE_COLS: &str = "id, account_id, symbol, side, open_time, close_time, entry, exit, volume, stop, target, gross_pnl, commission, swap, fees, net_pnl, result, r_multiple, notes";

fn trade_row(r: &Row) -> rusqlite::Result<Trade> {
    Ok(Trade {
        id: r.get(0)?,
        account_id: r.get(1)?,
        symbol: r.get(2)?,
        side: r.get(3)?,
        open_time: r.get(4)?,
        close_time: r.get(5)?,
        entry: r.get(6)?,
        exit: r.get(7)?,
        volume: r.get(8)?,
        stop: r.get(9)?,
        target: r.get(10)?,
        gross_pnl: r.get(11)?,
        commission: r.get(12)?,
        swap: r.get(13)?,
        fees: r.get(14)?,
        net_pnl: r.get(15)?,
        result: r.get(16)?,
        r_multiple: r.get(17)?,
        notes: r.get(18)?,
        source: r.get(19)?,
        rating: r.get(20)?,
        setup: r.get(21)?,
        grade: r.get(22)?,
        playbook_id: r.get(23)?,
        rules_checked: serde_json::from_str(&r.get::<_, String>(24)?).unwrap_or_default(),
        tag_ids: Vec::new(),
        mae: r.get(25)?,
        mfe: r.get(26)?,
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TradeFilter {
    pub account_id: Option<String>,
    /// RFC 3339 bounds on open time (UTC).
    pub from: Option<String>,
    pub to: Option<String>,
}

pub fn list_trades(conn: &Connection, f: &TradeFilter) -> AppResult<Vec<Trade>> {
    let mut st = conn
        .prepare(&format!(
            "SELECT {TRADE_COLS}, source, rating, setup, grade, playbook_id, rules_checked, mae, mfe FROM trades WHERE deleted_at IS NULL
               AND (?1 IS NULL OR account_id = ?1) AND (?2 IS NULL OR open_time >= ?2) AND (?3 IS NULL OR open_time < ?3)
             ORDER BY open_time DESC"
        ))
        .map_err(db_err)?;
    let rows = st.query_map(params![f.account_id, f.from, f.to], trade_row).map_err(db_err)?;
    let mut trades: Vec<Trade> = rows.collect::<Result<_, _>>().map_err(db_err)?;
    let mut tags = playbook::all_trade_tags(conn)?;
    for t in &mut trades {
        t.tag_ids = tags.remove(&t.id).unwrap_or_default();
    }
    Ok(trades)
}

pub(crate) fn get_trade(conn: &Connection, id: &str) -> AppResult<Trade> {
    let mut t = conn
        .query_row(&format!("SELECT {TRADE_COLS}, source, rating, setup, grade, playbook_id, rules_checked, mae, mfe FROM trades WHERE id = ?1 AND deleted_at IS NULL"), [id], trade_row)
        .optional()
        .map_err(db_err)?
        .ok_or_else(|| bad("Trade not found."))?;
    t.tag_ids = playbook::trade_tags(conn, id)?;
    Ok(t)
}

fn utc(s: &str, what: &str) -> AppResult<String> {
    chrono::DateTime::parse_from_rfc3339(s.trim())
        .map(|d| d.with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        .map_err(|_| bad(&format!("{what} is not a valid date and time.")))
}

fn opt_price(v: &Option<String>, what: &str) -> AppResult<Option<String>> {
    match v.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(s) => calc::parse_price(s).map(|_| Some(s.to_string())).ok_or_else(|| bad(&format!("{what} must be a positive number."))),
    }
}

fn breakeven_minor(conn: &Connection, currency: &str) -> AppResult<i64> {
    let s = get_settings(conn)?;
    // A breakeven with more decimals than the currency keeps is rounded down to what it can hold.
    let d = calc::currency_decimals(currency);
    let cents = calc::parse_money(&s.breakeven, 3).unwrap_or(0);
    Ok(cents / 10_i64.pow(3 - d.min(3)))
}

pub fn save_trade(conn: &Connection, t: &TradeInput) -> AppResult<Trade> {
    let account = get_account(conn, &t.account_id)?;
    let symbol = t.symbol.trim().to_uppercase();
    if symbol.is_empty() || symbol.len() > 32 {
        return Err(bad("Symbol is required (up to 32 characters)."));
    }
    if t.side != "buy" && t.side != "sell" {
        return Err(bad("Side must be buy or sell."));
    }
    let open = utc(&t.open_time, "Open time")?;
    let close = match t.close_time.as_deref().filter(|s| !s.trim().is_empty()) {
        Some(c) => Some(utc(c, "Close time")?),
        None => None,
    };
    if close.as_ref().is_some_and(|c| *c < open) {
        return Err(bad("Close time is before the open time."));
    }
    let entry = calc::parse_price(&t.entry).ok_or_else(|| bad("Entry price must be a positive number."))?;
    calc::parse_price(&t.volume).ok_or_else(|| bad("Size must be a positive number."))?;
    let exit = opt_price(&t.exit, "Exit price")?;
    let stop = opt_price(&t.stop, "Stop loss")?;
    let target = opt_price(&t.target, "Take profit")?;
    let d = calc::currency_decimals(&account.currency);
    let money = |s: &str, what: &str| calc::parse_money(s, d).ok_or_else(|| bad(&format!("{what} must be a number.")));
    let gross = money(&t.gross_pnl, "Profit/loss")?;
    let commission = money(&t.commission, "Commission")?.abs();
    let swap = money(&t.swap, "Swap")?;
    let fees = money(&t.fees, "Fees")?.abs();
    let net = calc::net_pnl(gross, commission, swap, fees);
    let result = calc::result(net, breakeven_minor(conn, &account.currency)?);
    let r = match (&exit, &stop) {
        (Some(x), Some(s)) => calc::r_multiple(&t.side, entry, calc::parse_price(x).unwrap(), calc::parse_price(s).unwrap()),
        _ => None,
    };
    if t.notes.len() > 100_000 {
        return Err(bad("Notes are too long."));
    }
    let ts = now();
    // Editing the numbers never touches notes: the trade journal saves those (notes::save_trade_journal).
    let id = t.id.clone().unwrap_or_else(new_id);
    if t.id.is_some() {
        get_trade(conn, &id)?;
    }
    conn.execute(
        &format!(
            "INSERT INTO trades({TRADE_COLS}, created_at, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?20)
             ON CONFLICT(id) DO UPDATE SET account_id=?2, symbol=?3, side=?4, open_time=?5, close_time=?6, entry=?7, exit=?8,
               volume=?9, stop=?10, target=?11, gross_pnl=?12, commission=?13, swap=?14, fees=?15, net_pnl=?16, result=?17,
               r_multiple=?18, updated_at=?20"
        ),
        params![
            id, account.id, symbol, t.side, open, close, t.entry.trim(), exit, t.volume.trim(), stop, target,
            gross, commission, swap, fees, net, result, r, t.notes, ts
        ],
    )
    .map_err(db_err)?;
    get_trade(conn, &id)
}

pub fn delete_trade(conn: &Connection, id: &str) -> AppResult<()> {
    get_trade(conn, id)?;
    let ts = now();
    conn.execute("UPDATE trades SET deleted_at=?2, updated_at=?2 WHERE id=?1", params![id, ts]).map_err(db_err)?;
    Ok(())
}

/// After the breakeven range changes, every trade's win/loss/be is worked out again.
fn recompute_results(conn: &Connection) -> AppResult<()> {
    let accounts = list_accounts(conn)?;
    for a in accounts {
        let be = breakeven_minor(conn, &a.currency)?;
        let mut st = conn.prepare("SELECT id, net_pnl FROM trades WHERE account_id = ?1").map_err(db_err)?;
        let rows: Vec<(String, i64)> =
            st.query_map([&a.id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        for (id, net) in rows {
            conn.execute("UPDATE trades SET result=?2 WHERE id=?1", params![id, calc::result(net, be)]).map_err(db_err)?;
        }
    }
    Ok(())
}

// ---------- Tauri commands ----------

/// The journal folder: `Documents\Abay Trading Journal`.
pub fn data_dir() -> PathBuf {
    dirs::document_dir().or_else(dirs::home_dir).unwrap_or_else(|| PathBuf::from(".")).join("Abay Trading Journal")
}

/// The database, opened on first use (only the journal app ever calls these commands).
#[derive(Default)]
pub struct Journal(Mutex<Option<Connection>>);

impl Journal {
    fn with<T>(&self, f: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            let dir = data_dir();
            for sub in ["", "media/screenshots", "media/voice", "backups"] {
                std::fs::create_dir_all(dir.join(sub))?;
            }
            *guard = Some(db::open(&dir.join("journal.db")).map_err(db_err)?);
        }
        f(guard.as_ref().unwrap())
    }

    /// Closes the database, runs `swap` (e.g. a restore replacing the files), and lets the next
    /// call reopen it.
    fn replace(&self, swap: impl FnOnce() -> AppResult<()>) -> AppResult<()> {
        let mut guard = self.0.lock().unwrap_or_else(|e| e.into_inner());
        *guard = None;
        swap()
    }
}

/// The free version allows one trading account; backtest accounts don't count.
pub(crate) fn check_account_limit(conn: &Connection, a: &AccountInput, unlocked: bool) -> AppResult<()> {
    if unlocked || a.kind == "backtest" {
        return Ok(());
    }
    let others: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM accounts WHERE deleted_at IS NULL AND kind <> 'backtest' AND id <> ?1",
            [a.id.as_deref().unwrap_or("")],
            |r| r.get(0),
        )
        .map_err(db_err)?;
    if others >= 1 {
        return Err(bad("The free version has 1 trading account (backtest accounts are free). Get Abay Pro for unlimited accounts."));
    }
    Ok(())
}

#[tauri::command]
pub fn journal_dir() -> String {
    data_dir().to_string_lossy().into_owned()
}
#[tauri::command]
pub fn journal_settings(j: State<'_, Journal>) -> AppResult<JournalSettings> {
    let s = j.with(get_settings)?;
    mt5::set_auto_open(s.auto_open_mt5);
    Ok(s)
}
#[tauri::command]
pub fn journal_set_settings(j: State<'_, Journal>, settings: JournalSettings) -> AppResult<()> {
    j.with(|c| set_settings(c, &settings))?;
    mt5::set_auto_open(settings.auto_open_mt5);
    Ok(())
}
#[tauri::command]
pub fn journal_get_value(j: State<'_, Journal>, key: String) -> AppResult<Option<String>> {
    j.with(|c| get_value(c, &key))
}
#[tauri::command]
pub fn journal_set_value(j: State<'_, Journal>, key: String, value: String) -> AppResult<()> {
    j.with(|c| set_value(c, &key, &value))
}
#[tauri::command]
pub fn journal_accounts(j: State<'_, Journal>) -> AppResult<Vec<Account>> {
    j.with(list_accounts)
}
#[tauri::command]
pub fn journal_save_account(j: State<'_, Journal>, lic: State<'_, crate::license::LicenseManager>, account: AccountInput) -> AppResult<Account> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    j.with(|c| {
        check_account_limit(c, &account, unlocked)?;
        save_account(c, &account)
    })
}
#[tauri::command]
pub fn journal_archive_account(j: State<'_, Journal>, id: String, archived: bool) -> AppResult<()> {
    j.with(|c| set_archived(c, &id, archived))
}
#[tauri::command]
pub fn journal_delete_account(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_account(c, &id))
}
#[tauri::command]
pub fn journal_trades(j: State<'_, Journal>, filter: TradeFilter) -> AppResult<Vec<Trade>> {
    j.with(|c| list_trades(c, &filter))
}
#[tauri::command]
pub fn journal_save_trade(j: State<'_, Journal>, trade: TradeInput) -> AppResult<Trade> {
    j.with(|c| save_trade(c, &trade))
}
#[tauri::command]
pub fn journal_delete_trade(j: State<'_, Journal>, id: String) -> AppResult<()> {
    j.with(|c| delete_trade(c, &id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(conn: &Connection, currency: &str) -> Account {
        save_account(
            conn,
            &AccountInput {
                id: None,
                name: "Main".into(),
                kind: "live".into(),
                broker: "".into(),
                platform: "manual".into(),
                login: "".into(),
                currency: currency.into(),
                starting_balance: "10000".into(),
                ..Default::default()
            },
        )
        .unwrap()
    }

    #[test]
    fn ui_values_need_a_ui_key_and_json() {
        let conn = db::memory();
        assert!(set_value(&conn, "journal", "{}").is_err());
        assert!(set_value(&conn, "ui.x", "not json").is_err());
        set_value(&conn, "ui.backtest_sessions", "[1]").unwrap();
        set_value(&conn, "ui.backtest_sessions", "[2]").unwrap();
        assert_eq!(get_value(&conn, "ui.backtest_sessions").unwrap().as_deref(), Some("[2]"));
        assert_eq!(get_value(&conn, "ui.none").unwrap(), None);
    }

    #[test]
    fn free_version_allows_one_trading_account() {
        let conn = db::memory();
        let first = account(&conn, "USD");
        let new = |kind: &str| AccountInput { name: "x".into(), kind: kind.into(), platform: "manual".into(), currency: "USD".into(), ..Default::default() };
        assert!(check_account_limit(&conn, &new("demo"), false).is_err());
        assert!(check_account_limit(&conn, &new("demo"), true).is_ok());
        assert!(check_account_limit(&conn, &new("backtest"), false).is_ok());
        let edit = AccountInput { id: Some(first.id), ..new("live") };
        assert!(check_account_limit(&conn, &edit, false).is_ok());
    }

    fn trade(account_id: &str) -> TradeInput {
        TradeInput {
            id: None,
            account_id: account_id.into(),
            symbol: "xauusd".into(),
            side: "buy".into(),
            open_time: "2026-12-10T13:30:00+03:00".into(),
            close_time: Some("2026-12-10T15:00:00+03:00".into()),
            entry: "2650.10".into(),
            exit: Some("2660.10".into()),
            volume: "0.5".into(),
            stop: Some("2645.10".into()),
            target: None,
            gross_pnl: "500".into(),
            commission: "3.50".into(),
            swap: "-1.20".into(),
            fees: "".into(),
            notes: "".into(),
        }
    }

    #[test]
    fn account_round_trip_and_validation() {
        let c = db::memory();
        let a = account(&c, "USD");
        assert_eq!(a.starting_balance, 1_000_000);
        assert_eq!(list_accounts(&c).unwrap().len(), 1);
        let mut bad_input = AccountInput { id: None, name: " ".into(), kind: "live".into(), broker: "".into(), platform: "manual".into(), login: "".into(), currency: "USD".into(), starting_balance: "".into(), ..Default::default() };
        assert!(save_account(&c, &bad_input).is_err());
        bad_input.name = "X".into();
        bad_input.currency = "usd".into();
        assert!(save_account(&c, &bad_input).is_err());
    }

    #[test]
    fn trade_math_is_stored() {
        let c = db::memory();
        let a = account(&c, "USD");
        let t = save_trade(&c, &trade(&a.id)).unwrap();
        assert_eq!(t.symbol, "XAUUSD");
        assert_eq!(t.open_time, "2026-12-10T10:30:00Z"); // stored as UTC
        assert_eq!(t.net_pnl, 50000 - 350 - 120);
        assert_eq!(t.result, "win");
        assert_eq!(t.r_multiple, Some(2.0));
    }

    #[test]
    fn trade_validation() {
        let c = db::memory();
        let a = account(&c, "USD");
        let mut t = trade(&a.id);
        t.close_time = Some("2026-12-09T10:00:00Z".into());
        assert!(save_trade(&c, &t).is_err());
        let mut t = trade(&a.id);
        t.side = "long".into();
        assert!(save_trade(&c, &t).is_err());
        let mut t = trade(&a.id);
        t.account_id = "nope".into();
        assert!(save_trade(&c, &t).is_err());
    }

    #[test]
    fn breakeven_change_recomputes_results() {
        let c = db::memory();
        let a = account(&c, "USD");
        let mut t = trade(&a.id);
        t.gross_pnl = "4".into();
        t.commission = "".into();
        t.swap = "".into();
        let saved = save_trade(&c, &t).unwrap();
        assert_eq!(saved.result, "win");
        set_settings(&c, &JournalSettings { breakeven: "5".into(), ..Default::default() }).unwrap();
        assert_eq!(list_trades(&c, &TradeFilter::default()).unwrap()[0].result, "be");
    }

    #[test]
    fn edit_and_delete() {
        let c = db::memory();
        let a = account(&c, "USD");
        let saved = save_trade(&c, &trade(&a.id)).unwrap();
        let mut t = trade(&a.id);
        t.id = Some(saved.id.clone());
        t.gross_pnl = "-100".into();
        assert_eq!(save_trade(&c, &t).unwrap().result, "loss");
        assert_eq!(list_trades(&c, &TradeFilter::default()).unwrap().len(), 1);
        delete_account(&c, &a.id).unwrap();
        assert!(list_trades(&c, &TradeFilter::default()).unwrap().is_empty());
        assert!(list_accounts(&c).unwrap().is_empty());
    }

    #[test]
    fn currency_locked_once_trades_exist() {
        let c = db::memory();
        let a = account(&c, "USD");
        save_trade(&c, &trade(&a.id)).unwrap();
        let change = AccountInput { id: Some(a.id), name: "Main".into(), kind: "live".into(), broker: "".into(), platform: "manual".into(), login: "".into(), currency: "EUR".into(), starting_balance: "10000".into(), ..Default::default() };
        assert!(save_account(&c, &change).is_err());
    }
}
