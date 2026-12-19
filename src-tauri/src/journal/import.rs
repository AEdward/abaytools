//! File imports (spec F-1.4, F-1.5, F-1.10): the MT4 HTML statement and CSV files from any
//! broker. Both become finished trades with `position_id` = the ticket (or a fingerprint of
//! the trade when the file has no ticket), so importing the same file twice adds nothing.

use super::{bad, calc, db_err, get_account, new_id, now, Account, Journal};
use crate::error::{AppError, AppResult};
use chrono::{NaiveDateTime, TimeZone, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;

const MAX_FILE: u64 = 50 * 1024 * 1024;

/// A finished trade read from a file, before it is stored.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Row {
    pub ticket: Option<String>,
    pub symbol: String,
    pub side: String,
    pub open: NaiveDateTime,
    pub close: Option<NaiveDateTime>,
    pub entry: String,
    pub exit: Option<String>,
    pub volume: String,
    pub stop: Option<String>,
    pub target: Option<String>,
    pub profit: String,
    pub commission: String,
    pub swap: String,
    pub fees: String,
}

// ---------- reading values ----------

/// "1 234,5" / "$1,234.50" / "(12.00)" -> "1234.50"-style plain decimal. None if not a number.
pub fn clean_number(s: &str) -> Option<String> {
    let s = s.trim();
    if s.is_empty() {
        return None;
    }
    let neg = s.starts_with('-') || (s.starts_with('(') && s.ends_with(')'));
    let mut body: String = s.chars().filter(|c| c.is_ascii_digit() || *c == '.' || *c == ',').collect();
    // A comma is the decimal point only when there is no dot and it has 1-2 digits after it
    // in last place ("12,5"); otherwise commas group thousands.
    if !body.contains('.') && body.rfind(',').is_some_and(|i| (1..=2).contains(&(body.len() - i - 1))) {
        let i = body.rfind(',').unwrap();
        body.replace_range(i..=i, ".");
    }
    body.retain(|c| c != ',');
    if body.is_empty() || body == "." || body.matches('.').count() > 1 {
        return None;
    }
    Some(if neg { format!("-{body}") } else { body })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum DateOrder {
    /// Year first, else day first.
    #[default]
    Auto,
    Dmy,
    Mdy,
}

pub fn parse_time(s: &str, order: DateOrder) -> Option<NaiveDateTime> {
    let s = s.trim().trim_end_matches('Z');
    if s.is_empty() {
        return None;
    }
    if s.len() >= 9 && s.bytes().all(|b| b.is_ascii_digit()) {
        let n: i64 = s.parse().ok()?;
        let secs = if n > 100_000_000_000 { n / 1000 } else { n };
        return chrono::DateTime::from_timestamp(secs, 0).map(|d| d.naive_utc());
    }
    let ymd = ["%Y.%m.%d %H:%M:%S", "%Y.%m.%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y/%m/%d %H:%M:%S", "%Y/%m/%d %H:%M"];
    let dmy = ["%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d.%m.%Y %H:%M:%S", "%d.%m.%Y %H:%M", "%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M"];
    let mdy = ["%m/%d/%Y %H:%M:%S", "%m/%d/%Y %H:%M", "%m/%d/%Y %I:%M:%S %p", "%m/%d/%Y %I:%M %p", "%m-%d-%Y %H:%M:%S"];
    // Fractions of a second are dropped.
    let s = match s.split_once('.') {
        Some((a, b)) if b.len() <= 6 && b.bytes().all(|c| c.is_ascii_digit()) && a.contains(':') => a,
        _ => s,
    };
    let try_all = |fmts: &[&str]| fmts.iter().find_map(|f| NaiveDateTime::parse_from_str(s, f).ok());
    match order {
        DateOrder::Auto => try_all(&ymd).or_else(|| try_all(&dmy)).or_else(|| try_all(&mdy)),
        DateOrder::Dmy => try_all(&ymd).or_else(|| try_all(&dmy)),
        DateOrder::Mdy => try_all(&ymd).or_else(|| try_all(&mdy)),
    }
}

/// "Buy", "LONG", "b", "buy limit" -> "buy". Balance rows and the like -> None.
pub fn parse_side(s: &str) -> Option<&'static str> {
    let s = s.trim().to_ascii_lowercase();
    if s.starts_with("buy") || s.starts_with("long") || s == "b" {
        Some("buy")
    } else if s.starts_with("sell") || s.starts_with("short") || s == "s" {
        Some("sell")
    } else {
        None
    }
}

