// Reports (F-8): breakdowns of trades by one dimension, winners vs losers, and CSV export.
import type { Account, Playbook, Tag, Trade } from "./api";
import { sessionsOf } from "./filters";
import { minorToInput, utcToInput } from "./format";
import { computeStats, type Stats } from "./stats";

export type Dimension = "symbol" | "side" | "weekday" | "hour" | "session" | "duration" | "month" | "setup" | "grade" | "tag" | "mistake" | "rating";
export const DIMENSIONS: Dimension[] = ["symbol", "side", "weekday", "hour", "session", "duration", "month", "setup", "grade", "tag", "mistake", "rating"];

export interface Ctx {
  zone?: string;
  playbooks: Playbook[];
  tags: Tag[];
  /** Words for labels that need translating. */
  words: { weekdays: string[]; buy: string; sell: string; none: string; open: string; sessions: Record<string, string> };
}

const DURATIONS: [number, string][] = [
  [5, "< 5m"],
  [15, "5–15m"],
  [60, "15–60m"],
  [240, "1–4h"],
  [1440, "4–24h"],
  [Infinity, "> 1d"],
];

/** Group keys for one trade; [sortKey, label] pairs. A trade can fall into several (tags, sessions). */
function keysOf(tr: Trade, dim: Dimension, c: Ctx): [string, string][] {
  const local = utcToInput(tr.openTime, c.zone);
  switch (dim) {
    case "symbol":
      return [[tr.symbol, tr.symbol]];
    case "side":
      return [[tr.side, c.words[tr.side]]];
    case "weekday": {
      const wd = (new Date(`${local.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7;
      return [[String(wd), c.words.weekdays[wd]]];
    }
    case "hour":
      return [[local.slice(11, 13), `${local.slice(11, 13)}:00`]];
    case "session": {
      const s = sessionsOf(tr.openTime);
      return s.length ? s.map((x) => [x, c.words.sessions[x]] as [string, string]) : [["zz", c.words.none]];
    }
    case "duration": {
      if (!tr.closeTime) return [["9", c.words.open]];
      const mins = (Date.parse(tr.closeTime) - Date.parse(tr.openTime)) / 60000;
      const i = DURATIONS.findIndex(([max]) => mins < max);
      return [[String(i), DURATIONS[i][1]]];
    }
    case "month":
      return [[local.slice(0, 7), local.slice(0, 7)]];
    case "setup": {
      const pb = c.playbooks.find((p) => p.id === tr.playbookId);
      const name = pb?.name ?? tr.setup;
      return name ? [[name.toLowerCase(), name]] : [["~", c.words.none]];
    }
    case "grade":
      return tr.grade ? [[tr.grade, tr.grade]] : [["~", c.words.none]];
    case "rating":
      return tr.rating ? [[String(6 - tr.rating), "★".repeat(tr.rating)]] : [["9", c.words.none]];
    case "tag":
    case "mistake": {
      const kind = dim === "tag" ? "custom" : "mistake";
      const mine = c.tags.filter((g) => g.kind === kind && g.id && tr.tagIds.includes(g.id));
      return mine.length ? mine.map((g) => [g.name.toLowerCase(), g.name] as [string, string]) : [["~", c.words.none]];
    }
  }
}

export interface Row {
  key: string;
  label: string;
  trades: Trade[];
  stats: Stats;
}

export function breakdown(trades: Trade[], dim: Dimension, c: Ctx): Row[] {
  const groups = new Map<string, { label: string; trades: Trade[] }>();
  for (const tr of trades) {
    for (const [key, label] of keysOf(tr, dim, c)) {
      const g = groups.get(key) ?? { label, trades: [] };
      g.trades.push(tr);
      groups.set(key, g);
    }
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([key, g]) => ({ key, label: g.label, trades: g.trades, stats: computeStats(g.trades, 0, c.zone) }));
}

export interface SideSummary {
  count: number;
  avgNet: number;
  avgR: number | null;
  /** Minutes. */
  avgDuration: number | null;
  avgVolume: number | null;
  avgRating: number | null;
  withStopPct: number | null;
  topSymbol: string | null;
  avgRules: number | null;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const round = (v: number | null, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

function summarize(list: Trade[], playbooks: Playbook[]): SideSummary {
  const sym = new Map<string, number>();
  list.forEach((x) => sym.set(x.symbol, (sym.get(x.symbol) ?? 0) + 1));
  const pbs = new Map(playbooks.filter((p) => p.id).map((p) => [p.id!, p]));
  const rules = list
    .map((x) => {
      const p = x.playbookId ? pbs.get(x.playbookId) : undefined;
      return p?.rules.length ? (x.rulesChecked.length / p.rules.length) * 100 : null;
    })
    .filter((v): v is number => v != null);
  return {
    count: list.length,
    avgNet: Math.round(avg(list.map((x) => x.netPnl)) ?? 0),
    avgR: round(avg(list.filter((x) => x.rMultiple != null).map((x) => x.rMultiple!))),
    avgDuration: round(avg(list.filter((x) => x.closeTime).map((x) => (Date.parse(x.closeTime!) - Date.parse(x.openTime)) / 60000)), 0),
    avgVolume: round(avg(list.map((x) => Number(x.volume)).filter((v) => Number.isFinite(v)))),
    avgRating: round(avg(list.filter((x) => x.rating).map((x) => x.rating!)), 1),
    withStopPct: list.length ? Math.round((list.filter((x) => x.stop).length / list.length) * 100) : null,
    topSymbol: [...sym.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    avgRules: round(avg(rules), 0),
  };
}

export function winnersVsLosers(trades: Trade[], playbooks: Playbook[]) {
  return { winners: summarize(trades.filter((x) => x.result === "win"), playbooks), losers: summarize(trades.filter((x) => x.result === "loss"), playbooks) };
}

/** RFC 4180 quoting; cells starting with = + - @ are prefixed so spreadsheets don't run them. */
export function csvCell(v: string | number | null | undefined): string {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCsv = (rows: (string | number | null | undefined)[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

export function tradesCsv(trades: Trade[], accounts: Account[], c: Ctx): string {
  const acc = new Map(accounts.map((a) => [a.id, a]));
  const tagName = new Map(c.tags.map((g) => [g.id, g.name]));
  const head = ["Account", "Symbol", "Side", "Open", "Close", "Entry", "Exit", "Volume", "Stop", "Target", "Gross", "Commission", "Swap", "Fees", "Net", "Currency", "Result", "R", "Setup", "Grade", "Rating", "Tags", "Notes"];
  const rows = trades.map((x) => {
    const a = acc.get(x.accountId);
    const cur = a?.currency ?? "USD";
    return [
      a?.name ?? "", x.symbol, x.side, utcToInput(x.openTime, c.zone).replace("T", " "), x.closeTime ? utcToInput(x.closeTime, c.zone).replace("T", " ") : "",
      x.entry, x.exit, x.volume, x.stop, x.target,
      minorToInput(x.grossPnl, cur), minorToInput(x.commission, cur), minorToInput(x.swap, cur), minorToInput(x.fees, cur), minorToInput(x.netPnl, cur), cur,
      x.result, x.rMultiple, x.setup, x.grade, x.rating, x.tagIds.map((id) => tagName.get(id) ?? "").filter(Boolean).join("; "), x.notes,
    ];
  });
  return toCsv([head, ...rows]);
}
