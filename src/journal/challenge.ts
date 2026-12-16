// Account challenge (compounding) sheet: each row's ending balance is the next row's starting
// balance. Risk = balance x risk %, lot size = risk / (SL pips x pip value per 1.00 lot), the
// position is split in two (TP1 and TP2), and each half's result is typed in or filled by a
// quick button (hit = half lot x TP pips x pip value, stopped = half the risk, BE = 0).

export interface ChallengeRow {
  /** Stop loss in pips for this trade (blank = the challenge default). */
  sl: number | null;
  /** Money result of each half; null = not closed yet. */
  tp1: number | null;
  tp2: number | null;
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
  tp1Pips: number;
  tp2Pips: number;
  /** Money per pip for 1.00 lot (10 for most USD pairs; check your symbol). */
  pipValue: number;
  /** Optional goal balance. */
  target: number | null;
  /** The user's own columns (any text or numbers). */
  columns?: ExtraColumn[];
  rows: ChallengeRow[];
}

export interface RowCalc {
  n: number;
  start: number;
  sl: number;
  risk: number;
  lots: number;
  half: number;
  /** What each half makes if its TP is hit. */
  tp1Win: number;
  tp2Win: number;
  profit: number | null;
  end: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
export const lotRound = (v: number) => Math.floor(v * 100) / 100;

export function calc(c: Challenge): RowCalc[] {
  const out: RowCalc[] = [];
  let bal = c.start;
  c.rows.forEach((row, i) => {
    const sl = row.sl ?? c.sl;
    const risk = r2((bal * c.riskPct) / 100);
    const lots = sl > 0 && c.pipValue > 0 ? lotRound(risk / (sl * c.pipValue)) : 0;
    const half = Math.round((lots / 2) * 100) / 100;
    const done = row.tp1 != null || row.tp2 != null;
    const profit = done ? r2((row.tp1 ?? 0) + (row.tp2 ?? 0)) : null;
    const end = r2(bal + (profit ?? 0));
    out.push({ n: i + 1, start: bal, sl, risk, lots, half, tp1Win: r2(half * c.tp1Pips * c.pipValue), tp2Win: r2(half * c.tp2Pips * c.pipValue), profit, end });
    bal = end;
  });
  return out;
}

export function summary(c: Challenge, rows: RowCalc[]) {
  const closed = rows.filter((r) => r.profit != null);
  const balance = rows.length ? rows[rows.length - 1].end : c.start;
  const peak = Math.max(c.start, ...rows.map((r) => r.end));
  const low = Math.min(c.start, ...rows.map((r) => r.end));
  return {
    balance,
    growthPct: c.start ? r2(((balance - c.start) / c.start) * 100) : 0,
    won: closed.filter((r) => (r.profit ?? 0) > 0).length,
    lost: closed.filter((r) => (r.profit ?? 0) < 0).length,
    total: closed.length,
    drawdownPct: peak ? r2(((peak - low) / peak) * 100) : 0,
    toTarget: c.target != null ? r2(c.target - balance) : null,
  };
}

export const newChallenge = (): Challenge => ({
  id: crypto.randomUUID(),
  name: "Challenge",
  currency: "USD",
  start: 100,
  riskPct: 20,
  sl: 10,
  tp1Pips: 15,
  tp2Pips: 30,
  pipValue: 10,
  target: null,
  columns: [],
  rows: Array.from({ length: 10 }, () => ({ sl: null, tp1: null, tp2: null, note: "" })),
});
