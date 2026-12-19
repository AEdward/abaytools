// "What if" insights (plain sentences about where the money comes from and goes). Pure: groups
// closed trades with the report breakdown and picks the findings worth the most money.
import type { Trade } from "./api";
import { breakdown, type Ctx, type Dimension } from "./reports";

export const INSIGHT_DIMS: Dimension[] = ["setup", "session", "hour", "weekday", "symbol", "side"];
const MIN_TRADES = 10; // fewer closed trades and patterns are noise
const MIN_GROUP = 3;

export type Insight =
  /** Only trading the best one or two groups would have made `ifOnly` instead of `total`. */
  | { kind: "focus"; dim: Dimension; labels: string[]; share: number; ifOnly: number; total: number; rest: number; trades: number; impact: number }
  /** A group that lost money overall. */
  | { kind: "leak"; dim: Dimension; label: string; net: number; trades: number; impact: number }
  /** Money lost on trades tagged with a mistake. */
  | { kind: "mistakes"; net: number; trades: number; impact: number };

export function insights(all: Trade[], c: Ctx, max = 8): Insight[] {
  const trades = all.filter((t) => t.closeTime);
  if (trades.length < MIN_TRADES) return [];
  const total = trades.reduce((s, t) => s + t.netPnl, 0);
  const out: Insight[] = [];
  for (const dim of INSIGHT_DIMS) {
    const rows = breakdown(trades, dim, c).filter((r) => r.stats.total >= MIN_GROUP && r.label !== c.words.none);
    if (rows.length < 2) continue;
    const best = [...rows].sort((a, b) => b.stats.net - a.stats.net);
    const top = best.slice(0, 2).filter((r) => r.stats.net > 0);
    // Sessions overlap, so a trade can sit in two groups; sum unique trades.
    const ids = new Set(top.flatMap((r) => r.trades.map((t) => t.id)));
    const ifOnly = trades.filter((t) => ids.has(t.id)).reduce((s, t) => s + t.netPnl, 0);
    if (top.length && ifOnly > total && ifOnly > 0) {
      out.push({
        kind: "focus",
        dim,
        labels: top.map((r) => r.label),
        share: total > 0 ? Math.round((ifOnly / total) * 100) : 0,
        ifOnly,
        total,
        rest: total - ifOnly,
        trades: ids.size,
        impact: ifOnly - total,
      });
    }
    const worst = best[best.length - 1];
    if (worst.stats.net < 0) out.push({ kind: "leak", dim, label: worst.label, net: worst.stats.net, trades: worst.stats.total, impact: -worst.stats.net });
  }
  const mistakeIds = new Set(c.tags.filter((g) => g.kind === "mistake" && g.id).map((g) => g.id as string));
  const withMistake = trades.filter((t) => t.tagIds.some((id) => mistakeIds.has(id)));
  const mistakeNet = withMistake.reduce((s, t) => s + t.netPnl, 0);
  if (withMistake.length && mistakeNet < 0) out.push({ kind: "mistakes", net: mistakeNet, trades: withMistake.length, impact: -mistakeNet });
  return out.sort((a, b) => b.impact - a.impact).slice(0, max);
}
