// Abay Score (F-10): a 0-100 grade of trading quality from six parts. Each part is scaled
// between a "weak" and a "strong" value, then weighted. Parts with no data are left out.
import type { Playbook, Trade } from "./api";
import { rulesFollowed } from "./filters";
import { computeStats, tradeDay } from "./stats";

export type ScorePart = "winRate" | "profitFactor" | "winLoss" | "drawdown" | "consistency" | "rules";

/** [weak, strong, weight]. */
const PARTS: Record<ScorePart, [number, number, number]> = {
  winRate: [30, 65, 15],
  profitFactor: [0.8, 2.5, 25],
  winLoss: [0.5, 2.5, 15],
  drawdown: [25, 0, 20], // % lost from the peak: 25% or more scores 0
  consistency: [30, 70, 15], // winning days %
  rules: [50, 100, 10], // average rules followed %
};

/** Fewer closed trades than this gives no score: too little to judge. */
export const MIN_TRADES = 10;

const lerp = (v: number, weak: number, strong: number) => Math.max(0, Math.min(100, ((v - weak) / (strong - weak)) * 100));

export interface Score {
  total: number;
  parts: { part: ScorePart; value: number; score: number }[];
}

export function abayScore(trades: Trade[], start: number, playbooks: Playbook[], zone?: string): Score | null {
  const s = computeStats(trades, start, zone);
  if (s.total < MIN_TRADES) return null;
  const pbs = new Map(playbooks.filter((p) => p.id).map((p) => [p.id!, p]));
  const raw: Partial<Record<ScorePart, number>> = {};
  if (s.winRate != null) raw.winRate = s.winRate;
  raw.profitFactor = s.profitFactor ?? (s.net > 0 ? PARTS.profitFactor[1] : 0);
  if (s.avgWin && s.avgLoss) raw.winLoss = s.avgWin / Math.abs(s.avgLoss);
  else if (s.avgWin) raw.winLoss = PARTS.winLoss[1];
  // Drawdown as % of the peak balance, or of total gains when no starting balance is set.
  const gains = trades.filter((x) => x.closeTime && x.netPnl > 0).reduce((a, x) => a + x.netPnl, 0);
  if (s.maxDrawdownPct != null) raw.drawdown = s.maxDrawdownPct;
  else if (gains > 0) raw.drawdown = Math.min(100, (s.maxDrawdown / gains) * 100);
  if (s.winningDays != null) raw.consistency = s.winningDays;
  const rules = trades.map((x) => rulesFollowed(x, pbs)).filter((x): x is number => x != null);
  if (rules.length) raw.rules = rules.reduce((a, b) => a + b, 0) / rules.length;

  const parts = (Object.keys(raw) as ScorePart[]).map((part) => {
    const [weak, strong] = PARTS[part];
    return { part, value: Math.round(raw[part]! * 100) / 100, score: Math.round(lerp(raw[part]!, weak, strong)) };
  });
  const weight = parts.reduce((a, p) => a + PARTS[p.part][2], 0);
  const total = Math.round(parts.reduce((a, p) => a + p.score * PARTS[p.part][2], 0) / weight);
  return { total, parts };
}

/** The two weakest parts scoring under 70: what to work on first. */
export const tips = (score: Score) => [...score.parts].filter((p) => p.score < 70).sort((a, b) => a.score - b.score).slice(0, 2);

/** Score per month (YYYY-MM) from the trades closed that month; months with too few trades are skipped. */
export function scoreTrend(trades: Trade[], playbooks: Playbook[], zone?: string): { month: string; score: number }[] {
  const months = new Map<string, Trade[]>();
  for (const tr of trades) if (tr.closeTime) months.set(tradeDay(tr, zone).slice(0, 7), [...(months.get(tradeDay(tr, zone).slice(0, 7)) ?? []), tr]);
  return [...months.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, list]) => ({ month, s: abayScore(list, 0, playbooks, zone) }))
    .filter((x): x is { month: string; s: Score } => x.s != null)
    .map((x) => ({ month: x.month, score: x.s.total }));
}
