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

// ---------- Backtesting 2: pending orders, open P&L, sizing, saved sessions ----------

export type OrderType = "limit" | "stop";

export interface Pending {
  id: number;
  side: Side;
  type: OrderType;
  price: number;
  stop: number;
  target: number | null;
  risk: number;
  placedS: number;
}

/** Does this bar fill the order? Limit buys fill on a dip to the price, stop buys on a rise. */
export function fills(o: Pending, bar: Candle): boolean {
  const below = bar.l <= o.price;
  const above = bar.h >= o.price;
  if (o.side === "buy") return o.type === "limit" ? below : above;
  return o.type === "limit" ? above : below;
}

/** A pending order's price must sit on the right side of the market for its type. */
export function checkPending(side: Side, type: OrderType, market: number, price: number): string | null {
  if (!Number.isFinite(price) || price <= 0) return "priceNeeded";
  const wantBelow = (side === "buy") === (type === "limit");
  const ok = wantBelow ? price < market : price > market;
  return ok ? null : type === "limit" ? "limitSide" : "stopOrderSide";
}

/** Walks one bar: fills pending orders (at their price), then closes positions on stop / target.
 *  A position filled inside the bar is checked against the same bar (stop first, the safe guess). */
export function stepBar(positions: Position[], pending: Pending[], bar: Candle, tfS: number, nextId: () => number) {
  const filled: Position[] = [];
  const waiting: Pending[] = [];
  for (const o of pending) {
    if (fills(o, bar)) filled.push({ id: nextId(), side: o.side, entry: o.price, stop: o.stop, target: o.target, openS: bar.t, risk: o.risk });
    else waiting.push(o);
  }
  const open: Position[] = [];
  const closed: Closed[] = [];
  for (const p of [...positions, ...filled]) {
    const c = checkBar(p, bar, tfS);
    if (c) closed.push(c);
    else open.push(p);
  }
  return { open, pending: waiting, closed };
}

/** Open profit at `price`, account currency. */
export const unrealized = (p: Position, price: number) => Math.round(p.risk * rMultiple(p, price) * 100) / 100;

/** Money at risk for a % of the balance. */
export const riskFor = (balance: number, pct: number) => Math.round(balance * pct) / 100;

/** Reward if the target is hit, for a given risk. */
export function rewardFor(entry: number, stop: number, target: number | null, risk: number): number | null {
  const r = Math.abs(entry - stop);
  return target == null || r <= 0 ? null : Math.round(((risk * Math.abs(target - entry)) / r) * 100) / 100;
}

export interface SavedSession {
  id: string;
  accountId: string;
  symbol: string;
  startS: number;
  /** Optional end: progress = how far the cursor is from start to end. */
  endS: number | null;
  cursor: number;
  tfA: string;
  tfB: string | null;
  riskPct: number;
  basis: "current" | "initial";
  positions: Position[];
  pending: Pending[];
  closed: Closed[];
  nextId: number;
  updatedAt: string;
}

export function progress(s: Pick<SavedSession, "startS" | "endS" | "cursor">, nowS: number): number {
  const end = s.endS ?? nowS;
  if (end <= s.startS) return 100;
  return Math.max(0, Math.min(100, Math.round(((s.cursor - s.startS) / (end - s.startS)) * 100)));
}
