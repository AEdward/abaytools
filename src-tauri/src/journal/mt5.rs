//! MT5 link (spec F-1.3, F-1.6, F-1.10). A helper program (helpers/mt5/abay_mt5.py, shipped as
//! abay-mt5.exe) reads deals from the MT5 terminal already logged in on this PC. Deals are stored
//! once each (unique ticket) as executions; each MT5 position becomes one trade, so partial
//! closes and scale-ins are merged. Times come in broker server time and are converted to UTC
//! with the account's server offset.

use super::{bad, calc, db_err, get_account, new_id, now, Account, Journal};
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::process::Command;
use tauri::State;

// ---------- helper process ----------

/// The helper: abay-mt5.exe next to the app, or in a dev build the Python script in the repo.
fn helper_command() -> AppResult<Command> {
    if let Some(exe) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("abay-mt5.exe"))).filter(|p| p.is_file()) {
        return Ok(Command::new(exe));
    }
    #[cfg(debug_assertions)]
    {
        let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../helpers/mt5/abay_mt5.py");
        if script.is_file() {
            // Dev only: ABAY_PYTHON, else the workspace venv (has MetaTrader5), else PATH python.
            let venv = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.venv/Scripts/python.exe");
            let python = std::env::var_os("ABAY_PYTHON")
                .map(PathBuf::from)
                .or_else(|| venv.is_file().then_some(venv))
                .unwrap_or_else(|| PathBuf::from("python"));
            let mut c = Command::new(python);
            c.arg(script);
            return Ok(c);
        }
    }
    Err(AppError::Other("The MT5 link is missing. Reinstall Abay Trading Journal.".into()))
}

/// Runs the helper with fixed arguments (never a shell string) and parses its JSON answer.
pub(crate) fn run_helper<T: for<'de> Deserialize<'de>>(args: &[&str]) -> AppResult<T> {
    let mut cmd = helper_command()?;
    cmd.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    let out = cmd.output().map_err(|e| AppError::Other(format!("Couldn't start the MT5 link: {e}")))?;
    let text = String::from_utf8_lossy(&out.stdout);
    #[derive(Deserialize)]
    struct Status {
        ok: bool,
        error: Option<String>,
    }
    let status: Status = serde_json::from_str(&text).map_err(|_| AppError::Other("The MT5 link gave no answer. Is MT5 installed?".into()))?;
    if !status.ok {
        return Err(AppError::Other(status.error.unwrap_or_else(|| "MT5 error.".into())));
    }
    serde_json::from_str(&text).map_err(|e| AppError::Other(format!("Unexpected answer from the MT5 link: {e}")))
}

pub(crate) fn check_terminal(path: &str) -> AppResult<()> {
    if path.is_empty() || !path.to_ascii_lowercase().ends_with("terminal64.exe") || !std::path::Path::new(path).is_file() {
        return Err(bad("MT5 terminal not found. Pick it again in the account settings."));
    }
    // Connecting starts MT5 when it is closed; with the setting off, wait for the user to open it.
    if !AUTO_OPEN.load(Ordering::Relaxed) && !mt5_running() {
        return Err(bad("MetaTrader 5 is closed. Open it, or turn on \"Open MetaTrader 5 automatically\" in Settings."));
    }
    Ok(())
}

static AUTO_OPEN: AtomicBool = AtomicBool::new(true);

/// From the journal settings (read when the window loads them, and when they are saved).
pub(crate) fn set_auto_open(on: bool) {
    AUTO_OPEN.store(on, Ordering::Relaxed);
}

