// Trade filters (F-7.2, F-7.3). One filter object is applied in the UI to the loaded trades, so the
// dashboard, calendar, trade list and daily pages all show the same set.
import type { Account, AccountKind, Playbook, Result, Side, Trade } from "./api";
import { currencyDecimals, utcToInput } from "./format";

export type Session = "asia" | "london" | "newyork";

/** Session hours in UTC [from, to). Asia wraps past midnight. Sessions overlap, so a trade can
 *  belong to two. (Editable sessions come with the settings work in phase 9.) */
export const SESSIONS: Record<Session, [number, number]> = {
  asia: [23, 8],
  london: [7, 16],
  newyork: [12, 21],
};

export function sessionsOf(iso: string): Session[] {
  const h = new Date(iso).getUTCHours();
  return (Object.keys(SESSIONS) as Session[]).filter((s) => {
    const [a, b] = SESSIONS[s];
    return a < b ? h >= a && h < b : h >= a || h < b;
  });
}

export interface TradeFilterSpec {
  symbols: string[];
  side: Side | null;
  results: Result[];
  sessions: Session[];
  /** 1 = Monday … 7 = Sunday, in the journal's zone. */
  weekdays: number[];
  /** Open hour in the journal's zone, inclusive. */
  hourFrom: number | null;
  hourTo: number | null;
  /** Minutes. */
  durationMin: number | null;
  durationMax: number | null;
  volumeMin: number | null;
  volumeMax: number | null;
  /** Net P&L in whole currency units (e.g. dollars). */
  pnlMin: number | null;
  pnlMax: number | null;
  rMin: number | null;
  rMax: number | null;
  /** YYYY-MM-DD in the journal's zone, inclusive. */
  dateFrom: string | null;
  dateTo: string | null;
  /** Trade has at least one of these tags. */
  tagsAny: string[];
  /** Trade has none of these tags. */
  tagsNone: string[];
  /** Playbook ids; "none" = no playbook. */
  playbooks: string[];
  grades: string[];
  ratingMin: number | null;
  sources: Trade["source"][];
  accountKinds: AccountKind[];
  hasNotes: boolean | null;
  hasStop: boolean | null;
  /** Minimum % of playbook rules ticked (trades without a playbook don't match). */
  rulesMin: number | null;
  /** Open trades are hidden unless this is on. */
  includeOpen: boolean;
}

export const EMPTY_FILTER: TradeFilterSpec = {
  symbols: [],
  side: null,
  results: [],
  sessions: [],
  weekdays: [],
  hourFrom: null,
  hourTo: null,
  durationMin: null,
  durationMax: null,
  volumeMin: null,
  volumeMax: null,
  pnlMin: null,
  pnlMax: null,
  rMin: null,
  rMax: null,
  dateFrom: null,
  dateTo: null,
  tagsAny: [],
  tagsNone: [],
  playbooks: [],
  grades: [],
  ratingMin: null,
  sources: [],
  accountKinds: [],
  hasNotes: null,
  hasStop: null,
  rulesMin: null,
  includeOpen: true,
};

/** Fills gaps in a saved filter (older saves may lack newer fields). */
export const normalizeFilter = (f: Partial<TradeFilterSpec> | null | undefined): TradeFilterSpec => ({ ...EMPTY_FILTER, ...(f ?? {}) });

/** How many conditions are switched on (for the "Filters (3)" button). */
export function activeCount(f: TradeFilterSpec): number {
  let n = 0;
  for (const [k, v] of Object.entries(f) as [keyof TradeFilterSpec, unknown][]) {
    if (k === "includeOpen") n += v ? 0 : 1;
    else if (Array.isArray(v)) n += v.length ? 1 : 0;
    else n += v != null ? 1 : 0;
  }
  return n;
}

/** Percent of the playbook's rules this trade ticked, or null without a playbook. */
export function rulesFollowed(tr: Trade, playbooks: Map<string, Playbook>): number | null {
  const pb = tr.playbookId ? playbooks.get(tr.playbookId) : undefined;
  if (!pb || !pb.rules.length) return null;
  return Math.round((tr.rulesChecked.filter((i) => i < pb.rules.length).length / pb.rules.length) * 100);
}

const inRange = (v: number, lo: number | null, hi: number | null) => (lo == null || v >= lo) && (hi == null || v <= hi);

export function applyFilter(trades: Trade[], f: TradeFilterSpec, ctx: { zone?: string; accounts: Account[]; playbooks: Playbook[] }): Trade[] {
  if (activeCount(f) === 0) return trades;
  const acc = new Map(ctx.accounts.map((a) => [a.id, a]));
  const pbs = new Map(ctx.playbooks.filter((p) => p.id).map((p) => [p.id!, p]));
  const symbols = new Set(f.symbols.map((s) => s.toUpperCase()));

  return trades.filter((tr) => {
    const a = acc.get(tr.accountId);
    if (!f.includeOpen && !tr.closeTime) return false;
    if (symbols.size && !symbols.has(tr.symbol.toUpperCase())) return false;
    if (f.side && tr.side !== f.side) return false;
    if (f.results.length && !f.results.includes(tr.result)) return false;
    if (f.sessions.length && !sessionsOf(tr.openTime).some((s) => f.sessions.includes(s))) return false;

    const local = utcToInput(tr.openTime, ctx.zone); // "YYYY-MM-DDTHH:mm"
    const date = local.slice(0, 10);
    if (f.dateFrom && date < f.dateFrom) return false;
    if (f.dateTo && date > f.dateTo) return false;
    if (f.weekdays.length) {
      const wd = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
      if (!f.weekdays.includes(wd)) return false;
    }
    if (!inRange(Number(local.slice(11, 13)), f.hourFrom, f.hourTo)) return false;

    if (f.durationMin != null || f.durationMax != null) {
      if (!tr.closeTime) return false;
      const mins = (Date.parse(tr.closeTime) - Date.parse(tr.openTime)) / 60000;
      if (!inRange(mins, f.durationMin, f.durationMax)) return false;
    }
    if (!inRange(Number(tr.volume), f.volumeMin, f.volumeMax)) return false;
    if (f.pnlMin != null || f.pnlMax != null) {
      const major = tr.netPnl / 10 ** currencyDecimals(a?.currency ?? "USD");
      if (!inRange(major, f.pnlMin, f.pnlMax)) return false;
    }
    if (f.rMin != null || f.rMax != null) {
      if (tr.rMultiple == null || !inRange(tr.rMultiple, f.rMin, f.rMax)) return false;
    }
    if (f.tagsAny.length && !tr.tagIds.some((id) => f.tagsAny.includes(id))) return false;
    if (f.tagsNone.length && tr.tagIds.some((id) => f.tagsNone.includes(id))) return false;
    if (f.playbooks.length && !f.playbooks.includes(tr.playbookId ?? "none")) return false;
    if (f.grades.length && !f.grades.includes(tr.grade)) return false;
    if (f.ratingMin != null && (tr.rating ?? 0) < f.ratingMin) return false;
    if (f.sources.length && !f.sources.includes(tr.source)) return false;
    if (f.accountKinds.length && (!a || !f.accountKinds.includes(a.kind))) return false;
    if (f.hasNotes != null && !!tr.notes.trim() !== f.hasNotes) return false;
    if (f.hasStop != null && !!tr.stop !== f.hasStop) return false;
    if (f.rulesMin != null) {
      const p = rulesFollowed(tr, pbs);
      if (p == null || p < f.rulesMin) return false;
    }
    return true;
  });
}
