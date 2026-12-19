// A challenge that follows a trading account. Closed trades of the chosen pairs fill the rows by
// themselves: positions of the same pair and direction opened within 5 minutes are one trade
// (one row), done when all of them are closed. Rules are checked per row; a trade that breaks one
// still counts in the balance but is flagged. Pure: no loading or saving here.
import type { Side, Trade } from "./api";
import { planRow, r2, type Challenge, type RowCalc } from "./challenge";
import { moneyPerPoint } from "./excursion";
import { sessionsOf, type Session } from "./filters";
import { currencyDecimals, utcToInput } from "./format";
import { tradeDay } from "./stats";

export const GROUP_MS = 5 * 60_000;

export interface ChallengeLink {
  accountId: string;
  /** Pairs without the broker's suffix, e.g. ["XAUUSD"]. */
  symbols: string[];
  /** First day that counts (YYYY-MM-DD, journal time zone). */
  from: string;
}

/** Every rule is optional; null / empty = not used. */
export interface ChallengeRules {
  grades: string[];
  sessions: Session[];
  /** Percent of the balance. */
  maxRiskPct: number | null;
  maxPerDay: number | null;
  needStop: boolean;
  dailyLoss: { value: number; unit: "money" | "pct" } | null;
}
export const NO_RULES: ChallengeRules = { grades: [], sessions: [], maxRiskPct: null, maxPerDay: null, needStop: false, dailyLoss: null };
export const hasRules = (r: ChallengeRules) => r.grades.length > 0 || r.sessions.length > 0 || r.maxRiskPct != null || r.maxPerDay != null || r.needStop || r.dailyLoss != null;

/** Rules change from a moment on: trades opened before it keep the rules they were taken under. */
export interface RuleVersion {
  since: string;
  rules: ChallengeRules;
}
export function rulesAt(versions: RuleVersion[] | undefined, openTime: string): ChallengeRules {
  const at = Date.parse(openTime);
  let found = versions?.[0]?.rules ?? NO_RULES;
  for (const v of versions ?? []) if (Date.parse(v.since) <= at) found = v.rules;
  return found;
}

// ---------- pairs ----------

const CODES = new Set("USD EUR GBP JPY CHF AUD NZD CAD XAU XAG XPT XPD BTC ETH LTC XRP SOL BCH SGD HKD NOK SEK DKK PLN TRY ZAR MXN CNH CZK HUF THB".split(" "));
const SAME: Record<string, string> = { GOLD: "XAUUSD", SILVER: "XAGUSD" };