// ---------- MT4 HTML statement ----------

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").trim().to_string()
}

/// Every table row as its cells' text.
fn html_rows(html: &str) -> Vec<Vec<String>> {
    let lower = html.to_ascii_lowercase();
    let mut rows = Vec::new();
    let mut pos = 0;
    while let Some(start) = lower[pos..].find("<tr").map(|i| i + pos) {
        let end = lower[start + 3..].find("<tr").map_or(lower.len(), |i| i + start + 3);
        let row = &html[start..end];
        let row_lower = &lower[start..end];
        let mut cells = Vec::new();
        let mut p = 0;
        while let Some(td) = row_lower[p..].find("<td").map(|i| i + p) {
            let Some(open_end) = row_lower[td..].find('>').map(|i| i + td + 1) else { break };
            let close = row_lower[open_end..].find("</td").map_or(row.len(), |i| i + open_end);
            // colspan cells count as several columns so positions stay aligned.
            let span = row_lower[td..open_end].split("colspan=").nth(1).and_then(|v| v.trim_matches(|c: char| c == '"' || c == '\'').split(|c: char| !c.is_ascii_digit()).next().and_then(|n| n.parse::<usize>().ok())).unwrap_or(1);
            cells.push(strip_tags(&row[open_end..close]));
            for _ in 1..span.min(20) {
                cells.push(String::new());
            }
            p = close.max(open_end);
        }
        if !cells.is_empty() {
            rows.push(cells);
        }
        pos = end;
    }
    rows
}

pub fn looks_like_mt4(text: &str) -> bool {
    let l = text.to_ascii_lowercase();
    l.contains("<html") && l.contains("closed transactions")
}

/// Closed trades from an MT4 "Statement" / "Detailed Statement" report. Columns:
/// Ticket, Open Time, Type, Size, Item, Price, S/L, T/P, Close Time, Price, Commission, Taxes, Swap, Profit.
/// Only the "Closed Transactions" section is read (open trades and pending orders follow it).
pub fn parse_mt4(html: &str) -> Vec<Row> {
    let mut out = Vec::new();
    let mut in_closed = false;
    for cells in html_rows(html) {
        let first = cells.first().map(|c| c.to_ascii_lowercase()).unwrap_or_default();
        if first.contains("closed transactions") {
            in_closed = true;
            continue;
        }
        if first.contains("open trades") || first.contains("working orders") || first.contains("summary") {
            in_closed = false;
        }
        if !in_closed || cells.len() < 14 {
            continue;
        }
        let Some(side) = parse_side(&cells[2]) else { continue };
        if cells[2].to_ascii_lowercase().contains("limit") || cells[2].to_ascii_lowercase().contains("stop") {
            continue; // cancelled pending orders
        }
        let (Some(open), Some(close)) = (parse_time(&cells[1], DateOrder::Auto), parse_time(&cells[8], DateOrder::Auto)) else { continue };
        let num = |i: usize| clean_number(&cells[i]);
        let nonzero = |i: usize| num(i).filter(|v| v.parse::<f64>().is_ok_and(|f| f != 0.0));
        let (Some(volume), Some(entry), Some(exit)) = (num(3), num(5), num(9)) else { continue };
        out.push(Row {
            ticket: Some(cells[0].trim().to_string()).filter(|t| !t.is_empty()),
            symbol: cells[4].trim().to_uppercase(),
            side: side.into(),
            open,
            close: Some(close),
            entry,
            exit: Some(exit),
            volume,
            stop: nonzero(6),
            target: nonzero(7),
            commission: num(10).unwrap_or_default(),
            fees: num(11).unwrap_or_default(),
            swap: num(12).unwrap_or_default(),
            profit: num(13).unwrap_or_default(),
        });
    }
    out
}

// ---------- CSV ----------

/// Which CSV column (by index) holds each field. Saved per header layout.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CsvMapping {
    pub ticket: Option<usize>,
    pub symbol: Option<usize>,
    pub side: Option<usize>,
    pub open_time: Option<usize>,
    pub close_time: Option<usize>,
    pub entry: Option<usize>,
    pub exit: Option<usize>,
    pub volume: Option<usize>,
    pub stop: Option<usize>,
    pub target: Option<usize>,
    pub profit: Option<usize>,
    pub commission: Option<usize>,
    pub swap: Option<usize>,
    pub fees: Option<usize>,
    pub date_order: DateOrder,
}

