# Abay Trading Journal: Developer Specification v1.0 (2026-12-13)

**Goal:** a trading journal with the feature set traders expect from the leading journals (TradeZella
class), in Abay's own design, words and names. No copying of another product's UI, text or logos.

**Owner decisions (2026-12-13):**
- Built **before Abay To Do**.
- **v1 is offline and Windows only.** No server of ours holds user data.
- It is a **standalone flavor** in this repo (`journal`, exe `abay-trading-journal`) and **not** part of
  the All-in-One bundle.
- Servers, sync, Mac/Linux and phone come in later versions.
- **Time zone** defaults to the PC's own time zone; the user can change it in Settings. There is no
  fixed default.
- **Free tier:** 1 account, with every feature. Pro (the shared Abay licence) unlocks unlimited accounts.

## 1. Architecture
- Tauri 2 + React. All data is local in `Documents\Abay Trading Journal\`:
  - `journal.db`: SQLite with WAL and FTS5 for searching notes.
  - `media\screenshots\`, `media\voice\`
  - `backups\`
- **MT5 link:** a small bundled helper uses the MetaTrader 5 terminal API. It reads deals, positions
  and candles from the MT5 already running on the PC. There are no broker passwords: it uses the
  terminal's logged-in session. It polls for new deals every 30 s while the app is open.
- **MT4:** import the account history report (HTML/CSV). **CSV:** column mapper with saved presets.
- **Internet is used only for:**
  - daily exchange rates (free public source, cached)
  - the optional economic calendar
  - updates (downloads.abaytools.com)
  - the licence check (abaytools.com)
- **Data layer:** every record has a UUID v7 id, `updated_at` and `deleted_at` (soft delete), so sync
  can be added later without a migration rewrite.
- **Charts:** TradingView Lightweight Charts (open source, Apache-2.0) with MT5 candles.
- **Money:** stored as integer minor units plus a currency code. Prices are stored as decimal strings.
  No floats in sums.
- **Times:** stored as UTC and shown in the user's chosen time zone. Sessions (Asia / London / New York)
  are defined in UTC and can be edited.

### 1.1 Data model
- Account(id, name, type[live|demo|prop|backtest], broker, platform[mt5|mt4|csv|manual], login?,
  currency, starting_balance, prop_rules_id?, archived, created_at)
- Execution(id, account_id, ticket, symbol, side, volume, price, time, commission, swap, fee, kind[in|out],
  position_id, raw_json)
- Trade(id, account_id, symbol, side, open_time, close_time, avg_entry, avg_exit, volume, gross_pnl,
  commission, swap, fees, net_pnl, stop?, target?, r_multiple?, mae?, mfe?, result[win|loss|be],
  setup_id?, grade?, rating?, merged(bool), notes(rich text), created_at, updated_at, deleted_at)
- TradeExecution(trade_id, execution_id)
- Media(id, owner_type[trade|day|setup], owner_id, kind[image|voice], file, created_at)
- Tag(id, name, kind[mistake|custom], color); TradeTag(trade_id, tag_id)
- Setup(id, name, description, grades[], position); SetupRule(id, setup_id, text, position)
- TradeRuleCheck(trade_id, rule_id, followed(bool))
- DayJournal(id, account_id?, date, plan, review, mood?, template_id?, notes)
- Template(id, kind[trade|day], name, body)
- PropRules(id, name, daily_loss, max_drawdown, drawdown_type[fixed|trailing], profit_target?,
  min_days?, consistency_pct?)
- Candle cache(symbol, timeframe, time, o, h, l, c, v) in a separate `candles.db`.
- SavedFilter(id, name, json); Setting(key, value); FxRate(date, base, quote, rate)

## 2. Design
- Abay brand: Manrope, Abay Blue #0E4C92, Sun Gold #F2A93B, light and dark themes. Win green and loss
  red are tuned for contrast.
- Left navigation: Dashboard, Calendar, Trades, Daily journal, Playbooks, Reports, Replay, Backtest,
  Accounts, Settings.
- A global account selector and date range sit at the top.
- Plain words: "Total / Won / Lost" first, with expert stats beside them.

## 3. Features (v1, Windows offline)
### 3.1 Accounts and import
- F-1.1 Several accounts (live/demo/prop/backtest). The free tier allows 1, not counting backtest accounts.
- F-1.2 Per-account currency, with totals converted to a chosen currency using daily rates.
- F-1.3 MT5 auto-import of deals and open positions, including history since a chosen date.
- F-1.4 MT4 history report import.
- F-1.5 CSV import with a column mapper and saved presets.
- F-1.6 Merge partial closes and scale-ins into one trade. The user can split or merge by hand.
- F-1.7 Commission, swap and fees are included in net P&L.
- F-1.8 Breakeven range setting (amount or R) for the win/loss/BE result.
- F-1.9 Manual trade add and edit.
- F-1.10 Duplicate detection by ticket on re-import.

### 3.2 Trade journal
- F-2.1 Trade page with all numbers, duration, R and the chart with entry/exit marked.
- F-2.2 Rich-text notes, plus several screenshots (paste/drag).
- F-2.3 Voice notes: record, play, delete.
- F-2.4 1–5 star rating; setup + grade; mistake and custom tags.
- F-2.5 Running P&L line through the trade from candles.
- F-2.6 News marker when the trade was opened near a high-impact event (calendar on).

### 3.3 Daily journal
- F-3.1 One page per day with the pre-session plan, post-session review, mood, notes and screenshots.
- F-3.2 The day's trades and P&L are shown automatically.
- F-3.3 Templates for trade and day notes: built-in ones plus the user's own.

### 3.4 Dashboard
- F-4.1 Net P&L, Total/Won/Lost, win rate, profit factor, expectancy.
- F-4.2 Average win/loss, largest win/loss, winning days %, streaks.
- F-4.3 Equity curve, daily P&L bars, drawdown.

### 3.5 Calendar
- F-5.1 Month view with daily P&L and trade count, coloured by result, plus weekly totals.
- F-5.2 Clicking a day opens its trades and daily journal.

### 3.6 Playbooks
- F-6.1 Setups with a description, rules checklist, example images and grades.
- F-6.2 Rule ticks per trade; a "rules followed %" stat.
- F-6.3 Results per setup and per grade.

### 3.7 Tags and filters
- F-7.1 Tags for mistakes and custom labels, each with a colour.
- F-7.2 30+ filters: symbol, side, session, weekday, hour, duration, volume, result, P&L range, R range,
  tag, setup, grade, rating, account, date, and more.
- F-7.3 Saved filters; every page respects the active filter.

### 3.8 Reports
- F-8.1 Breakdowns by symbol, weekday, hour, session, duration, setup, grade, tag, mistake, rating, side
  and month.
- F-8.2 Winners vs losers comparison.
- F-8.3 Export as CSV, or a PDF report.

### 3.9 Prop firm rules
- F-9.1 Rule sets: daily loss, max drawdown (fixed or trailing), profit target, minimum days, consistency.
  Includes generic presets and custom rule sets.
- F-9.2 Live meters per account, with warnings at 70% and 90% and a "rule broken" marker.

### 3.10 Abay Score
- F-10.1 A 0–100 score from win rate, profit factor, average win/loss, drawdown, consistency and
  rules followed.
- F-10.2 Score trend and "what to improve" tips.

### 3.11 MAE / MFE
- F-11.1 MAE and MFE per trade from M1 candles.
- F-11.2 Reports: "left on the table", stop distance vs MAE.

### 3.12 Trade replay
- F-12.1 Replay any trade on the chart: play/pause, speed, step, timeframe M1 and up.
- F-12.2 Entry/exit/stop/target lines and execution markers.

### 3.13 Backtesting
- F-13.1 Bar-by-bar mode on MT5 history, with future candles hidden.
- F-13.2 Place buy/sell with stop and target; step forward; trades are saved to a backtest account.
- F-13.3 Backtest results use the same dashboard and reports.

### 3.14 App basics
- F-14.1 Settings: time zone (default: the PC's), display currency, breakeven range, sessions, theme.
- F-14.2 Backup/restore to any folder (OneDrive/Google Drive folders work), plus automatic daily backup.
- F-14.3 Abay licence and the free-tier account limit.
- F-14.4 Auto-update through the flavor's update feed.

## 4. Build phases
1. Flavor scaffold, database, accounts, settings, manual trades (F-1.1, 1.2, 1.7–1.9, F-14.1).
2. MT5 helper + auto-import + merging; MT4 and CSV import (F-1.3–1.6, 1.10).
3. Trade journal + daily journal + templates + media (F-2, F-3).
4. Dashboard + calendar (F-4, F-5).
5. Playbooks + tags + filters (F-6, F-7).
6. Reports + prop rules + Abay Score (F-8, F-9, F-10).
7. Candles: MAE/MFE + trade replay (F-11, F-12).
8. Backtesting (F-13).
9. Backup, licence limit, release (F-14.2–14.4).

## 5. Later versions
- Sync and web login.
- Phone app.
- Mac/Linux.
- cTrader / TradingView / futures brokers.
- AI review.
- Sharing with a mentor.
- Tick replay.
