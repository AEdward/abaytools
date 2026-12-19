// Typed wrappers for the Trading Journal commands (Rust `journal` module).
import { invoke } from "@tauri-apps/api/core";

export type AccountKind = "live" | "demo" | "prop" | "backtest";
export type Platform = "mt5" | "mt4" | "csv" | "manual";
export type Side = "buy" | "sell";
export type Result = "win" | "loss" | "be";

export interface JournalSettings {
  /** IANA zone; null = the PC's own time zone. */
  timezone: string | null;
  displayCurrency: string;
  /** Decimal string: trades within ± this net P&L are breakeven. */
  breakeven: string;
  /** Let the journal start MetaTrader 5 when it needs it. */
  autoOpenMt5: boolean;
}

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  broker: string;
  platform: Platform;
  login: string;
  currency: string;
  /** Minor units. */
  startingBalance: number;
  archived: boolean;
  createdAt: string;
  /** MT5 terminal64.exe this account syncs from ("" = not linked). */
  terminalPath: string;
  /** Broker server time minus UTC, minutes; null = not known yet. */
  serverOffsetMin: number | null;
  lastSyncAt: string | null;
}

export interface AccountInput {
  id?: string;
  name: string;
  kind: AccountKind;
  broker: string;
  platform: Platform;
  login: string;
  currency: string;
  startingBalance: string;
  terminalPath: string;
  serverOffsetMin: number | null;
}

export interface Trade {
  id: string;
  accountId: string;
  symbol: string;
  side: Side;
  openTime: string;
  closeTime: string | null;
  entry: string;
  exit: string | null;
  volume: string;
  stop: string | null;
  target: string | null;
  /** Minor units of the account currency. */
  grossPnl: number;
  commission: number;
  swap: number;
  fees: number;
  netPnl: number;
  result: Result;
  rMultiple: number | null;
  notes: string;
  source: "manual" | "mt5" | "mt4" | "csv";
  /** 1-5 stars; null = not rated. */
  rating: number | null;
  setup: string;
  grade: string;
  playbookId: string | null;
  /** Indexes of the playbook rules ticked for this trade. */
  rulesChecked: number[];
  tagIds: string[];
  /** Furthest move against / for the trade while open, in price units; null = not worked out yet. */
  mae: number | null;
  mfe: number | null;
}

export interface TradeInput {
  id?: string;
  accountId: string;
  symbol: string;
  side: Side;
  openTime: string;
  closeTime: string | null;
  entry: string;
  exit: string | null;
  volume: string;
  stop: string | null;
  target: string | null;
  grossPnl: string;
  commission: string;
  swap: string;
  fees: string;
  notes: string;
}

export interface TradeFilter {
  accountId?: string | null;
  from?: string | null;
  to?: string | null;
}

export interface Mt5Terminal {
  path: string;
  name: string;
}

export interface Mt5Account {
  login: string;
  name: string;
  server: string;
  company: string;
  currency: string;
  balance: number;
  equity: number | null;
  tradeMode: "demo" | "contest" | "live";
  serverOffsetMin: number | null;
}

export interface SyncResult {
  newDeals: number;
  tradesUpdated: number;
  newCash?: number;
}

export type DateOrder = "auto" | "dmy" | "mdy";

/** Column index per field (null = not in the file). */
export interface CsvMapping {
  ticket: number | null;
  symbol: number | null;
  side: number | null;
  openTime: number | null;
  closeTime: number | null;
  entry: number | null;
  exit: number | null;
  volume: number | null;
  stop: number | null;
  target: number | null;
  profit: number | null;
  commission: number | null;
  swap: number | null;
  fees: number | null;
  dateOrder: DateOrder;
}

export type ImportPreview =
  | { kind: "mt4"; trades: number; first: string | null; last: string | null }
  | { kind: "csv"; headers: string[]; sample: string[][]; rows: number; mapping: CsvMapping; saved: boolean };

export interface ImportResult {
  added: number;
  skippedDuplicates: number;
  problems: string[];
}

export interface TradeJournalInput {
  id: string;
  notes: string;
  rating: number | null;
  setup: string;
  grade: string;
  playbookId: string | null;
  rulesChecked: number[];
  tagIds: string[];
}

export interface Playbook {
  id?: string;
  name: string;
  description: string;
  rules: string[];
  /** Best first, e.g. ["A+", "A", "B"]. */
  grades: string[];
  archived: boolean;
}

export type TagKind = "mistake" | "custom";

export interface Tag {
  id?: string;
  name: string;
  kind: TagKind;
  /** "#rrggbb" */
  color: string;
}