/** The pair without a broker's suffix: "XAUUSDz", "XAUUSD.r", "GOLD" -> "XAUUSD"; "US30m" -> "US30". */
export function baseSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (CODES.has(s.slice(0, 3)) && CODES.has(s.slice(3, 6))) return s.slice(0, 6);
  const plain = s.split(/[.#_-]/)[0] || s;
  const index = /^([A-Z]+\d+)[A-Z]?$/.exec(plain);
  const name = index ? index[1] : plain;
  return SAME[name] ?? name;
}

// ---------- grouping ----------

export interface Group {
  /** The first position's id; stays the same while the group grows. */
  key: string;
  symbol: string;
  side: Side;
  trades: Trade[];
  openTime: string;
  /** Last close; null while any position is open. */
  closeTime: string | null;
  /** Net result of all positions, account currency. */
  net: number;
  grade: string;
  day: string;
}

export function groupTrades(trades: Trade[], currency: string, zone?: string): Group[] {
  const unit = 10 ** currencyDecimals(currency);
  const sorted = [...trades].sort((a, b) => Date.parse(a.openTime) - Date.parse(b.openTime) || a.id.localeCompare(b.id));
  const lists: Trade[][] = [];
  const latest = new Map<string, Trade[]>();
  for (const tr of sorted) {
    const k = `${baseSymbol(tr.symbol)}|${tr.side}`;
    const g = latest.get(k);
    if (g && Date.parse(tr.openTime) - Date.parse(g[0].openTime) <= GROUP_MS) g.push(tr);
    else {
      const fresh = [tr];
      latest.set(k, fresh);
      lists.push(fresh);
    }
  }
  return lists.map((list) => {
    const open = list.some((x) => !x.closeTime);
    const closes = list.map((x) => x.closeTime).filter((x): x is string => !!x);
    return {
      key: list[0].id,
      symbol: baseSymbol(list[0].symbol),
      side: list[0].side,
      trades: list,
      openTime: list[0].openTime,
      closeTime: open ? null : closes.reduce((a, b) => (Date.parse(a) >= Date.parse(b) ? a : b)),
      net: r2(list.reduce((s, x) => s + x.netPnl, 0) / unit),
      grade: list.find((x) => x.grade.trim())?.grade.trim() ?? "",
      day: tradeDay(list[0], zone),
    };
  });
}

/** The challenge's trades in row order (closed ones by close time, then the running ones), and how
 *  many trades on the account were in other pairs. */
export function linkedGroups(all: Trade[], link: ChallengeLink, currency: string, zone?: string): { groups: Group[]; outside: number } {
  const since = all.filter((tr) => tr.accountId === link.accountId && utcToInput(tr.openTime, zone).slice(0, 10) >= link.from);
  const wanted = new Set(link.symbols.map(baseSymbol));
  const mine = since.filter((tr) => wanted.has(baseSymbol(tr.symbol)));
  const rest = since.filter((tr) => !wanted.has(baseSymbol(tr.symbol)));
  const groups = groupTrades(mine, currency, zone).sort((a, b) => {
    if (a.closeTime && b.closeTime) return Date.parse(a.closeTime) - Date.parse(b.closeTime);
    if (a.closeTime || b.closeTime) return a.closeTime ? -1 : 1;
    return Date.parse(a.openTime) - Date.parse(b.openTime);
  });
  return { groups, outside: groupTrades(rest, currency, zone).length };
}

// ---------- rules ----------

export type Broken =
  | { rule: "grade"; grade: string }
  | { rule: "session" }
  | { rule: "risk"; pct: number; max: number }
  | { rule: "perDay"; n: number; max: number }
  | { rule: "stop" }
  | { rule: "dailyLoss" };
export interface Verdict {
  status: "none" | "ok" | "broken" | "grade";
  broken: Broken[];
}

/** Money at risk at the stop, account currency; null when it can't be worked out. */
function riskAtStop(tr: Trade, unit: number): number | null {
  const perPoint = moneyPerPoint(tr);
  if (tr.stop == null || perPoint == null) return null;
  const dist = (Number(tr.entry) - Number(tr.stop)) * (tr.side === "buy" ? 1 : -1);
  return Number.isFinite(dist) ? Math.max(0, (dist * Math.abs(perPoint)) / unit) : null;
}

/** Slippage and costs can push a correct trade slightly past the limit. */
const RISK_SLACK = 1.05;

export function checkRules(g: Group, all: Group[], rules: ChallengeRules, balance: number, start: number, currency: string, zone?: string): Verdict {
  if (!hasRules(rules)) return { status: "none", broken: [] };
  const unit = 10 ** currencyDecimals(currency);
  const broken: Broken[] = [];
  const opened = Date.parse(g.openTime);
  const day = (iso: string) => utcToInput(iso, zone).slice(0, 10);
  const today = day(g.openTime);

  if (rules.grades.length && g.grade && !rules.grades.some((x) => x.trim().toUpperCase() === g.grade.toUpperCase())) broken.push({ rule: "grade", grade: g.grade });
  if (rules.sessions.length && !sessionsOf(g.openTime).some((s) => rules.sessions.includes(s))) broken.push({ rule: "session" });
  if (rules.needStop && g.trades.some((tr) => tr.stop == null)) broken.push({ rule: "stop" });

  if (rules.maxRiskPct != null && balance > 0) {
    // MT5 keeps only the last stop, so a stop moved to breakeven hides the first risk: a loss
    // bigger than the limit counts too.
    const planned = g.trades.reduce((s, tr) => s + (riskAtStop(tr, unit) ?? 0), 0);
    const lost = g.closeTime ? Math.max(0, -g.net) : 0;
    const pct = (Math.max(planned, lost) / balance) * 100;
    if (pct > rules.maxRiskPct * RISK_SLACK) broken.push({ rule: "risk", pct: Math.round(pct * 10) / 10, max: rules.maxRiskPct });
  }

  if (rules.maxPerDay != null) {
    const before = all.filter((x) => x !== g && day(x.openTime) === today && (Date.parse(x.openTime) < opened || (Date.parse(x.openTime) === opened && x.key < g.key))).length;
    if (before + 1 > rules.maxPerDay) broken.push({ rule: "perDay", n: before + 1, max: rules.maxPerDay });
  }

  if (rules.dailyLoss) {
    const closed = all.flatMap((x) => x.trades).filter((tr) => tr.closeTime);
    const dayStart = start + closed.filter((tr) => day(tr.closeTime!) < today).reduce((s, tr) => s + tr.netPnl / unit, 0);
    const limit = rules.dailyLoss.unit === "pct" ? (dayStart * rules.dailyLoss.value) / 100 : rules.dailyLoss.value;
    const before = closed.filter((tr) => day(tr.closeTime!) === today && Date.parse(tr.closeTime!) <= opened).sort((a, b) => Date.parse(a.closeTime!) - Date.parse(b.closeTime!));
    let run = 0;
    let hit = false;
    for (const tr of before) {
      run += tr.netPnl / unit;
      if (run <= -limit + 1e-9) hit = true; // once reached, the day is over even if later trades win
    }
    if (hit && limit > 0) broken.push({ rule: "dailyLoss" });
  }

  if (broken.length) return { status: "broken", broken };
  return { status: rules.grades.length && !g.grade ? "grade" : "ok", broken };
}

// ---------- rows ----------

export interface LinkedEdit {
  /** Typed result; null / missing = the account's result. */
  profit?: number | null;
  extra?: Record<string, string>;
}
/** The positions in TP order: nearest target first, then those without a target by close time. */
export function byTarget(trades: Trade[]): Trade[] {
  const distance = (tr: Trade) => (tr.target == null ? Infinity : Math.abs(Number(tr.target) - Number(tr.entry)));
  const closed = (tr: Trade) => (tr.closeTime ? Date.parse(tr.closeTime) : Infinity);
  return [...trades].sort((a, b) => {
    const x = distance(a);
    const y = distance(b);
    if (x !== y) return x - y;
    const p = closed(a);
    const q = closed(b);
    return p === q ? a.id.localeCompare(b.id) : p - q;
  });
}

export interface LinkedRow extends RowCalc {
  /** "done": all positions closed; "open": still running; "plan": no trade yet. */
  state: "done" | "open" | "plan";
  group: Group | null;
  edited: boolean;
  verdict: Verdict;
}

/** Rows of a linked challenge: its trades first, then planned rows up to the number asked for. */
export function linkedRows(c: Challenge, groups: Group[], currency: string, zone?: string): LinkedRow[] {
  const out: LinkedRow[] = [];
  let bal = c.start;
  const count = Math.max(groups.length, c.rows.length);
  for (let i = 0; i < count; i++) {
    const g = groups[i] ?? null;
    const edit = g ? c.edits?.[g.key] : undefined;
    const edited = edit?.profit != null;
    const state = !g ? "plan" : g.closeTime ? "done" : "open";
    const profit = g && state === "done" ? (edited ? r2(edit!.profit!) : g.net) : null;
    const row = planRow(c, i, bal, c.sl, profit);
    const verdict: Verdict = g ? checkRules(g, groups, rulesAt(c.rules, g.openTime), bal, c.start, currency, zone) : { status: "none", broken: [] };
    out.push({ ...row, state, group: g, edited, verdict });
    bal = row.end;
  }
  return out;
}

/** How well the rules were kept, over finished trades. */
export function discipline(rows: LinkedRow[]) {
  const done = rows.filter((r) => r.state === "done" && r.verdict.status !== "none");
  const broken = done.filter((r) => r.verdict.status === "broken");
  return {
    checked: done.length,
    ok: done.filter((r) => r.verdict.status === "ok").length,
    broken: broken.length,
    ungraded: done.filter((r) => r.verdict.status === "grade").length,
    /** Result of the trades that broke a rule. */
    brokenNet: r2(broken.reduce((s, r) => s + (r.profit ?? 0), 0)),
  };
}
