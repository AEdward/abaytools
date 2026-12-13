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
  source: "manual" | "mt5";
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
  tradeMode: "demo" | "contest" | "live";
  serverOffsetMin: number | null;
}

export interface SyncResult {
  newDeals: number;
  tradesUpdated: number;
}

export const journalApi = {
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
  mt5Sync: (accountId: string) => invoke<SyncResult>("journal_mt5_sync", { accountId }),
};