export interface SavedFilter<F = unknown> {
  id?: string;
  name: string;
  filter: F;
}

export interface Day {
  /** YYYY-MM-DD in the journal's time zone. */
  date: string;
  plan: string;
  review: string;
  /** 1 (bad) to 5 (great). */
  mood: number | null;
  notes: string;
}

export interface Template {
  id?: string;
  kind: "trade" | "day";
  name: string;
  body: string;
  builtin?: boolean;
}

export type OwnerKind = "trade" | "day" | "playbook";
export type MediaKind = "screenshot" | "voice";

export interface Media {
  id: string;
  ownerKind: OwnerKind;
  ownerId: string;
  kind: MediaKind;
  file: string;
  createdAt: string;
}

export interface PropRules {
  preset: string;
  /** Decimal strings in the account currency. */
  dailyLoss: string | null;
  maxDrawdown: string | null;
  drawdownMode: "fixed" | "trailing";
  profitTarget: string | null;
  minDays: number | null;
  /** Best day may be at most this % of total profit. */
  consistencyPct: number | null;
}

export type Timeframe = "M1" | "M5" | "M15" | "M30" | "H1" | "H4" | "D1";
export const TIMEFRAMES: Timeframe[] = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"];

export interface Candle {
  /** Bar open time, UTC seconds. */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
}

export interface Chart {
  tf: Timeframe;
  candles: Candle[];
  digits: number | null;
  /** The trade, with MAE/MFE filled if this chart worked them out. */
  trade: Trade;
}

export interface ExcursionResult {
  done: number;
  failed: number;
  left: number;
  lastError: string | null;
}

export interface CashFlow {
  id: string;
  accountId: string;
  time: string;
  /** Minor units: + deposit, - withdrawal. */
  amount: number;
  note: string;
  fromMt5: boolean;
}

export interface CashInput {
  id?: string;
  accountId: string;
  time: string;
  amount: string;
  note: string;
}

export interface NewsEvent {
  /** UTC seconds. */
  time: number;
  currency: string;
  impact: "High" | "Medium" | string;
  title: string;
  forecast: string;
  previous: string;
}

export interface MtSymbol {
  name: string;
  description: string;
  path: string;
  digits: number;
  visible: boolean;
}

export type CloudProvider = "google" | "dropbox";
export interface CloudStatus {
  provider: CloudProvider;
  available: boolean;
  connected: boolean;
  lastBackup: string | null;
}

/** Which trading account the free version keeps up to date (nothing is locked with a plan). */
export interface FreeAccount {
  active: string | null;
  /** Read-only accounts. */
  locked: string[];
  /** When another account can be picked; null = now. */
  changeAfter: string | null;
}

