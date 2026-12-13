//! Trading Journal database: one SQLite file in the journal folder. Schema changes are numbered
//! migrations tracked by `PRAGMA user_version`. Every record has a UUID v7 id, `updated_at`
//! and `deleted_at` (soft delete) so sync can be added later (docs/TRADING_JOURNAL_SPEC.md §1).

use rusqlite::Connection;
use std::path::Path;

const MIGRATIONS: &[&str] = &[
    // 1: accounts, trades, settings (phase 1)
    "CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('live','demo','prop','backtest')),
        broker TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL CHECK (platform IN ('mt5','mt4','csv','manual')),
        login TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL,
        starting_balance INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE TABLE trades (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        symbol TEXT NOT NULL,
        side TEXT NOT NULL CHECK (side IN ('buy','sell')),
        open_time TEXT NOT NULL,
        close_time TEXT,
        entry TEXT NOT NULL,
        exit TEXT,
        volume TEXT NOT NULL,
        stop TEXT,
        target TEXT,
        gross_pnl INTEGER NOT NULL DEFAULT 0,
        commission INTEGER NOT NULL DEFAULT 0,
        swap INTEGER NOT NULL DEFAULT 0,
        fees INTEGER NOT NULL DEFAULT 0,
        net_pnl INTEGER NOT NULL DEFAULT 0,
        result TEXT NOT NULL DEFAULT 'be',
        r_multiple REAL,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX trades_account_time ON trades(account_id, open_time);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    // 2: MT5 link and imported executions (phase 2)
    "ALTER TABLE accounts ADD COLUMN terminal_path TEXT NOT NULL DEFAULT '';
    ALTER TABLE accounts ADD COLUMN server_offset_min INTEGER;
    ALTER TABLE accounts ADD COLUMN last_sync_at TEXT;
    ALTER TABLE trades ADD COLUMN position_id TEXT;
    ALTER TABLE trades ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
    CREATE UNIQUE INDEX trades_position ON trades(account_id, position_id) WHERE position_id IS NOT NULL;
    CREATE TABLE executions (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        ticket TEXT NOT NULL,
        position_id TEXT NOT NULL,
        server_msc INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('in','out','inout','out_by')),
        side TEXT NOT NULL CHECK (side IN ('buy','sell')),
        symbol TEXT NOT NULL,
        volume TEXT NOT NULL,
        price TEXT NOT NULL,
        commission INTEGER NOT NULL DEFAULT 0,
        swap INTEGER NOT NULL DEFAULT 0,
        fee INTEGER NOT NULL DEFAULT 0,
        profit INTEGER NOT NULL DEFAULT 0,
        sl TEXT,
        tp TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(account_id, ticket)
    );
    CREATE INDEX executions_position ON executions(account_id, position_id);",
];

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    migrate(&conn)?;
    Ok(conn)
}

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
pub fn memory() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.pragma_update(None, "foreign_keys", "ON").unwrap();
    migrate(&conn).unwrap();
    conn
}

#[cfg(test)]
mod tests {
    #[test]
    fn migrations_run_once() {
        let conn = super::memory();
        super::migrate(&conn).unwrap(); // second run is a no-op
        let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v as usize, super::MIGRATIONS.len());
    }
}
