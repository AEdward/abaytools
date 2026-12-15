//! Trading Journal database: one SQLite file in the journal folder. Schema changes are numbered
//! migrations tracked by `PRAGMA user_version`. Every record has a UUID v7 id, `updated_at`
//! and `deleted_at` (soft delete) so sync can be added later (docs/TRADING_JOURNAL_SPEC.md §1).

use rusqlite::Connection;
use std::path::Path;

pub(crate) const MIGRATIONS: &[&str] = &[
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
    // 3: trade journal, daily journal, templates, media (phase 3)
    "ALTER TABLE trades ADD COLUMN rating INTEGER;
    ALTER TABLE trades ADD COLUMN setup TEXT NOT NULL DEFAULT '';
    ALTER TABLE trades ADD COLUMN grade TEXT NOT NULL DEFAULT '';
    CREATE TABLE days (
        date TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT '',
        review TEXT NOT NULL DEFAULT '',
        mood INTEGER,
        notes TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE TABLE templates (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('trade','day')),
        name TEXT NOT NULL,
        body TEXT NOT NULL,
        builtin INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    INSERT INTO templates (id, kind, name, body, builtin, updated_at) VALUES
      ('builtin-trade-review','trade','Trade review','Why I took it:\n\nWhat went well:\n\nWhat to improve:\n',1,'2026-12-14T00:00:00Z'),
      ('builtin-trade-quick','trade','Quick note','Setup:\nEmotion:\nLesson:\n',1,'2026-12-14T00:00:00Z'),
      ('builtin-day-plan','day','Pre-session plan','Market bias:\n\nKey levels:\n\nNews today:\n\nMax trades / max loss:\n',1,'2026-12-14T00:00:00Z'),
      ('builtin-day-review','day','Post-session review','Did I follow my plan?\n\nBest trade:\n\nWorst trade:\n\nLesson for tomorrow:\n',1,'2026-12-14T00:00:00Z');
    CREATE TABLE media (
        id TEXT PRIMARY KEY,
        owner_kind TEXT NOT NULL CHECK (owner_kind IN ('trade','day')),
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('screenshot','voice')),
        file TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE INDEX media_owner ON media(owner_kind, owner_id);",
    // 4: playbooks, tags, saved filters (phase 5). Media is rebuilt so playbooks can own pictures.
    "CREATE TABLE playbooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        rules TEXT NOT NULL DEFAULT '[]',
        grades TEXT NOT NULL DEFAULT '[]',
        archived INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    ALTER TABLE trades ADD COLUMN playbook_id TEXT REFERENCES playbooks(id);
    ALTER TABLE trades ADD COLUMN rules_checked TEXT NOT NULL DEFAULT '[]';
    CREATE TABLE tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('mistake','custom')),
        color TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE TABLE trade_tags (
        trade_id TEXT NOT NULL REFERENCES trades(id),
        tag_id TEXT NOT NULL REFERENCES tags(id),
        PRIMARY KEY (trade_id, tag_id)
    );
    CREATE INDEX trade_tags_tag ON trade_tags(tag_id);
    CREATE TABLE saved_filters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        filter TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE TABLE media_new (
        id TEXT PRIMARY KEY,
        owner_kind TEXT NOT NULL CHECK (owner_kind IN ('trade','day','playbook')),
        owner_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('screenshot','voice')),
        file TEXT NOT NULL,
        created_at TEXT NOT NULL,
        deleted_at TEXT
    );
    INSERT INTO media_new SELECT id, owner_kind, owner_id, kind, file, created_at, deleted_at FROM media;
    DROP TABLE media;
    ALTER TABLE media_new RENAME TO media;
    CREATE INDEX media_owner ON media(owner_kind, owner_id);
    INSERT INTO tags (id, name, kind, color, updated_at) VALUES
      ('builtin-fomo','FOMO entry','mistake','#dc2626','2026-12-14T00:00:00Z'),
      ('builtin-early','Closed too early','mistake','#ea580c','2026-12-14T00:00:00Z'),
      ('builtin-nostop','No stop loss','mistake','#b91c1c','2026-12-14T00:00:00Z'),
      ('builtin-moved','Moved stop','mistake','#c2410c','2026-12-14T00:00:00Z'),
      ('builtin-oversize','Too big a position','mistake','#9f1239','2026-12-14T00:00:00Z'),
      ('builtin-revenge','Revenge trade','mistake','#7f1d1d','2026-12-14T00:00:00Z'),
      ('builtin-plan','Followed plan','custom','#059669','2026-12-14T00:00:00Z'),
      ('builtin-news','News','custom','#2563eb','2026-12-14T00:00:00Z');",
    // 5: prop firm rule sets, one per account (phase 6)
    "CREATE TABLE prop_rules (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id),
        rules TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );",
    // 6: candle cache and MAE/MFE (phase 7). Candle times are UTC seconds.
    "CREATE TABLE candles (
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        time INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        PRIMARY KEY (symbol, tf, time)
    ) WITHOUT ROWID;
    CREATE TABLE candle_fetches (
        symbol TEXT NOT NULL,
        tf TEXT NOT NULL,
        from_s INTEGER NOT NULL,
        to_s INTEGER NOT NULL
    );
    CREATE INDEX candle_fetches_key ON candle_fetches(symbol, tf);
    ALTER TABLE trades ADD COLUMN mae REAL;
    ALTER TABLE trades ADD COLUMN mfe REAL;",
    // 7: deposits and withdrawals. amount: minor units, + deposit / - withdrawal. ticket: MT5
    // balance deal (NULL when added by hand).
    "CREATE TABLE cash_flows (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id),
        time TEXT NOT NULL,
        amount INTEGER NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        ticket TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
    );
    CREATE UNIQUE INDEX cash_flows_ticket ON cash_flows(account_id, ticket);
    CREATE INDEX cash_flows_account ON cash_flows(account_id, time);",
    // 8: economic calendar (news markers). time: UTC seconds. Kept as it arrives each week.
    "CREATE TABLE news (
        time INTEGER NOT NULL,
        currency TEXT NOT NULL,
        impact TEXT NOT NULL,
        title TEXT NOT NULL,
        forecast TEXT NOT NULL DEFAULT '',
        previous TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (time, currency, title)
    ) WITHOUT ROWID;",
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