fn sniff_delimiter(text: &str) -> u8 {
    let line = text.lines().next().unwrap_or("");
    b",;\t|".iter().copied().max_by_key(|d| line.bytes().filter(|b| b == d).count()).unwrap_or(b',')
}

fn read_csv(text: &str) -> AppResult<(Vec<String>, Vec<Vec<String>>)> {
    let text = text.trim_start_matches('\u{feff}');
    let mut r = csv::ReaderBuilder::new().delimiter(sniff_delimiter(text)).flexible(true).from_reader(text.as_bytes());
    let headers = r.headers().map_err(|e| bad(&format!("Couldn't read the CSV header: {e}")))?.iter().map(|h| h.trim().to_string()).collect();
    let mut rows = Vec::new();
    for rec in r.records() {
        let rec = rec.map_err(|e| bad(&format!("Couldn't read the CSV: {e}")))?;
        rows.push(rec.iter().map(str::to_string).collect());
    }
    Ok((headers, rows))
}

/// Guesses the mapping from header names, e.g. "Open Time" -> open_time.
pub fn guess_mapping(headers: &[String]) -> CsvMapping {
    let norm: Vec<String> = headers.iter().map(|h| h.to_ascii_lowercase().replace(['_', '-', '/', '.'], " ")).collect();
    let find = |words: &[&str], not: &[&str]| norm.iter().position(|h| words.iter().any(|w| h.contains(w)) && !not.iter().any(|n| h.contains(n)));
    let mut m = CsvMapping {
        ticket: find(&["ticket", "position", "order id", "trade id", "deal"], &[]),
        symbol: find(&["symbol", "instrument", "item", "market", "pair", "asset"], &[]),
        side: find(&["type", "side", "direction", "action"], &["order type"]).or_else(|| find(&["type"], &[])),
        open_time: find(&["open time", "opened", "entry time", "open date", "time open", "entry date"], &[]),
        close_time: find(&["close time", "closed", "exit time", "close date", "time close", "exit date"], &[]),
        entry: find(&["open price", "entry price", "price open", "entry"], &["time", "date"]),
        exit: find(&["close price", "exit price", "price close", "exit"], &["time", "date"]),
        volume: find(&["volume", "size", "lots", "quantity", "qty", "units"], &[]),
        stop: find(&["s / l", "s/l", "sl", "stop"], &[]),
        target: find(&["t / p", "t/p", "tp", "take profit", "target"], &[]),
        profit: find(&["profit", "p&l", "pnl", "p l", "gain"], &["net"]).or_else(|| find(&["profit", "pnl"], &[])),
        commission: find(&["commission", "comm"], &[]),
        swap: find(&["swap", "rollover", "overnight"], &[]),
        fees: find(&["fee", "tax"], &[]),
        date_order: DateOrder::Auto,
    };
    // A file with two "Price" columns (open, then close).
    let prices: Vec<usize> = norm.iter().enumerate().filter(|(_, h)| h.trim() == "price").map(|(i, _)| i).collect();
    if m.entry.is_none() && !prices.is_empty() {
        m.entry = Some(prices[0]);
    }
    if m.exit.is_none() && prices.len() > 1 {
        m.exit = Some(prices[1]);
    }
    if m.side == m.symbol {
        m.side = None;
    }
    m
}

