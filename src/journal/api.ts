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
};
