//! Phase 7: candles from the local MT5 for the trade chart and replay, and MAE / MFE per trade
//! (docs/TRADING_JOURNAL_SPEC.md F-2.1, F-2.5, F-11, F-12). Candles are cached in the database
//! once a range lies fully in the past, so charts open offline after the first look.

use super::mt5::{check_terminal, run_helper};
use super::{bad, db_err, get_account, get_trade, Account, Journal, Trade};
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

/// Timeframes and their length in seconds.
pub const TIMEFRAMES: [(&str, i64); 7] = [("M1", 60), ("M5", 300), ("M15", 900), ("M30", 1800), ("H1", 3600), ("H4", 14_400), ("D1", 86_400)];

/// Most bars we read in one go.
const MAX_BARS: i64 = 20_000;

fn tf_secs(tf: &str) -> AppResult<i64> {
    TIMEFRAMES.iter().find(|(n, _)| *n == tf).map(|(_, s)| *s).ok_or_else(|| bad("Unknown timeframe."))
}

/// A timeframe that shows the trade in roughly 60-400 bars.
pub fn auto_tf(duration_s: i64) -> &'static str {
    let d = duration_s.max(60);
    match d {
        d if d <= 6 * 3600 => "M1",
        d if d <= 36 * 3600 => "M5",
        d if d <= 4 * 86_400 => "M15",
        d if d <= 8 * 86_400 => "M30",
        d if d <= 16 * 86_400 => "H1",
        d if d <= 66 * 86_400 => "H4",
        _ => "D1",
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
pub struct Candle {
    /// Bar open time, UTC seconds.
    pub t: i64,
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
}

fn secs(iso: &str) -> AppResult<i64> {
    chrono::DateTime::parse_from_rfc3339(iso).map(|d| d.timestamp()).map_err(|_| bad("Invalid time."))
}

/// The MT5 to read candles from: the trade's own account if linked, else any linked account.
fn source(conn: &Connection, account: &Account) -> AppResult<(String, i64)> {
    if !account.terminal_path.is_empty() {
        return Ok((account.terminal_path.clone(), account.server_offset_min.unwrap_or(0)));
    }
    let other: Option<(String, Option<i64>)> = conn
        .query_row(
            "SELECT terminal_path, server_offset_min FROM accounts WHERE deleted_at IS NULL AND terminal_path <> '' ORDER BY archived LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(db_err)?;
    other.map(|(p, o)| (p, o.unwrap_or(0))).ok_or_else(|| bad("Charts need an MT5 link. Link an account to MT5 in Accounts."))
}

fn cached(conn: &Connection, symbol: &str, tf: &str, from: i64, to: i64) -> AppResult<Option<Vec<Candle>>> {
    let covered: Option<i64> = conn
        .query_row("SELECT 1 FROM candle_fetches WHERE symbol=?1 AND tf=?2 AND from_s<=?3 AND to_s>=?4 LIMIT 1", params![symbol, tf, from, to], |r| r.get(0))
        .optional()
        .map_err(db_err)?;
    if covered.is_none() {
        return Ok(None);
    }
    let mut st = conn
        .prepare("SELECT time, open, high, low, close FROM candles WHERE symbol=?1 AND tf=?2 AND time>=?3 AND time<=?4 ORDER BY time")
        .map_err(db_err)?;
    let rows = st
        .query_map(params![symbol, tf, from, to], |r| Ok(Candle { t: r.get(0)?, o: r.get(1)?, h: r.get(2)?, l: r.get(3)?, c: r.get(4)? }))
        .map_err(db_err)?;
    Ok(Some(rows.collect::<Result<_, _>>().map_err(db_err)?))
}

pub(crate) fn store(conn: &Connection, symbol: &str, tf: &str, from: i64, to: i64, candles: &[Candle], now: i64) -> AppResult<()> {
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    for c in candles {
        tx.execute(
            "INSERT OR REPLACE INTO candles(symbol, tf, time, open, high, low, close) VALUES (?1,?2,?3,?4,?5,?6,?7)",
            params![symbol, tf, c.t, c.o, c.h, c.l, c.c],
        )
        .map_err(db_err)?;
    }
    // Only a range that is fully over can be trusted not to change.
    if to < now - 3600 {
        tx.execute("INSERT INTO candle_fetches(symbol, tf, from_s, to_s) VALUES (?1,?2,?3,?4)", params![symbol, tf, from, to]).map_err(db_err)?;
    }
    tx.commit().map_err(db_err)
}

#[derive(Deserialize)]
struct CandlesAnswer {
    digits: u32,
    candles: Vec<(i64, f64, f64, f64, f64)>,
}

/// Reads candles from MT5 (blocking). `from`/`to` are UTC seconds.
fn fetch(path: &str, offset_min: i64, symbol: &str, tf: &str, from: i64, to: i64) -> AppResult<(u32, Vec<Candle>)> {
    check_terminal(path)?;
    let shift = offset_min * 60;
    let a: CandlesAnswer = run_helper(&[
        "candles",
        "--path",
        path,
        "--symbol",
        symbol,
        "--tf",
        tf,
        "--from",
        &(from + shift).to_string(),
        "--to",
        &(to + shift).to_string(),
    ])?;
    Ok((a.digits, a.candles.into_iter().map(|(t, o, h, l, c)| Candle { t: t - shift, o, h, l, c }).collect()))
}

/// Furthest move against (MAE) and for (MFE) the trade, in price units, from bars that overlap
/// the time it was open. Bar extremes can come from just before entry or after exit on the
/// first / last bar, so short trades should use M1.
pub fn excursions(candles: &[Candle], tf_s: i64, side: &str, entry: f64, open: i64, close: i64) -> Option<(f64, f64)> {
    let bars: Vec<&Candle> = candles.iter().filter(|c| c.t + tf_s > open && c.t <= close).collect();
    if bars.is_empty() {
        return None;
    }
    let lo = bars.iter().map(|c| c.l).fold(f64::INFINITY, f64::min);
    let hi = bars.iter().map(|c| c.h).fold(f64::NEG_INFINITY, f64::max);
    let (against, favour) = if side == "buy" { (entry - lo, hi - entry) } else { (hi - entry, entry - lo) };
    Some((against.max(0.0), favour.max(0.0)))
}

fn save_excursions(conn: &Connection, id: &str, mae: f64, mfe: f64) -> AppResult<()> {
    conn.execute("UPDATE trades SET mae=?2, mfe=?3 WHERE id=?1", params![id, mae, mfe]).map_err(db_err)?;
    Ok(())
}

fn excursion_tf(duration_s: i64) -> &'static str {
    if duration_s <= 2 * 86_400 {
        "M1"
    } else if duration_s <= 10 * 86_400 {
        "M5"
    } else {
        "H1"
    }
}

/// What a trade's chart or MAE needs: source, symbol and range.
struct Plan {
    trade: Trade,
    path: String,
    offset: i64,
    open: i64,
    close: Option<i64>,
}

fn plan(conn: &Connection, trade_id: &str) -> AppResult<Plan> {
    let trade = get_trade(conn, trade_id)?;
    let account = get_account(conn, &trade.account_id)?;
    let (path, offset) = source(conn, &account)?;
    let open = secs(&trade.open_time)?;
    let close = trade.close_time.as_deref().map(secs).transpose()?;
    Ok(Plan { trade, path, offset, open, close })
}

/// Candles from the cache, or MT5 then cached.
fn candles_for(j: &Journal, p: &Plan, tf: &str, from: i64, to: i64) -> AppResult<(Option<u32>, Vec<Candle>)> {
    load(j, &p.path, p.offset, &p.trade.symbol, tf, from, to)
}

fn load(j: &Journal, path: &str, offset: i64, symbol: &str, tf: &str, from: i64, to: i64) -> AppResult<(Option<u32>, Vec<Candle>)> {
    let tf_s = tf_secs(tf)?;
    if to <= from || (to - from) / tf_s > MAX_BARS {
        return Err(bad("That's too many candles. Pick a bigger timeframe."));
    }
    let symbol = symbol.trim().to_string();
    if symbol.is_empty() {
        return Err(bad("Pick a symbol."));
    }
    if let Some(c) = j.with(|c| cached(c, &symbol, tf, from, to))? {
        if !c.is_empty() {
            return Ok((None, c));
        }
    }
    let (digits, candles) = fetch(path, offset, &symbol, tf, from, to)?;
    let now = chrono::Utc::now().timestamp();
    j.with(|c| store(c, &symbol, tf, from, to, &candles, now))?;
    Ok((Some(digits), candles))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chart {
    pub tf: String,
    pub candles: Vec<Candle>,
    /// Price decimals, when MT5 was asked (None when served from the cache).
    pub digits: Option<u32>,
    pub trade: Trade,
}

fn chart(j: &Journal, trade_id: &str, tf: Option<String>) -> AppResult<Chart> {
    let p = j.with(|c| plan(c, trade_id))?;
    let now = chrono::Utc::now().timestamp();
    let end = p.close.unwrap_or(now);
    let dur = (end - p.open).max(60);
    let tf = tf.unwrap_or_else(|| auto_tf(dur).to_string());
    let tf_s = tf_secs(&tf)?;
    let pad = (dur / 2).max(40 * tf_s);
    let (from, to) = (p.open - pad, (end + pad).min(now));
    let (digits, candles) = candles_for(j, &p, &tf, from, to)?;
    let mut trade = p.trade.clone();
    // Fill MAE / MFE the first time a closed trade is charted on M1.
    if let (Some(close), "M1", None) = (p.close, tf.as_str(), trade.mae) {
        if let Ok(entry) = trade.entry.parse::<f64>() {
            if let Some((mae, mfe)) = excursions(&candles, tf_s, &trade.side, entry, p.open, close) {
                j.with(|c| save_excursions(c, &trade.id, mae, mfe))?;
                trade.mae = Some(mae);
                trade.mfe = Some(mfe);
            }
        }
    }
    Ok(Chart { tf, candles, digits, trade })
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcursionResult {
    pub done: usize,
    pub failed: usize,
    /// Closed trades still without MAE/MFE after this run.
    pub left: usize,
    pub last_error: Option<String>,
}

/// Fills MAE / MFE for up to `limit` closed trades that don't have them yet.
fn compute_missing(j: &Journal, account_id: Option<String>, limit: usize) -> AppResult<ExcursionResult> {
    let ids: Vec<String> = j.with(|c| {
        let mut st = c
            .prepare(
                "SELECT id FROM trades WHERE deleted_at IS NULL AND close_time IS NOT NULL AND mae IS NULL
                   AND (?1 IS NULL OR account_id=?1) ORDER BY close_time DESC",
            )
            .map_err(db_err)?;
        let rows = st.query_map([&account_id], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    })?;
    let mut res = ExcursionResult::default();
    for id in ids.iter().take(limit) {
        let outcome = (|| -> AppResult<()> {
            let p = j.with(|c| plan(c, id))?;
            let close = p.close.ok_or_else(|| bad("Trade is open."))?;
            let tf = excursion_tf(close - p.open);
            let tf_s = tf_secs(tf)?;
            let entry: f64 = p.trade.entry.parse().map_err(|_| bad("Bad entry price."))?;
            let (from, to) = (p.open - tf_s, close + tf_s);
            let (_, candles) = candles_for(j, &p, tf, from, to)?;
            let (mae, mfe) = excursions(&candles, tf_s, &p.trade.side, entry, p.open, close).ok_or_else(|| bad("No candles for this trade's time."))?;
            j.with(|c| save_excursions(c, id, mae, mfe))
        })();
        match outcome {
            Ok(()) => res.done += 1,
            Err(e) => {
                res.failed += 1;
                res.last_error = Some(e.to_string());
            }
        }
    }
    res.left = ids.len() - res.done;
    Ok(res)
}

#[tauri::command]
pub async fn journal_trade_chart(app: tauri::AppHandle, trade_id: String, tf: Option<String>) -> AppResult<Chart> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || chart(&app.state::<Journal>(), &trade_id, tf))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

#[tauri::command]
pub async fn journal_compute_excursions(app: tauri::AppHandle, account_id: Option<String>) -> AppResult<ExcursionResult> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || compute_missing(&app.state::<Journal>(), account_id, 100))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candles {
    pub candles: Vec<Candle>,
    pub digits: Option<u32>,
}

/// Candles for any symbol and range (backtesting). `from`/`to` are UTC seconds; MT5 comes
/// from the account if linked, else any linked account.
#[tauri::command]
pub async fn journal_candles(app: tauri::AppHandle, account_id: String, symbol: String, tf: String, from: i64, to: i64) -> AppResult<Candles> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let j = app.state::<Journal>();
        let (path, offset) = j.with(|c| {
            let account = get_account(c, &account_id)?;
            source(c, &account)
        })?;
        let now = chrono::Utc::now().timestamp();
        let (digits, candles) = load(&j, &path, offset, &symbol, &tf, from, to.min(now))?;
        Ok(Candles { candles, digits })
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Symbol {
    pub name: String,
    pub description: String,
    pub path: String,
    pub digits: u32,
    pub visible: bool,
}

/// Every symbol the broker offers, for the chart's symbol search.
#[tauri::command]
pub async fn journal_mt5_symbols(app: tauri::AppHandle, account_id: String) -> AppResult<Vec<Symbol>> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        let j = app.state::<Journal>();
        let (path, _) = j.with(|c| {
            let account = get_account(c, &account_id)?;
            source(c, &account)
        })?;
        check_terminal(&path)?;
        #[derive(Deserialize)]
        struct A {
            symbols: Vec<Symbol>,
        }
        run_helper::<A>(&["symbols", "--path", &path]).map(|a| a.symbols)
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::db;

    fn bar(t: i64, o: f64, h: f64, l: f64, c: f64) -> Candle {
        Candle { t, o, h, l, c }
    }

    #[test]
    fn picks_a_timeframe_for_the_length() {
        assert_eq!(auto_tf(30 * 60), "M1");
        assert_eq!(auto_tf(20 * 3600), "M5");
        assert_eq!(auto_tf(30 * 86_400), "H4");
        assert_eq!(auto_tf(200 * 86_400), "D1");
    }

    #[test]
    fn excursions_for_buy_and_sell() {
        let c = [bar(0, 10.0, 11.0, 9.0, 10.0), bar(60, 10.0, 13.0, 9.5, 12.0), bar(120, 12.0, 20.0, 1.0, 12.0)];
        // trade open 30s..100s: bars at 0 and 60 overlap, the bar at 120 doesn't
        assert_eq!(excursions(&c, 60, "buy", 10.0, 30, 100), Some((1.0, 3.0)));
        assert_eq!(excursions(&c, 60, "sell", 10.0, 30, 100), Some((3.0, 1.0)));
        // never negative: price always above a buy's entry
        assert_eq!(excursions(&c, 60, "buy", 8.0, 30, 100), Some((0.0, 5.0)));
        assert_eq!(excursions(&c, 60, "buy", 10.0, 500, 600), None);
    }

    #[test]
    fn cache_only_trusts_finished_ranges() {
        let c = db::memory();
        let bars = [bar(100, 1.0, 2.0, 0.5, 1.5)];
        store(&c, "XAUUSD", "M1", 0, 200, &bars, 10_000).unwrap();
        assert_eq!(cached(&c, "XAUUSD", "M1", 50, 150).unwrap(), Some(bars.to_vec()));
        assert_eq!(cached(&c, "XAUUSD", "M1", 50, 300).unwrap(), None);
        // a range ending within the last hour is stored but not marked as complete
        store(&c, "EURUSD", "M1", 0, 9_900, &bars, 10_000).unwrap();
        assert_eq!(cached(&c, "EURUSD", "M1", 0, 9_900).unwrap(), None);
    }
}
