//! Economic calendar for news markers (spec F-2.5). A free public weekly feed (this week's
//! events, no key) is read at most every 6 hours; events are kept, so history builds up locally
//! while the app is used. Only GET requests, no user data is sent.

use super::{bad, db_err, Journal};
use crate::error::{AppError, AppResult};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

const FEED: &str = "https://nfs.faireconomy.media/ff_calendar_thisweek.json";
const REFRESH_S: i64 = 6 * 3600;

#[derive(Debug, Deserialize)]
struct FeedItem {
    title: String,
    country: String,
    date: String,
    impact: String,
    #[serde(default)]
    forecast: String,
    #[serde(default)]
    previous: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewsEvent {
    /// UTC seconds.
    pub time: i64,
    pub currency: String,
    /// "High" | "Medium" | "Low" | "Holiday".
    pub impact: String,
    pub title: String,
    pub forecast: String,
    pub previous: String,
}

/// Parses the feed and stores new events; returns how many were added.
pub fn store_feed(conn: &Connection, json: &str) -> AppResult<usize> {
    let items: Vec<FeedItem> = serde_json::from_str(json).map_err(|_| bad("The news feed answered in an unexpected format."))?;
    let tx = conn.unchecked_transaction().map_err(db_err)?;
    let mut n = 0;
    for it in items {
        let Ok(when) = chrono::DateTime::parse_from_rfc3339(&it.date) else { continue };
        let cur = it.country.trim().to_uppercase();
        if cur.len() != 3 || it.title.trim().is_empty() {
            continue;
        }
        n += tx
            .execute(
                "INSERT INTO news(time, currency, impact, title, forecast, previous) VALUES (?1,?2,?3,?4,?5,?6)
                 ON CONFLICT(time, currency, title) DO UPDATE SET impact=excluded.impact, forecast=excluded.forecast, previous=excluded.previous",
                params![when.timestamp(), cur, it.impact.trim(), it.title.trim(), it.forecast.trim(), it.previous.trim()],
            )
            .map_err(db_err)?;
    }
    tx.execute("INSERT INTO settings(key, value) VALUES ('news_fetched', ?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [chrono::Utc::now().timestamp().to_string()])
        .map_err(db_err)?;
    tx.commit().map_err(db_err)?;
    Ok(n)
}

fn due(conn: &Connection, now: i64) -> bool {
    let last: Option<String> = conn.query_row("SELECT value FROM settings WHERE key='news_fetched'", [], |r| r.get(0)).ok();
    last.and_then(|v| v.parse::<i64>().ok()).is_none_or(|t| now - t >= REFRESH_S)
}

/// Events for these currencies (e.g. ["XAU","USD"]) between two UTC seconds; Medium and High only.
pub fn list(conn: &Connection, currencies: &[String], from: i64, to: i64) -> AppResult<Vec<NewsEvent>> {
    let mut st = conn
        .prepare("SELECT time, currency, impact, title, forecast, previous FROM news WHERE time BETWEEN ?1 AND ?2 AND impact IN ('High','Medium') ORDER BY time")
        .map_err(db_err)?;
    let rows = st
        .query_map(params![from, to], |r| {
            Ok(NewsEvent { time: r.get(0)?, currency: r.get(1)?, impact: r.get(2)?, title: r.get(3)?, forecast: r.get(4)?, previous: r.get(5)? })
        })
        .map_err(db_err)?;
    let all: Vec<NewsEvent> = rows.collect::<Result<_, _>>().map_err(db_err)?;
    Ok(all.into_iter().filter(|e| currencies.is_empty() || currencies.iter().any(|c| c.eq_ignore_ascii_case(&e.currency))).collect())
}

/// Currencies that move a symbol: "EURUSDz" -> EUR, USD; gold and silver count as USD news too.
pub fn currencies_of(symbol: &str) -> Vec<String> {
    let s: String = symbol.chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>().to_uppercase();
    let mut out = Vec::new();
    if s.len() >= 6 {
        out.push(s[0..3].to_string());
        out.push(s[3..6].to_string());
    }
    if s.starts_with("XAU") || s.starts_with("XAG") || s.starts_with("US") || s.starts_with("NAS") || s.contains("SPX") {
        out.push("USD".into());
    }
    out.retain(|c| ["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "CNY"].contains(&c.as_str()));
    out.dedup();
    out
}

/// Reads the feed when due. Best effort: offline or a feed problem just means no new events.
async fn refresh(j: &Journal) {
    let now = chrono::Utc::now().timestamp();
    if !j.with(|c| Ok(due(c, now))).unwrap_or(false) {
        return;
    }
    let fetched = async {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).build().map_err(|e| AppError::Other(e.to_string()))?;
        let res = client.get(FEED).send().await.map_err(|e| AppError::Other(e.to_string()))?;
        if !res.status().is_success() {
            return Err(AppError::Other(format!("news feed: HTTP {}", res.status())));
        }
        res.text().await.map_err(|e| AppError::Other(e.to_string()))
    }
    .await;
    if let Ok(body) = fetched {
        let _ = j.with(|c| store_feed(c, &body));
    }
}

/// Every event (all impacts) between two UTC seconds, for the economic calendar page.
pub fn list_all(conn: &Connection, from: i64, to: i64) -> AppResult<Vec<NewsEvent>> {
    let mut st = conn.prepare("SELECT time, currency, impact, title, forecast, previous FROM news WHERE time BETWEEN ?1 AND ?2 ORDER BY time, currency").map_err(db_err)?;
    let rows = st
        .query_map(params![from, to], |r| {
            Ok(NewsEvent { time: r.get(0)?, currency: r.get(1)?, impact: r.get(2)?, title: r.get(3)?, forecast: r.get(4)?, previous: r.get(5)? })
        })
        .map_err(db_err)?;
    rows.collect::<Result<_, _>>().map_err(db_err)
}

#[tauri::command]
pub async fn journal_news(app: tauri::AppHandle, symbol: String, from: i64, to: i64) -> AppResult<Vec<NewsEvent>> {
    use tauri::Manager;
    let j = app.state::<Journal>();
    refresh(&j).await;
    let cur = currencies_of(&symbol);
    j.with(|c| list(c, &cur, from, to))
}

#[tauri::command]
pub async fn journal_economic_calendar(app: tauri::AppHandle, from: i64, to: i64) -> AppResult<Vec<NewsEvent>> {
    use tauri::Manager;
    let j = app.state::<Journal>();
    refresh(&j).await;
    j.with(|c| list_all(c, from, to))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::journal::db;

    #[test]
    fn stores_feed_and_filters_by_symbol() {
        let c = db::memory();
        let feed = r#"[
          {"title":"Non-Farm Employment Change","country":"USD","date":"2026-12-04T08:30:00-05:00","impact":"High","forecast":"150K","previous":"120K"},
          {"title":"German ZEW","country":"EUR","date":"2026-12-02T05:00:00-05:00","impact":"Medium","forecast":"","previous":""},
          {"title":"Bank Holiday","country":"JPY","date":"2026-12-02T00:00:00-05:00","impact":"Holiday"},
          {"title":"bad date","country":"USD","date":"soon","impact":"High"}
        ]"#;
        assert_eq!(store_feed(&c, feed).unwrap(), 3);
        assert_eq!(store_feed(&c, feed).unwrap(), 3); // updates, no duplicates
        let gold = list(&c, &currencies_of("XAUUSDz"), 0, i64::MAX).unwrap();
        assert_eq!(gold.len(), 1);
        assert_eq!((gold[0].time, gold[0].forecast.as_str()), (1_796_391_000, "150K"));
        assert_eq!(list(&c, &currencies_of("EURUSD"), 0, i64::MAX).unwrap().len(), 2);
        assert_eq!(list_all(&c, 0, i64::MAX).unwrap().len(), 3); // the holiday too
        assert!(store_feed(&c, "{}").is_err());
    }

    #[test]
    fn symbol_currencies() {
        assert_eq!(currencies_of("EURUSDz"), vec!["EUR", "USD"]);
        assert_eq!(currencies_of("XAUUSD"), vec!["USD"]);
        assert_eq!(currencies_of("GBPJPY.r"), vec!["GBP", "JPY"]);
    }
}
