// Account challenge (compounding) sheet: each row's ending balance is the next row's starting
// balance. Risk = balance x risk %, lot size = risk / (SL pips x pip value per 1.00 lot). The lot is
// split equally over the planned positions, rounded down so the risk is never passed, and each
// position has its own target. A result is typed per position or for the whole trade.
// A challenge can also follow a trading account: see challengeLink.ts.
import type { ChallengeLink, LinkedEdit, RuleVersion } from "./challengeLink";

export const MAX_POSITIONS = 5;

export interface ChallengeRow {
  /** Stop loss in pips for this trade (blank = the challenge default). */
  sl: number | null;
  /** Money result of each position, TP1 first; null = not closed yet. */
  tps: (number | null)[];
  /** Profit typed straight in (overrides the positions). */
  profit?: number | null;
  note: string;
  /** Values of the user's own columns, by column id. */
  extra?: Record<string, string>;
}

export interface ExtraColumn {
  id: string;
  name: string;
}

export interface Challenge {
  id: string;
  name: string;
  currency: string;
  start: number;
  /** Percent of the current balance risked per trade. */
  riskPct: number;
  sl: number;
  /** How many positions are opened per trade (1-5). */
  positions: number;
  /** Target of each position in pips, nearest first. */
  tpPips: number[];
  /** Money per pip for 1.00 lot (10 for most USD pairs; check your symbol). */
  pipValue: number;
  /** Optional goal balance. */
  target: number | null;
  /** The user's own columns (any text or numbers). */
  columns?: ExtraColumn[];
  /** Column order the user chose, for the typed and the linked table. */
  order?: string[];
  orderLinked?: string[];
  rows: ChallengeRow[];
  /** Follows an account: its trades fill the rows (typed rows are kept but not used). */
  link?: ChallengeLink | null;
  /** Oldest first. */
  rules?: RuleVersion[];
  /** Hand edits of linked rows, by the trade group's key; a sync never overwrites them. */
  edits?: Record<string, LinkedEdit>;
}

export interface RowCalc {
  n: number;
  start: number;
  sl: number;
  risk: number;
  lots: number;
  /** Lots for each position. */
  each: number;
  /** What each position makes if its target is hit. */
  wins: number[];
  /** Planned result: every target hit. */
  planned: number;
  /** Real result if entered, else null. */
  profit: number | null;
  /** Result used for the balance: the real one, or the plan while the trade isn't done. */
  used: number;
  /** True while this row still runs on the plan. */
  projected: boolean;
  end: number;
}

export const r2 = (v: number) => Math.round(v * 100) / 100;
/** Down to 0.01 lots (the tiny extra is for numbers like 0.29, stored as 0.28999...). */
export const lotRound = (v: number) => Math.floor(v * 100 + 1e-6) / 100;

/** Rows from the start balance; a row without a real result uses the plan (every target hit),
 *  so the table shows where the challenge is heading. Entering a real result moves every later
 *  row. */
export function calc(c: Challenge): RowCalc[] {
  const out: RowCalc[] = [];
  let bal = c.start;
  c.rows.forEach((row, i) => {
    const r = planRow(c, i, bal, row.sl ?? c.sl, rowProfit(row));
    out.push(r);
    bal = r.end;
  });
  return out;
}

/** One row from its starting balance: what to risk, the lots, the plan, and the result if known. */
export function planRow(c: Challenge, i: number, bal: number, sl: number, profit: number | null): RowCalc {
  const risk = r2((bal * c.riskPct) / 100);
  const lots = sl > 0 && c.pipValue > 0 ? lotRound(risk / (sl * c.pipValue)) : 0;
  const each = lotRound(lots / c.positions);
  const wins = targets(c).map((pips) => r2(each * pips * c.pipValue));
  const planned = r2(wins.reduce((x, y) => x + y, 0));
  const used = profit ?? planned;
  return { n: i + 1, start: bal, sl, risk, lots, each, wins, planned, profit, used, projected: profit == null, end: r2(bal + used) };
}

