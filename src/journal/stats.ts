// Dashboard and calendar numbers (F-4, F-5), worked out from closed trades in one currency.
// Pure functions so they can be tested; money stays in integer minor units.
import type { Account, Trade } from "./api";
import { utcToInput } from "./format";

/** The calendar day a trade belongs to: its close date in `zone`. */
export const tradeDay = (tr: Trade, zone?: string) => utcToInput(tr.closeTime ?? tr.openTime, zone).slice(0, 10);

export interface Stats {
  net: number;
  total: number;
  won: number;
  lost: number;
  be: number;
  /** 0-100, wins out of wins + losses (breakeven left out). null = no wins or losses yet. */
  winRate: number | null;
  /** Gross wins / gross losses. null = no losses (or nothing). */
  profitFactor: number | null;
  /** Average net per trade. */
  expectancy: number;
  avgWin: number;
  avgLoss: number;
  largestWin: number;
  largestLoss: number;
  /** 0-100 of trading days that ended positive. */
  winningDays: number | null;
  tradingDays: number;
  bestWinStreak: number;
  bestLossStreak: number;
  /** Current streak: positive = wins in a row, negative = losses. */
  currentStreak: number;
  /** Deepest fall from a peak of the equity line (positive number, minor units). */
  maxDrawdown: number;
  /** Max drawdown as % of the peak balance; null if no starting balance is known. */
  maxDrawdownPct: number | null;
}

export interface DayTotal {
  date: string;
  net: number;
  trades: number;
  won: number;
  lost: number;
}

export interface EquityPoint {
  /** Close time (UTC ISO), or null for the starting point. */
  at: string | null;
  balance: number;
  /** Drop below the high so far (0 or negative). */
  drawdown: number;
}

const closed = (trades: Trade[]) => trades.filter((x) => x.closeTime).sort((a, b) => a.closeTime!.localeCompare(b.closeTime!));

/** Net P&L per calendar day, oldest first. */
export function dailyTotals(trades: Trade[], zone?: string): DayTotal[] {
  const m = new Map<string, DayTotal>();
  for (const tr of closed(trades)) {
    const date = tradeDay(tr, zone);
    const d = m.get(date) ?? { date, net: 0, trades: 0, won: 0, lost: 0 };
    d.net += tr.netPnl;
    d.trades += 1;
    if (tr.result === "win") d.won += 1;
    if (tr.result === "loss") d.lost += 1;
    m.set(date, d);
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Balance after each closed trade, starting from `start`. */
export function equityCurve(trades: Trade[], start = 0): EquityPoint[] {
  const pts: EquityPoint[] = [{ at: null, balance: start, drawdown: 0 }];
  let bal = start;
  let peak = start;
  for (const tr of closed(trades)) {
    bal += tr.netPnl;
    peak = Math.max(peak, bal);
    pts.push({ at: tr.closeTime, balance: bal, drawdown: bal - peak });
  }
  return pts;
}

export function computeStats(trades: Trade[], start = 0, zone?: string): Stats {
  const list = closed(trades);
  const wins = list.filter((x) => x.result === "win");
  const losses = list.filter((x) => x.result === "loss");
  const sum = (xs: Trade[]) => xs.reduce((a, x) => a + x.netPnl, 0);
  const gw = sum(wins);
  const gl = Math.abs(sum(losses));
  const net = sum(list);

  let best = 0;
  let worst = 0;
  let cur = 0;
  for (const tr of list) {
    if (tr.result === "win") cur = cur > 0 ? cur + 1 : 1;
    else if (tr.result === "loss") cur = cur < 0 ? cur - 1 : -1;
    else continue; // breakeven neither breaks nor extends a streak
    best = Math.max(best, cur);
    worst = Math.min(worst, cur);
  }

  const days = dailyTotals(list, zone);
  const curve = equityCurve(list, start);
  const maxDd = Math.max(0, ...curve.map((p) => -p.drawdown));
  let ddPct: number | null = null;
  if (start > 0) {
    let peak = start;
    let worstPct = 0;
    for (const p of curve) {
      peak = Math.max(peak, p.balance);
      if (peak > 0) worstPct = Math.max(worstPct, ((peak - p.balance) / peak) * 100);
    }
    ddPct = Math.round(worstPct * 10) / 10;
  }

  return {
    net,
    total: list.length,
    won: wins.length,
    lost: losses.length,
    be: list.length - wins.length - losses.length,
    winRate: wins.length + losses.length ? Math.round((wins.length / (wins.length + losses.length)) * 1000) / 10 : null,
    profitFactor: gl ? Math.round((gw / gl) * 100) / 100 : null,
    expectancy: list.length ? Math.round(net / list.length) : 0,
    avgWin: wins.length ? Math.round(gw / wins.length) : 0,
    avgLoss: losses.length ? -Math.round(gl / losses.length) : 0,
    largestWin: Math.max(0, ...wins.map((x) => x.netPnl)),
    largestLoss: Math.min(0, ...losses.map((x) => x.netPnl)),
    winningDays: days.length ? Math.round((days.filter((d) => d.net > 0).length / days.length) * 1000) / 10 : null,
    tradingDays: days.length,
    bestWinStreak: best,
    bestLossStreak: -worst,
    currentStreak: cur,
    maxDrawdown: maxDd,
    maxDrawdownPct: ddPct,
  };
}

/** Currencies of the accounts in view, most trades first; the dashboard shows one at a time
 *  until currency conversion arrives. */
export function currenciesOf(trades: Trade[], accounts: Account[]): string[] {
  const cur = new Map(accounts.map((a) => [a.id, a.currency]));
  const n = new Map<string, number>();
  for (const tr of trades) {
    const c = cur.get(tr.accountId);
    if (c) n.set(c, (n.get(c) ?? 0) + 1);
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** Weeks (Monday first) covering a month: each cell is a date string or null outside the month. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= days; d++) cells.push(`${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