/// Rows from CSV records. Records that are not trades (no side, bad date) are skipped; the
/// count of skipped rows is returned with the first reasons.
pub fn parse_csv(rows: &[Vec<String>], m: &CsvMapping) -> AppResult<(Vec<Row>, Vec<String>)> {
    let (Some(sym), Some(side), Some(open), Some(entry), Some(volume), Some(profit)) = (m.symbol, m.side, m.open_time, m.entry, m.volume, m.profit) else {
        return Err(bad("Match at least: symbol, buy/sell, open time, entry price, size and profit."));
    };
    let mut out = Vec::new();
    let mut problems = Vec::new();
    for (n, r) in rows.iter().enumerate() {
        let cell = |i: Option<usize>| i.and_then(|i| r.get(i)).map(|s| s.trim()).unwrap_or("");
        let line = n + 2;
        let Some(s) = parse_side(cell(Some(side))) else {
            problems.push(format!("Row {line}: not a buy or sell, skipped."));
            continue;
        };
        let Some(open_t) = parse_time(cell(Some(open)), m.date_order) else {
            problems.push(format!("Row {line}: open time \"{}\" not understood.", cell(Some(open))));
            continue;
        };
        let (Some(e), Some(v)) = (clean_number(cell(Some(entry))), clean_number(cell(Some(volume)))) else {
            problems.push(format!("Row {line}: entry price or size missing."));
            continue;
        };
        let symbol = cell(Some(sym)).to_uppercase();
        if symbol.is_empty() {
            problems.push(format!("Row {line}: no symbol."));
            continue;
        }
        let num = |i: Option<usize>| clean_number(cell(i));
        let nonzero = |i: Option<usize>| num(i).filter(|v| v.parse::<f64>().is_ok_and(|f| f != 0.0));
        out.push(Row {
            ticket: Some(cell(m.ticket).to_string()).filter(|t| !t.is_empty()),
            symbol,
            side: s.into(),
            open: open_t,
            close: parse_time(cell(m.close_time), m.date_order),
            entry: e,
            exit: num(m.exit),
            volume: v.trim_start_matches('-').to_string(),
            stop: nonzero(m.stop),
            target: nonzero(m.target),
            profit: num(Some(profit)).unwrap_or_default(),
            commission: num(m.commission).unwrap_or_default(),
            swap: num(m.swap).unwrap_or_default(),
            fees: num(m.fees).unwrap_or_default(),
        });
    }
    Ok((out, problems))
}

// ---------- storing ----------

fn fingerprint(r: &Row) -> String {
    let mut h = Sha256::new();
    h.update(format!("{}|{}|{}|{}|{}|{}", r.symbol, r.side, r.open, r.entry, r.volume, r.profit));
    let hex: String = h.finalize().iter().take(8).map(|b| format!("{b:02x}")).collect();
    format!("fp-{hex}")
}

fn to_utc(t: NaiveDateTime, offset_min: i64) -> String {
    Utc.from_utc_datetime(&(t - chrono::Duration::minutes(offset_min))).to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub added: usize,
    pub skipped_duplicates: usize,
    pub problems: Vec<String>,
}

/// Stores rows as trades on the account. `offset_min`: the file's times minus UTC.
pub fn store_rows(conn: &Connection, account: &Account, rows: &[Row], offset_min: i64, source: &str) -> AppResult<ImportResult> {
    let d = calc::currency_decimals(&account.currency);
    let be = super::breakeven_minor(conn, &account.currency)?;
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let mut res = ImportResult::default();
    let ts = now();
    for (i, r) in rows.iter().enumerate() {
        let money = |s: &str| calc::parse_money(&round_to(s, d), d);
        let (Some(gross), Some(commission), Some(swap), Some(fees)) = (money(&r.profit), money(&r.commission), money(&r.swap), money(&r.fees)) else {
            res.problems.push(format!("Trade {} ({}): money values not understood.", i + 1, r.symbol));
            continue;
        };
        if calc::parse_price(&r.entry).is_none() || calc::parse_price(&r.volume).is_none() || r.symbol.len() > 32 {
            res.problems.push(format!("Trade {} ({}): price or size not valid.", i + 1, r.symbol));
            continue;
        }
        let (commission, fees) = (commission.abs(), fees.abs());
        let net = calc::net_pnl(gross, commission, swap, fees);
        let exit = r.exit.clone().filter(|x| calc::parse_price(x).is_some());
        let stop = r.stop.clone().filter(|x| calc::parse_price(x).is_some());
        let target = r.target.clone().filter(|x| calc::parse_price(x).is_some());
        let rm = match (calc::parse_price(&r.entry), exit.as_deref().and_then(calc::parse_price), stop.as_deref().and_then(calc::parse_price)) {
            (Some(e), Some(x), Some(s)) => calc::r_multiple(&r.side, e, x, s),
            _ => None,
        };
        let pid = r.ticket.clone().map(|t| format!("{source}-{t}")).unwrap_or_else(|| fingerprint(r));
        let n = tx
            .execute(
                "INSERT OR IGNORE INTO trades(id, account_id, symbol, side, open_time, close_time, entry, exit, volume, stop, target,
                    gross_pnl, commission, swap, fees, net_pnl, result, r_multiple, notes, created_at, updated_at, position_id, source)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,'',?19,?19,?20,?21)",
                params![
                    new_id(), account.id, r.symbol, r.side, to_utc(r.open, offset_min), r.close.map(|c| to_utc(c, offset_min)),
                    r.entry, exit, r.volume, stop, target, gross, commission, swap, fees, net, calc::result(net, be), rm, ts, pid, source
                ],
            )
            .map_err(db_err)?;
        if n > 0 {
            res.added += 1;
        } else {
            res.skipped_duplicates += 1;
        }
    }
    tx.commit().map_err(db_err)?;
    Ok(res)
}