/** The targets in use; a position without one continues the last step (15, 30 -> 45). */
export function targets(c: Pick<Challenge, "positions" | "tpPips">): number[] {
  const out: number[] = [];
  for (let i = 0; i < c.positions; i++) {
    const last = out[i - 1] ?? 0;
    out.push(c.tpPips[i] ?? last + (i > 1 ? last - out[i - 2] : last || 15));
  }
  return out;
}

/** A typed row's result so far, or null. */
export function rowProfit(row: ChallengeRow): number | null {
  if (row.profit != null) return r2(row.profit);
  const known = row.tps.filter((x): x is number => x != null);
  return known.length ? r2(known.reduce((a, b) => a + b, 0)) : null;
}

/** A typed row is complete when its whole result is known (a lone TP1 of two is still running). */
export const rowDone = (row: ChallengeRow, positions: number) => row.profit != null || Array.from({ length: positions }, (_, i) => row.tps[i]).every((x) => x != null);

/** Changes how many positions are planned; finished rows keep their result. */
export function withPositions(c: Challenge, positions: number, tpPips: number[]): Challenge {
  const n = Math.max(1, Math.min(MAX_POSITIONS, Math.round(positions)));
  const rows = n === c.positions ? c.rows : c.rows.map((r) => (rowDone(r, c.positions) ? { ...r, profit: rowProfit(r) } : r));
  return { ...c, positions: n, tpPips, rows };
}

/** Challenges saved before 1.0.5 had exactly two positions (tp1 / tp2). */
export function upgrade(raw: unknown): Challenge {
  const c = raw as Challenge & { tp1Pips?: number; tp2Pips?: number };
  return {
    ...c,
    positions: c.positions ?? 2,
    tpPips: c.tpPips ?? [c.tp1Pips ?? 15, c.tp2Pips ?? 30],
    rows: (c.rows ?? []).map((r) => {
      const old = r as ChallengeRow & { tp1?: number | null; tp2?: number | null };
      return { ...r, tps: r.tps ?? [old.tp1 ?? null, old.tp2 ?? null] };
    }),
  };
}

export function summary(c: Challenge, rows: RowCalc[]) {
  const closed = rows.filter((r) => r.profit != null);
  // Real balance: up to the last row with a real result.
  const lastReal = [...rows].reverse().find((r) => !r.projected);
  const balance = lastReal ? lastReal.end : c.start;
  const projected = rows.length ? rows[rows.length - 1].end : c.start;
  const real = [c.start, ...rows.filter((r) => !r.projected).map((r) => r.end)];
  let peak = real[0];
  let dd = 0;
  for (const v of real) {
    peak = Math.max(peak, v);
    dd = Math.max(dd, peak ? (peak - v) / peak : 0);
  }
  return {
    balance,
    projected,
    growthPct: c.start ? r2(((balance - c.start) / c.start) * 100) : 0,
    won: closed.filter((r) => (r.profit ?? 0) > 0).length,
    lost: closed.filter((r) => (r.profit ?? 0) < 0).length,
    total: closed.length,
    drawdownPct: r2(dd * 100),
    toTarget: c.target != null ? r2(c.target - balance) : null,
    /** Trade number where the plan reaches the target, if it does. */
    targetAt: c.target != null ? (rows.find((r) => r.end >= (c.target as number))?.n ?? null) : null,
  };
}

/** N empty rows (the plan fills them until real results are entered). */
export const blankRows = (n: number): ChallengeRow[] => Array.from({ length: Math.max(1, Math.min(1000, Math.round(n))) }, () => ({ sl: null, tps: [], note: "" }));

export const newChallenge = (): Challenge => ({
  id: crypto.randomUUID(),
  name: "Challenge",
  currency: "USD",
  start: 100,
  riskPct: 20,
  sl: 10,
  positions: 2,
  tpPips: [15, 30],
  pipValue: 10,
  target: null,
  columns: [],
  rows: Array.from({ length: 10 }, () => ({ sl: null, tps: [], note: "" })),
});