export const journalApi = {
  freeAccount: () => invoke<FreeAccount>("journal_free_account"),
  chooseFreeAccount: (id: string) => invoke<FreeAccount>("journal_choose_free_account", { id }),
  dir: () => invoke<string>("journal_dir"),
  settings: () => invoke<JournalSettings>("journal_settings"),
  setSettings: (settings: JournalSettings) => invoke<void>("journal_set_settings", { settings }),
  accounts: () => invoke<Account[]>("journal_accounts"),
  saveAccount: (account: AccountInput) => invoke<Account>("journal_save_account", { account }),
  archiveAccount: (id: string, archived: boolean) => invoke<void>("journal_archive_account", { id, archived }),
  deleteAccount: (id: string) => invoke<void>("journal_delete_account", { id }),
  trades: (filter: TradeFilter = {}) => invoke<Trade[]>("journal_trades", { filter }),
  saveTrade: (trade: TradeInput) => invoke<Trade>("journal_save_trade", { trade }),
  deleteTrade: (id: string) => invoke<void>("journal_delete_trade", { id }),
  mt5Terminals: () => invoke<Mt5Terminal[]>("journal_mt5_terminals"),
  mt5Account: (path: string) => invoke<Mt5Account>("journal_mt5_account", { path }),
  importPreview: (path: string) => invoke<ImportPreview>("journal_import_preview", { path }),
  importFile: (accountId: string, path: string, mapping: CsvMapping | null, offsetMin: number | null) =>
    invoke<ImportResult>("journal_import", { accountId, path, mapping, offsetMin }),
  saveTradeJournal: (entry: TradeJournalInput) => invoke<Trade>("journal_save_trade_journal", { entry }),
  day: (date: string) => invoke<Day>("journal_day", { date }),
  saveDay: (day: Day) => invoke<Day>("journal_save_day", { day }),
  daysWithNotes: (from: string, to: string) => invoke<string[]>("journal_days_with_notes", { from, to }),
  listDays: () => invoke<Day[]>("journal_list_days"),
  templates: () => invoke<Template[]>("journal_templates"),
  saveTemplate: (template: Template) => invoke<Template>("journal_save_template", { template }),
  deleteTemplate: (id: string) => invoke<void>("journal_delete_template", { id }),
  media: (ownerKind: OwnerKind, ownerId: string) => invoke<Media[]>("journal_media", { ownerKind, ownerId }),
  addMedia: (ownerKind: OwnerKind, ownerId: string, kind: MediaKind, ext: string, bytes: Uint8Array) =>
    invoke<Media>("journal_add_media", { ownerKind, ownerId, kind, ext, bytes: Array.from(bytes) }),
  addMediaFile: (ownerKind: OwnerKind, ownerId: string, kind: MediaKind, path: string) =>
    invoke<Media>("journal_add_media_file", { ownerKind, ownerId, kind, path }),
  readMedia: (id: string) => invoke<ArrayBuffer>("journal_read_media", { id }),
  deleteMedia: (id: string) => invoke<void>("journal_delete_media", { id }),
  playbooks: () => invoke<Playbook[]>("journal_playbooks"),
  savePlaybook: (playbook: Playbook) => invoke<Playbook>("journal_save_playbook", { playbook }),
  deletePlaybook: (id: string) => invoke<void>("journal_delete_playbook", { id }),
  tags: () => invoke<Tag[]>("journal_tags"),
  saveTag: (tag: Tag) => invoke<Tag>("journal_save_tag", { tag }),
  deleteTag: (id: string) => invoke<void>("journal_delete_tag", { id }),
  filters: <F>() => invoke<SavedFilter<F>[]>("journal_filters"),
  saveFilter: <F>(filter: SavedFilter<F>) => invoke<SavedFilter<F>>("journal_save_filter", { filter }),
  deleteFilter: (id: string) => invoke<void>("journal_delete_filter", { id }),
  propRules: (accountId: string) => invoke<PropRules | null>("journal_prop_rules", { accountId }),
  savePropRules: (accountId: string, rules: PropRules) => invoke<PropRules>("journal_save_prop_rules", { accountId, rules }),
  deletePropRules: (accountId: string) => invoke<void>("journal_delete_prop_rules", { accountId }),
  saveCsv: (path: string, content: string) => invoke<void>("journal_save_csv", { path, content }),
  tradeChart: (tradeId: string, tf: Timeframe | null) => invoke<Chart>("journal_trade_chart", { tradeId, tf }),
  computeExcursions: (accountId: string | null) => invoke<ExcursionResult>("journal_compute_excursions", { accountId }),
  candles: (accountId: string, symbol: string, tf: Timeframe, from: number, to: number) =>
    invoke<{ candles: Candle[]; digits: number | null }>("journal_candles", { accountId, symbol, tf, from, to }),
  backup: (folder: string) => invoke<string>("journal_backup", { folder }),
  autoBackup: () => invoke<boolean>("journal_auto_backup"),
  backupsDir: () => invoke<string>("journal_backups_dir"),
  restore: (path: string) => invoke<void>("journal_restore", { path }),
  cash: (accountId: string | null) => invoke<CashFlow[]>("journal_cash", { accountId }),
  saveCash: (cash: CashInput) => invoke<CashFlow>("journal_save_cash", { cash }),
  deleteCash: (id: string) => invoke<void>("journal_delete_cash", { id }),
  getValue: (key: string) => invoke<string | null>("journal_get_value", { key }),
  setValue: (key: string, value: string) => invoke<void>("journal_set_value", { key, value }),
  news: (symbol: string, from: number, to: number) => invoke<NewsEvent[]>("journal_news", { symbol, from, to }),
  mt5Symbols: (accountId: string) => invoke<MtSymbol[]>("journal_mt5_symbols", { accountId }),
  economicCalendar: (from: number, to: number) => invoke<NewsEvent[]>("journal_economic_calendar", { from, to }),
  cloudStatus: () => invoke<CloudStatus[]>("journal_cloud_status"),
  cloudConnect: (provider: CloudProvider) => invoke<void>("journal_cloud_connect", { provider }),
  cloudDisconnect: (provider: CloudProvider) => invoke<void>("journal_cloud_disconnect", { provider }),
  cloudBackup: (provider: CloudProvider) => invoke<string>("journal_cloud_backup", { provider }),
  mt5Sync: (accountId: string) => invoke<SyncResult>("journal_mt5_sync", { accountId }),
};