/// Money from files can carry more decimals than the currency ("12.345"): round half away from zero.
fn round_to(s: &str, decimals: u32) -> String {
    match s.parse::<f64>() {
        Ok(v) => format!("{:.*}", decimals as usize, v),
        Err(_) => s.to_string(),
    }
}

// ---------- commands ----------

fn read_text(path: &str) -> AppResult<String> {
    let p = Path::new(path);
    let meta = std::fs::metadata(p).map_err(|_| AppError::NotFound(p.to_path_buf()))?;
    if !meta.is_file() {
        return Err(AppError::NotAFile(p.to_path_buf()));
    }
    if meta.len() > MAX_FILE {
        return Err(bad("The file is too big (over 50 MB)."));
    }
    let bytes = std::fs::read(p)?;
    // MT4 saves reports as UTF-8 or Windows-1252; UTF-16 files start with a BOM.
    if bytes.starts_with(&[0xff, 0xfe]) {
        let u: Vec<u16> = bytes[2..].as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect();
        return Ok(String::from_utf16_lossy(&u));
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Key for a saved mapping: the header names.
fn layout_key(headers: &[String]) -> String {
    format!("csv-map:{}", headers.join("|").to_ascii_lowercase())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
#[allow(clippy::large_enum_variant)] // one value per file preview; boxing would only add noise
pub enum Preview {
    #[serde(rename_all = "camelCase")]
    Mt4 { trades: usize, first: Option<String>, last: Option<String> },
    #[serde(rename_all = "camelCase")]
    Csv { headers: Vec<String>, sample: Vec<Vec<String>>, rows: usize, mapping: CsvMapping, saved: bool },
}

pub fn preview(conn: &Connection, path: &str) -> AppResult<Preview> {
    let text = read_text(path)?;
    if looks_like_mt4(&text) {
        let rows = parse_mt4(&text);
        if rows.is_empty() {
            return Err(bad("No closed trades found in this MT4 report."));
        }
        return Ok(Preview::Mt4 {
            trades: rows.len(),
            first: rows.iter().map(|r| r.open).min().map(|t| t.to_string()),
            last: rows.iter().map(|r| r.open).max().map(|t| t.to_string()),
        });
    }
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".htm") || lower.ends_with(".html") {
        return Err(bad("This report isn't an MT4 statement. For MT5, link the account to MT5 instead."));
    }
    let (headers, rows) = read_csv(&text)?;
    if headers.len() < 4 {
        return Err(bad("This doesn't look like a trade history CSV."));
    }
    let saved: Option<CsvMapping> = conn
        .query_row("SELECT value FROM settings WHERE key=?1", [layout_key(&headers)], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|j| serde_json::from_str(&j).ok());
    Ok(Preview::Csv {
        mapping: saved.clone().unwrap_or_else(|| guess_mapping(&headers)),
        saved: saved.is_some(),
        sample: rows.iter().take(5).cloned().collect(),
        rows: rows.len(),
        headers,
    })
}

pub fn import(conn: &Connection, account_id: &str, path: &str, mapping: Option<CsvMapping>, offset_min: Option<i64>) -> AppResult<ImportResult> {
    let account = get_account(conn, account_id)?;
    let text = read_text(path)?;
    if let Some(o) = offset_min && !(-720..=840).contains(&o) {
        return Err(bad("Time offset must be between UTC-12 and UTC+14."));
    }
    if looks_like_mt4(&text) {
        // MT4 times are broker server time.
        let offset = offset_min.or(account.server_offset_min).unwrap_or(0);
        return store_rows(conn, &account, &parse_mt4(&text), offset, "mt4");
    }
    let mapping = mapping.ok_or_else(|| bad("Match the columns first."))?;
    let (headers, rows) = read_csv(&text)?;
    if [mapping.symbol, mapping.side, mapping.open_time, mapping.entry, mapping.volume, mapping.profit, mapping.close_time, mapping.exit, mapping.ticket, mapping.stop, mapping.target, mapping.commission, mapping.swap, mapping.fees]
        .iter()
        .flatten()
        .any(|&i| i >= headers.len())
    {
        return Err(bad("The column matching doesn't fit this file."));
    }
    let (parsed, problems) = parse_csv(&rows, &mapping)?;
    // CSV times use the offset the user picked (the app sends the journal zone's offset by default).
    let mut res = store_rows(conn, &account, &parsed, offset_min.unwrap_or(0), "csv")?;
    res.problems.splice(0..0, problems);
    res.problems.truncate(20);
    conn.execute(
        "INSERT INTO settings(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![layout_key(&headers), serde_json::to_string(&mapping).unwrap()],
    )
    .map_err(db_err)?;
    Ok(res)
}

#[tauri::command]
pub fn journal_import_preview(j: tauri::State<'_, Journal>, path: String) -> AppResult<Preview> {
    j.with(|c| preview(c, &path))
}

/// `offset_min`: the file's times minus UTC (MT4: broker server time; CSV: the zone the file uses).
#[tauri::command]
pub fn journal_import(j: tauri::State<'_, Journal>, lic: tauri::State<'_, crate::license::LicenseManager>, account_id: String, path: String, mapping: Option<CsvMapping>, offset_min: Option<i64>) -> AppResult<ImportResult> {
    let unlocked = lic.journal_unlocked(chrono::Utc::now());
    j.with(|c| {
        super::access::check_writable(c, &account_id, unlocked)?;
        import(c, &account_id, &path, mapping, offset_min)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::{db, list_trades, save_account, AccountInput, TradeFilter};

    #[test]
    fn numbers() {
        assert_eq!(clean_number("1,234.50").as_deref(), Some("1234.50"));
        assert_eq!(clean_number("12,5").as_deref(), Some("12.5"));
        assert_eq!(clean_number("-7.00").as_deref(), Some("-7.00"));
        assert_eq!(clean_number("$ 1 234.5").as_deref(), Some("1234.5"));
        assert_eq!(clean_number("(12.00)").as_deref(), Some("-12.00"));
        assert_eq!(clean_number("1,000").as_deref(), Some("1000"));
        assert_eq!(clean_number("abc"), None);
    }

    #[test]
    fn times() {
        let t = |s: &str, o| parse_time(s, o).map(|d| d.to_string());
        assert_eq!(t("2024.01.15 10:30:00", DateOrder::Auto).as_deref(), Some("2024-01-15 10:30:00"));
        assert_eq!(t("2024-01-15T10:30:00.123Z", DateOrder::Auto).as_deref(), Some("2024-01-15 10:30:00"));
        assert_eq!(t("03/04/2024 10:30", DateOrder::Dmy).as_deref(), Some("2024-04-03 10:30:00"));
        assert_eq!(t("03/04/2024 10:30", DateOrder::Mdy).as_deref(), Some("2024-03-04 10:30:00"));
        assert_eq!(t("1705314600", DateOrder::Auto).as_deref(), Some("2024-01-15 10:30:00"));
        assert_eq!(t("soon", DateOrder::Auto), None);
    }

    const MT4: &str = r#"<html><body><table>
<tr><td colspan=14><b>Closed Transactions:</b></td></tr>
<tr><td>Ticket</td><td>Open Time</td><td>Type</td><td>Size</td><td>Item</td><td>Price</td><td>S / L</td><td>T / P</td><td>Close Time</td><td>Price</td><td>Commission</td><td>Taxes</td><td>Swap</td><td>Profit</td></tr>
<tr><td>1001</td><td>2024.01.15 10:30:00</td><td>buy</td><td>0.50</td><td>xauusd</td><td>2050.10</td><td>2045.10</td><td>0.00</td><td>2024.01.15 12:00:00</td><td>2060.10</td><td>-3.50</td><td>0.00</td><td>-1.20</td><td>500.00</td></tr>
<tr><td>1002</td><td>2024.01.16 09:00:00</td><td>sell</td><td>1.00</td><td>eurusd</td><td>1.09500</td><td>0.00000</td><td>0.00000</td><td>2024.01.16 10:00:00</td><td>1.09600</td><td>-7.00</td><td>0.00</td><td>0.00</td><td>-100.00</td></tr>
<tr><td>1003</td><td>2024.01.16 09:00:00</td><td>balance</td><td colspan=10>Deposit</td><td>1000.00</td></tr>
<tr><td colspan=14><b>Open Trades:</b></td></tr>
<tr><td>1004</td><td>2024.01.17 09:00:00</td><td>buy</td><td>1.00</td><td>gbpusd</td><td>1.27</td><td>0</td><td>0</td><td></td><td>1.28</td><td>0</td><td>0</td><td>0</td><td>10</td></tr>
</table></body></html>"#;

    fn account(c: &Connection, offset: Option<i64>) -> Account {
        save_account(c, &AccountInput { name: "MT4".into(), kind: "live".into(), platform: "mt4".into(), currency: "USD".into(), server_offset_min: offset, ..Default::default() }).unwrap()
    }

    #[test]
    fn mt4_statement_imports_closed_trades_once() {
        let rows = parse_mt4(MT4);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].symbol, "XAUUSD");
        assert_eq!(rows[0].stop.as_deref(), Some("2045.10"));
        assert_eq!(rows[1].stop, None);
        let c = db::memory();
        let a = account(&c, Some(120));
        let r = store_rows(&c, &a, &rows, 120, "mt4").unwrap();
        assert_eq!((r.added, r.skipped_duplicates), (2, 0));
        let r = store_rows(&c, &a, &rows, 120, "mt4").unwrap();
        assert_eq!((r.added, r.skipped_duplicates), (0, 2));
        let trades = list_trades(&c, &TradeFilter::default()).unwrap();
        let gold = trades.iter().find(|t| t.symbol == "XAUUSD").unwrap();
        assert_eq!(gold.open_time, "2024-01-15T08:30:00Z");
        assert_eq!(gold.net_pnl, 50000 - 350 - 120);
        assert_eq!(gold.r_multiple, Some(2.0));
        assert_eq!(gold.source, "mt4");
    }

    #[test]
    fn csv_guess_and_import() {
        let text = "Ticket;Symbol;Type;Open Time;Open Price;Close Time;Close Price;Lots;Commission;Swap;Profit\n\
                    7;EURUSD;Buy;2024-02-01 10:00:00;1.08000;2024-02-01 11:00:00;1.08100;1;-7;0;100\n\
                    8;EURUSD;Deposit;2024-02-01 10:00:00;;;;;;;500\n";
        let (headers, rows) = read_csv(text).unwrap();
        let m = guess_mapping(&headers);
        assert_eq!((m.ticket, m.symbol, m.side, m.open_time, m.entry, m.close_time, m.exit, m.volume, m.profit), (Some(0), Some(1), Some(2), Some(3), Some(4), Some(5), Some(6), Some(7), Some(10)));
        let (parsed, problems) = parse_csv(&rows, &m).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(problems.len(), 1);
        let c = db::memory();
        let a = account(&c, None);
        let r = store_rows(&c, &a, &parsed, 0, "csv").unwrap();
        assert_eq!(r.added, 1);
        let t = &list_trades(&c, &TradeFilter::default()).unwrap()[0];
        assert_eq!(t.net_pnl, 10000 - 700);
        assert_eq!(t.open_time, "2024-02-01T10:00:00Z");
    }

    #[test]
    fn csv_without_ticket_dedupes_by_fingerprint() {
        let text = "Symbol,Side,Opened,Entry,Size,PnL\nNAS100,long,01/02/2024 14:30,17500.5,2,350.25\n";
        let (headers, rows) = read_csv(text).unwrap();
        let mut m = guess_mapping(&headers);
        m.date_order = DateOrder::Dmy;
        let (parsed, _) = parse_csv(&rows, &m).unwrap();
        assert_eq!(parsed[0].open.to_string(), "2024-02-01 14:30:00");
        let c = db::memory();
        let a = account(&c, None);
        assert_eq!(store_rows(&c, &a, &parsed, 0, "csv").unwrap().added, 1);
        assert_eq!(store_rows(&c, &a, &parsed, 0, "csv").unwrap().skipped_duplicates, 1);
    }

    #[test]
    fn missing_required_columns_is_an_error() {
        let m = CsvMapping::default();
        assert!(parse_csv(&[], &m).is_err());
    }
}
