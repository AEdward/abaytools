// MAE / MFE numbers (F-11): per trade in R, and the "left on the table" and stop-size reports.
import type { Candle, Trade } from "./api";

const num = (s: string | null) => (s == null || s.trim() === "" ? null : Number(s));

/** Price distance from entry to stop, or null without a stop. */
export function riskDistance(tr: Trade): number | null {
  const entry = num(tr.entry);
  const stop = num(tr.stop);
  if (entry == null || stop == null || entry === stop) return null;
  return Math.abs(entry - stop);
}

/** Price moved in the trade's favour from entry to exit (negative = against). */
export function capturedMove(tr: Trade): number | null {
  const entry = num(tr.entry);
  const exit = num(tr.exit);
  if (entry == null || exit == null) return null;
  return (exit - entry) * (tr.side === "buy" ? 1 : -1);
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export interface TradeExcursion {
  maeR: number | null;
  mfeR: number | null;
  /** % of the best move that was kept at exit (winners); null if unknown. */
  keptPct: number | null;
}

export function tradeExcursion(tr: Trade): TradeExcursion {
  const risk = riskDistance(tr);
  const got = capturedMove(tr);
  return {
    maeR: tr.mae != null && risk ? r2(tr.mae / risk) : null,
    mfeR: tr.mfe != null && risk ? r2(tr.mfe / risk) : null,
    keptPct: tr.mfe && got != null ? Math.round((Math.max(0, got) / tr.mfe) * 100) : null,
  };
}

const avg = (xs: number[]) => (xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

export interface ExcursionReport {
  /** Closed trades with MAE/MFE worked out. */
  measured: number;
  avgMaeR: number | null;
  avgMfeR: number | null;
  avgExitR: number | null;
  /** Winners: average % of the best move kept. */
  winnersKeptPct: number | null;
  /** Winners whose price never came within half the stop distance: the stop could be tighter. */
  tightStopWinners: number;
  winnersWithStop: number;
  /** Losers that were at least 1R in profit first. */
  losersOnceUp1R: number;
  losersWithStop: number;
  /** Winners with the most left on the table, worst first. */
  mostLeft: { trade: Trade; keptPct: number; mfeR: number | null }[];
}

export function excursionReport(trades: Trade[]): ExcursionReport {
  const list = trades.filter((t) => t.closeTime && t.mae != null && t.mfe != null);
  const withR = list.map((t) => ({ t, x: tradeExcursion(t), risk: riskDistance(t) }));
  const winners = withR.filter((w) => w.t.result === "win");
  const losers = withR.filter((w) => w.t.result === "loss");
  const winnersStop = winners.filter((w) => w.risk);
  const losersStop = losers.filter((w) => w.risk);
  return {
    measured: list.length,
    avgMaeR: avg(withR.flatMap((w) => (w.x.maeR == null ? [] : [w.x.maeR]))),
    avgMfeR: avg(withR.flatMap((w) => (w.x.mfeR == null ? [] : [w.x.mfeR]))),
    avgExitR: avg(withR.flatMap((w) => (w.t.rMultiple == null ? [] : [w.t.rMultiple]))),
    winnersKeptPct: avg(winners.flatMap((w) => (w.x.keptPct == null ? [] : [w.x.keptPct]))),
    tightStopWinners: winnersStop.filter((w) => w.t.mae! < w.risk! * 0.5).length,
    winnersWithStop: winnersStop.length,
    losersOnceUp1R: losersStop.filter((w) => w.t.mfe! >= w.risk!).length,
    losersWithStop: losersStop.length,
    mostLeft: winners
      .filter((w) => w.x.keptPct != null)
      .sort((a, b) => a.x.keptPct! - b.x.keptPct!)
      .slice(0, 10)
      .map((w) => ({ trade: w.t, keptPct: w.x.keptPct!, mfeR: w.x.mfeR })),
  };
}

/** Running result in price units at each bar's close while the trade was open (F-2.5). */
export function runningPnl(candles: Candle[], tr: Trade, openS: number, closeS: number | null, tfS: number): { t: number; v: number }[] {
  const entry = num(tr.entry);
  if (entry == null) return [];
  const dir = tr.side === "buy" ? 1 : -1;
  return candles.filter((c) => c.t + tfS > openS && (closeS == null || c.t <= closeS)).map((c) => ({ t: c.t, v: (c.c - entry) * dir }));
}

/** Money per 1.0 of price for this trade, from its gross result, or null if it can't be told. */
export function moneyPerPoint(tr: Trade): number | null {
  const got = capturedMove(tr);
  if (!got) return null;
  return tr.grossPnl / got;
}
