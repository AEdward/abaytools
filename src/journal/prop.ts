// Prop firm meters (F-9.2): how much of each limit is used, with warnings at 70% and 90%.
import type { Account, PropRules, Trade } from "./api";
import { currencyDecimals } from "./format";
import { dailyTotals, equityCurve } from "./stats";

export type Level = "ok" | "warn" | "danger" | "broken" | "done";

export interface Meter {
  rule: "dailyLoss" | "maxDrawdown" | "profitTarget" | "minDays" | "consistency";
  /** 0-100+ of the limit used (or of the target reached). */
  pct: number;
  /** Shown values, already in minor units / days / %. */
  used: number;
  limit: number;
  level: Level;
  /** For loss rules: the limit was hit at some point in the past. */
  everBroken: boolean;
}

const toMinor = (s: string | null, cur: string) => (s == null || s.trim() === "" ? null : Math.round(Number(s) * 10 ** currencyDecimals(cur)));

const lossLevel = (pct: number, ever: boolean): Level => (ever || pct >= 100 ? "broken" : pct >= 90 ? "danger" : pct >= 70 ? "warn" : "ok");

/** Ready-made rule sets, as % of the starting balance. */
export const PRESETS: { id: string; target: number | null; daily: number | null; max: number; mode: "fixed" | "trailing"; minDays: number | null; consistency: number | null }[] = [
  { id: "twoStep", target: 10, daily: 5, max: 10, mode: "fixed", minDays: 4, consistency: null },
  { id: "oneStep", target: 10, daily: 4, max: 6, mode: "trailing", minDays: null, consistency: 50 },
  { id: "funded", target: null, daily: 5, max: 10, mode: "fixed", minDays: null, consistency: null },
];

export function presetRules(id: string, account: Account): PropRules | null {
  const p = PRESETS.find((x) => x.id === id);
  if (!p || account.startingBalance <= 0) return null;
  const d = currencyDecimals(account.currency);
  const amt = (pct: number | null) => (pct == null ? null : ((account.startingBalance * pct) / 100 / 10 ** d).toFixed(d));
  return { preset: id, dailyLoss: amt(p.daily), maxDrawdown: amt(p.max), drawdownMode: p.mode, profitTarget: amt(p.target), minDays: p.minDays, consistencyPct: p.consistency };
}

export function propMeters(rules: PropRules, account: Account, trades: Trade[], today: string, zone?: string): Meter[] {
  const cur = account.currency;
  const mine = trades.filter((x) => x.accountId === account.id);
  const days = dailyTotals(mine, zone);
  const curve = equityCurve(mine, account.startingBalance);
  const balance = curve[curve.length - 1].balance;
  const net = balance - account.startingBalance;
  const out: Meter[] = [];

  const daily = toMinor(rules.dailyLoss, cur);
  if (daily) {
    const todayNet = days.find((d) => d.date === today)?.net ?? 0;
    const used = Math.max(0, -todayNet);
    const pct = (used / daily) * 100;
    const ever = days.some((d) => -d.net >= daily);
    out.push({ rule: "dailyLoss", pct, used, limit: daily, level: lossLevel(pct, ever), everBroken: ever });
  }

  const maxDd = toMinor(rules.maxDrawdown, cur);
  if (maxDd) {
    let used: number;
    let ever: boolean;
    if (rules.drawdownMode === "trailing") {
      used = -curve[curve.length - 1].drawdown;
      ever = curve.some((p) => -p.drawdown >= maxDd);
    } else {
      used = Math.max(0, account.startingBalance - balance);
      ever = curve.some((p) => account.startingBalance - p.balance >= maxDd);
    }
    const pct = (used / maxDd) * 100;
    out.push({ rule: "maxDrawdown", pct, used, limit: maxDd, level: lossLevel(pct, ever), everBroken: ever });
  }

  const target = toMinor(rules.profitTarget, cur);
  if (target) {
    const pct = (Math.max(0, net) / target) * 100;
    out.push({ rule: "profitTarget", pct, used: net, limit: target, level: pct >= 100 ? "done" : "ok", everBroken: false });
  }

  if (rules.minDays) {
    const pct = (days.length / rules.minDays) * 100;
    out.push({ rule: "minDays", pct, used: days.length, limit: rules.minDays, level: pct >= 100 ? "done" : "ok", everBroken: false });
  }

  if (rules.consistencyPct) {
    const best = Math.max(0, ...days.map((d) => d.net));
    const share = net > 0 ? (best / net) * 100 : 0;
    const pct = (share / rules.consistencyPct) * 100;
    // Not a hard breach: it only blocks a payout until more profit is made on other days.
    out.push({ rule: "consistency", pct, used: Math.round(share * 10) / 10, limit: rules.consistencyPct, level: pct > 100 ? "danger" : pct >= 70 ? "warn" : "ok", everBroken: false });
  }
  return out;
}
