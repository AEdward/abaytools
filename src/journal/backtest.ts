// Backtesting logic (F-13): a time cursor walks past candles, positions open at the last
// close and close when a later bar touches the stop or the target. Profit is risk x R, so no
// contract sizes are needed; no spread or commission (the strategy is judged on its own).
import type { Candle, Side } from "./api";

export interface Position {
  id: number;
  side: Side;
  entry: number;
  stop: number;
  target: number | null;
  /** UTC seconds. */
  openS: number;
  /** Money risked if the stop is hit, account currency (major units). */
  risk: number;
}

export interface Closed extends Position {
  exit: number;
  closeS: number;
  reason: "stop" | "target" | "manual";
  /** Profit in account currency (major units). */
  pnl: number;
}

/** Bars fully closed at `cursorS`. */
export function visibleBars(candles: Candle[], cursorS: number, tfS: number): Candle[] {
  let n = 0;
  while (n < candles.length && candles[n].t + tfS <= cursorS) n++;
  return candles.slice(0, n);
}

/** The next bar that closes after the cursor, or null when the data runs out. */
export function nextBar(candles: Candle[], cursorS: number, tfS: number): Candle | null {
  return candles.find((c) => c.t + tfS > cursorS) ?? null;
}

/** A stop / target that makes sense for the side, else an error key. */
export function checkLevels(side: Side, entry: number, stop: number, target: number | null): string | null {
  if (!Number.isFinite(stop) || stop <= 0) return "stopNeeded";
  if (side === "buy" ? stop >= entry : stop <= entry) return "stopSide";
  if (target != null && (side === "buy" ? target <= entry : target >= entry)) return "targetSide";
  return null;
}

export function rMultiple(p: Position, exit: number): number {
  const risk = Math.abs(p.entry - p.stop);
  return risk > 0 ? ((p.side === "buy" ? exit - p.entry : p.entry - exit) / risk) : 0;
}

export function closeAt(p: Position, exit: number, closeS: number, reason: Closed["reason"]): Closed {
  return { ...p, exit, closeS, reason, pnl: Math.round(p.risk * rMultiple(p, exit) * 100) / 100 };
}

/** Did this bar hit the stop or target? Both in one bar counts as the stop (the safe guess). */
export function checkBar(p: Position, bar: Candle, tfS: number): Closed | null {
  const closeS = bar.t + tfS;
  const stopHit = p.side === "buy" ? bar.l <= p.stop : bar.h >= p.stop;
  if (stopHit) return closeAt(p, p.stop, closeS, "stop");
  const t = p.target;
  if (t != null && (p.side === "buy" ? bar.h >= t : bar.l <= t)) return closeAt(p, t, closeS, "target");
  return null;
}

export function summary(closed: Closed[]) {
  const won = closed.filter((c) => c.pnl > 0).length;
  const lost = closed.filter((c) => c.pnl < 0).length;
  const pnl = Math.round(closed.reduce((s, c) => s + c.pnl, 0) * 100) / 100;
  return { total: closed.length, won, lost, pnl, winRate: closed.length ? Math.round((won / closed.length) * 100) : 0 };
}