/// Is any MetaTrader 5 terminal running? (Windows task list; fixed arguments, no shell.)
fn mt5_running() -> bool {
    let mut cmd = Command::new("tasklist");
    cmd.args(["/FI", "IMAGENAME eq terminal64.exe", "/FO", "CSV", "/NH"]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
    cmd.output().map(|o| String::from_utf8_lossy(&o.stdout).to_ascii_lowercase().contains("terminal64.exe")).unwrap_or(true)
}

// ---------- data from the helper ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Terminal {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mt5Account {
    pub login: String,
    pub name: String,
    pub server: String,
    pub company: String,
    pub currency: String,
    pub balance: f64,
    /// Balance plus open positions' profit; missing from older helpers.
    #[serde(default)]
    pub equity: Option<f64>,
    pub trade_mode: String,
    pub server_offset_min: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deal {
    pub ticket: String,
    pub position_id: String,
    pub time_msc: i64,
    #[serde(rename = "type")]
    pub side: String,
    pub entry: String,
    pub symbol: String,
    pub volume: f64,
    pub price: String,
    pub commission: f64,
    pub swap: f64,
    pub fee: f64,
    pub profit: f64,
    pub sl: Option<String>,
    pub tp: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DealsAnswer {
    login: String,
    server_offset_min: Option<i64>,
    deals: Vec<Deal>,
    #[serde(default)]
    cash: Vec<super::cash::CashDeal>,
}

// ---------- building trades ----------

pub(crate) fn to_minor(v: f64, decimals: u32) -> i64 {
    (v * 10f64.powi(decimals as i32)).round() as i64
}

fn decimals_of(price: &str) -> usize {
    price.split_once('.').map_or(0, |(_, f)| f.len())
}

/// Volume-weighted average price, written with as many decimals as the inputs had.
fn avg_price(fills: &[(f64, &str)]) -> Option<String> {
    let vol: f64 = fills.iter().map(|(v, _)| v).sum();
    if vol <= 0.0 {
        return None;
    }
    let sum: f64 = fills.iter().map(|(v, p)| v * p.parse::<f64>().unwrap_or(0.0)).sum();
    let d = fills.iter().map(|(_, p)| decimals_of(p)).max().unwrap_or(5);
    Some(format!("{:.*}", d, sum / vol))
}

pub(crate) fn utc_from_server(server_msc: i64, offset_min: i64) -> String {
    let ms = server_msc - offset_min * 60_000;
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .unwrap_or_default()
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// One stored execution row.
struct Exec {
    server_msc: i64,
    kind: String,
    side: String,
    symbol: String,
    volume: f64,
    price: String,
    commission: i64,
    swap: i64,
    fee: i64,
    profit: i64,
    sl: Option<String>,
    tp: Option<String>,
}

/// Rebuilds the trade for one position from its executions. Keeps the user's notes and any
/// stop/target they typed if MT5 has none.
fn rebuild_position(conn: &Connection, account: &Account, position_id: &str) -> AppResult<()> {
    let mut st = conn
        .prepare(
            "SELECT server_msc, kind, side, symbol, volume, price, commission, swap, fee, profit, sl, tp
             FROM executions WHERE account_id=?1 AND position_id=?2 ORDER BY server_msc, ticket",
        )
        .map_err(db_err)?;
    let execs: Vec<Exec> = st
        .query_map(params![account.id, position_id], |r| {
            Ok(Exec {
                server_msc: r.get(0)?,
                kind: r.get(1)?,
                side: r.get(2)?,
                symbol: r.get(3)?,
                volume: r.get::<_, String>(4)?.parse().unwrap_or(0.0),
                price: r.get(5)?,
                commission: r.get(6)?,
                swap: r.get(7)?,
                fee: r.get(8)?,
                profit: r.get(9)?,
                sl: r.get(10)?,
                tp: r.get(11)?,
            })
        })
        .map_err(db_err)?
        .collect::<Result<_, _>>()
        .map_err(db_err)?;
    let ins: Vec<&Exec> = execs.iter().filter(|e| e.kind == "in").collect();
    let Some(first) = ins.first() else { return Ok(()) }; // opened before the imported history
    let outs: Vec<&Exec> = execs.iter().filter(|e| e.kind != "in").collect();
    let in_vol: f64 = ins.iter().map(|e| e.volume).sum();
    let out_vol: f64 = outs.iter().map(|e| e.volume).sum();
    let closed = out_vol + 1e-9 >= in_vol;
    let offset = account.server_offset_min.unwrap_or(0);
    let entry = avg_price(&ins.iter().map(|e| (e.volume, e.price.as_str())).collect::<Vec<_>>()).unwrap_or_else(|| first.price.clone());
    let exit = avg_price(&outs.iter().map(|e| (e.volume, e.price.as_str())).collect::<Vec<_>>());
    let gross: i64 = execs.iter().map(|e| e.profit).sum();
    let commission: i64 = execs.iter().map(|e| e.commission.abs()).sum();
    let swap: i64 = execs.iter().map(|e| e.swap).sum();
    let fees: i64 = execs.iter().map(|e| e.fee.abs()).sum();
    let net = calc::net_pnl(gross, commission, swap, fees);
    let be = super::breakeven_minor(conn, &account.currency)?;
    let result = calc::result(net, be);
    let sl = execs.iter().rev().find_map(|e| e.sl.clone());
    let tp = execs.iter().rev().find_map(|e| e.tp.clone());
    let open_time = utc_from_server(first.server_msc, offset);
    let close_time = closed.then(|| utc_from_server(outs.last().map_or(first.server_msc, |e| e.server_msc), offset));
    let volume = format!("{}", (in_vol * 100.0).round() / 100.0);
    let ts = now();
    // Insert, or update the numbers of the existing trade for this position.
    conn.execute(
        "INSERT INTO trades(id, account_id, symbol, side, open_time, close_time, entry, exit, volume, stop, target,
            gross_pnl, commission, swap, fees, net_pnl, result, r_multiple, notes, created_at, updated_at, position_id, source)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,NULL,'',?18,?18,?19,'mt5')
         ON CONFLICT(account_id, position_id) WHERE position_id IS NOT NULL DO UPDATE SET
            symbol=excluded.symbol, side=excluded.side, open_time=excluded.open_time, close_time=excluded.close_time,
            entry=excluded.entry, exit=excluded.exit, volume=excluded.volume,
            stop=COALESCE(excluded.stop, trades.stop), target=COALESCE(excluded.target, trades.target),
            gross_pnl=excluded.gross_pnl, commission=excluded.commission, swap=excluded.swap, fees=excluded.fees,
            net_pnl=excluded.net_pnl, result=excluded.result, updated_at=excluded.updated_at",
        params![
            new_id(), account.id, first.symbol, first.side, open_time, close_time, entry, exit, volume, sl, tp,
            gross, commission, swap, fees, net, result, ts, position_id
        ],
    )
    .map_err(db_err)?;
    // R needs the final stop (which may be the user's), so it is worked out after the upsert.
    let (side, entry, exit, stop): (String, String, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT side, entry, exit, stop FROM trades WHERE account_id=?1 AND position_id=?2",
            params![account.id, position_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .map_err(db_err)?;
    let r = match (calc::parse_price(&entry), exit.as_deref().and_then(calc::parse_price), stop.as_deref().and_then(calc::parse_price)) {
        (Some(e), Some(x), Some(s)) => calc::r_multiple(&side, e, x, s),
        _ => None,
    };
    conn.execute("UPDATE trades SET r_multiple=?3 WHERE account_id=?1 AND position_id=?2", params![account.id, position_id, r]).map_err(db_err)?;
    Ok(())
}

/// After the server offset changes, every imported trade's times are worked out again.
pub fn rebuild_all(conn: &Connection, account_id: &str) -> AppResult<()> {
    let account = get_account(conn, account_id)?;
    let mut st = conn.prepare("SELECT DISTINCT position_id FROM executions WHERE account_id=?1").map_err(db_err)?;
    let ids: Vec<String> = st.query_map([account_id], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
    for id in ids {
        rebuild_position(conn, &account, &id)?;
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub new_deals: usize,
    pub trades_updated: usize,
    /// Deposits / withdrawals added by this sync.
    pub new_cash: usize,
}

/// Stores new deals (duplicates by ticket are skipped) and rebuilds the positions they touch.
pub fn import_deals(conn: &Connection, account_id: &str, deals: &[Deal]) -> AppResult<SyncResult> {
    let account = get_account(conn, account_id)?;
    let d = calc::currency_decimals(&account.currency);
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let mut touched = BTreeSet::new();
    let ts = now();
    let mut new_deals = 0;
    for deal in deals {
        if !["buy", "sell"].contains(&deal.side.as_str()) || !["in", "out", "inout", "out_by"].contains(&deal.entry.as_str()) {
            continue;
        }
        if calc::parse_price(&deal.price).is_none() || deal.volume.partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
            continue;
        }
        let n = tx
            .execute(
                "INSERT OR IGNORE INTO executions(id, account_id, ticket, position_id, server_msc, kind, side, symbol, volume, price,
                    commission, swap, fee, profit, sl, tp, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
                params![
                    new_id(), account.id, deal.ticket, deal.position_id, deal.time_msc, deal.entry, deal.side,
                    deal.symbol.to_uppercase(), deal.volume.to_string(), deal.price,
                    to_minor(deal.commission, d), to_minor(deal.swap, d), to_minor(deal.fee, d), to_minor(deal.profit, d),
                    deal.sl, deal.tp, ts
                ],
            )
            .map_err(db_err)?;
        if n > 0 {
            new_deals += 1;
            touched.insert(deal.position_id.clone());
        } else {
            // Stop/target can change on an open position after its deals were stored.
            let changed = tx
                .execute(
                    "UPDATE executions SET sl=?3, tp=?4 WHERE account_id=?1 AND ticket=?2 AND (sl IS NOT ?3 OR tp IS NOT ?4)",
                    params![account.id, deal.ticket, deal.sl, deal.tp],
                )
                .map_err(db_err)?;
            if changed > 0 {
                touched.insert(deal.position_id.clone());
            }
        }
    }
    for pid in &touched {
        rebuild_position(&tx, &account, pid)?;
    }
    tx.execute("UPDATE accounts SET last_sync_at=?2 WHERE id=?1", params![account.id, ts]).map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(SyncResult { new_deals, trades_updated: touched.len(), new_cash: 0 })
}

// ---------- commands ----------

#[tauri::command]
pub async fn journal_mt5_terminals() -> AppResult<Vec<Terminal>> {
    #[derive(Deserialize)]
    struct A {
        terminals: Vec<Terminal>,
    }
    tauri::async_runtime::spawn_blocking(|| run_helper::<A>(&["terminals"]).map(|a| a.terminals))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

#[tauri::command]
pub async fn journal_mt5_account(path: String) -> AppResult<Mt5Account> {
    check_terminal(&path)?;
    tauri::async_runtime::spawn_blocking(move || run_helper::<Mt5Account>(&["account", "--path", &path]))
        .await
        .map_err(|e| AppError::Other(e.to_string()))?
}

/// Reads new deals from the account's MT5 and imports them. Refuses when MT5 is logged in
/// to a different account than this one.
#[tauri::command]
pub async fn journal_mt5_sync(j: State<'_, Journal>, lic: State<'_, crate::license::LicenseManager>, account_id: String) -> AppResult<SyncResult> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    let account = j.with(|c| {
        let a = get_account(c, &account_id)?;
        super::access::check_sync(c, &a.id, &a.kind, unlocked)?;
        Ok(a)
    })?;
    check_terminal(&account.terminal_path)?;
    // Re-read the last two days too, so deals that arrived late are not missed (duplicates skip).
    let from: i64 = j.with(|c| {
        c.query_row("SELECT COALESCE(MAX(server_msc), 0) FROM executions WHERE account_id=?1", [&account.id], |r| r.get::<_, i64>(0))
            .map_err(db_err)
    })?;
    let from_s = (from / 1000 - 2 * 86_400).max(0).to_string();
    let path = account.terminal_path.clone();
    let answer: DealsAnswer = tauri::async_runtime::spawn_blocking(move || run_helper(&["deals", "--path", &path, "--from", &from_s]))
        .await
        .map_err(|e| AppError::Other(e.to_string()))??;
    if !account.login.is_empty() && account.login != answer.login {
        return Err(bad(&format!(
            "MT5 is logged in to account {}, not {}. Switch accounts in MT5, then sync again.",
            answer.login, account.login
        )));
    }
    j.with(|c| {
        if account.login.is_empty() {
            c.execute("UPDATE accounts SET login=?2 WHERE id=?1", params![account.id, answer.login]).map_err(db_err)?;
        }
        if account.server_offset_min.is_none() && answer.server_offset_min.is_some() {
            c.execute("UPDATE accounts SET server_offset_min=?2 WHERE id=?1", params![account.id, answer.server_offset_min]).map_err(db_err)?;
            rebuild_all(c, &account.id)?;
        }
        let mut r = import_deals(c, &account.id, &answer.deals)?;
        let account = get_account(c, &account.id)?;
        r.new_cash = super::cash::import_mt5(c, &account, &answer.cash)?;
        Ok(r)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, list_trades, save_account, AccountInput, TradeFilter};

    fn mt5_account(c: &Connection, offset: Option<i64>) -> Account {
        save_account(
            c,
            &AccountInput {
                name: "Exness".into(),
                kind: "demo".into(),
                platform: "mt5".into(),
                currency: "USD".into(),
                server_offset_min: offset,
                ..Default::default()
            },
        )
        .unwrap()
    }

    fn deal(ticket: &str, pos: &str, msc: i64, side: &str, entry: &str, vol: f64, price: &str, profit: f64) -> Deal {
        Deal {
            ticket: ticket.into(),
            position_id: pos.into(),
            time_msc: msc,
            side: side.into(),
            entry: entry.into(),
            symbol: "XAUUSD".into(),
            volume: vol,
            price: price.into(),
            commission: -3.5,
            swap: 0.0,
            fee: 0.0,
            profit,
            sl: Some("2645.00".into()),
            tp: None,
        }
    }

    // 2025-12-10 12:00:00 in server time; with a UTC+2 broker that is 10:00 UTC.
    const T0: i64 = 1_765_368_000_000;

    #[test]
    fn partial_closes_merge_into_one_trade() {
        let c = db::memory();
        let a = mt5_account(&c, Some(120));
        let deals = vec![
            deal("1", "100", T0, "buy", "in", 1.0, "2650.00", 0.0),
            deal("2", "100", T0 + 3_600_000, "sell", "out", 0.5, "2660.00", 500.0),
            deal("3", "100", T0 + 7_200_000, "sell", "out", 0.5, "2670.00", 1000.0),
        ];
        let r = import_deals(&c, &a.id, &deals).unwrap();
        assert_eq!((r.new_deals, r.trades_updated), (3, 1));
        let t = &list_trades(&c, &TradeFilter::default()).unwrap()[0];
        assert_eq!(t.side, "buy");
        assert_eq!(t.volume, "1");
        assert_eq!(t.entry, "2650.00");
        assert_eq!(t.exit.as_deref(), Some("2665.00"));
        assert_eq!(t.gross_pnl, 150_000);
        assert_eq!(t.commission, 1050);
        assert_eq!(t.net_pnl, 150_000 - 1050);
        assert_eq!(t.open_time, "2025-12-10T10:00:00Z");
        assert_eq!(t.close_time.as_deref(), Some("2025-12-10T12:00:00Z"));
        assert_eq!(t.r_multiple, Some(3.0));
        assert_eq!(t.result, "win");
    }

    #[test]
    fn reimport_skips_duplicates_and_keeps_notes() {
        let c = db::memory();
        let a = mt5_account(&c, Some(0));
        let open = vec![deal("1", "7", T0, "sell", "in", 0.2, "2650.00", 0.0)];
        import_deals(&c, &a.id, &open).unwrap();
        let t = &list_trades(&c, &TradeFilter::default()).unwrap()[0];
        assert!(t.close_time.is_none()); // still open
        c.execute("UPDATE trades SET notes='my note' WHERE id=?1", [&t.id]).unwrap();
        let mut all = open.clone();
        all.push(deal("2", "7", T0 + 60_000, "buy", "out", 0.2, "2655.00", -100.0));
        let r = import_deals(&c, &a.id, &all).unwrap();
        assert_eq!(r.new_deals, 1);
        let trades = list_trades(&c, &TradeFilter::default()).unwrap();
        assert_eq!(trades.len(), 1);
        assert_eq!(trades[0].notes, "my note");
        assert_eq!(trades[0].result, "loss");
        assert!(trades[0].close_time.is_some());
    }

    #[test]
    fn changing_the_offset_moves_imported_times() {
        let c = db::memory();
        let a = mt5_account(&c, Some(0));
        import_deals(&c, &a.id, &[deal("1", "5", T0, "buy", "in", 1.0, "1.10000", 0.0)]).unwrap();
        let mut input = AccountInput {
            id: Some(a.id.clone()),
            name: a.name.clone(),
            kind: a.kind.clone(),
            platform: a.platform.clone(),
            currency: a.currency.clone(),
            server_offset_min: Some(120),
            ..Default::default()
        };
        input.starting_balance = "0".into();
        save_account(&c, &input).unwrap();
        assert_eq!(list_trades(&c, &TradeFilter::default()).unwrap()[0].open_time, "2025-12-10T10:00:00Z");
    }

    #[test]
    fn average_price_keeps_decimals() {
        assert_eq!(avg_price(&[(1.0, "1.10000"), (3.0, "1.10400")]).as_deref(), Some("1.10300"));
        assert_eq!(avg_price(&[]), None);
    }
}
