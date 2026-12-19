import { describe, expect, it } from "vitest";
import type { Trade } from "./api";
import { newChallenge, summary, type Challenge } from "./challenge";
import { NO_RULES, baseSymbol, byTarget, discipline, linkedGroups, linkedRows, rulesAt, type ChallengeRules } from "./challengeLink";

let n = 0;
/** A closed gold buy: opened at `open`, closed at `close` (UTC, December 2026), `net` dollars. */
const tr = (open: string, close: string | null, net: number, extra: Partial<Trade> = {}): Trade => ({
  id: `t${String(n++).padStart(3, "0")}`, accountId: "a", symbol: "XAUUSDZ", side: "buy", openTime: `2026-12-${open}:00Z`, closeTime: close && `2026-12-${close}:00Z`,
  entry: "2000", exit: "2010", volume: "1", stop: "1990", target: null, grossPnl: net * 100, commission: 0, swap: 0, fees: 0, netPnl: net * 100,
  result: net > 0 ? "win" : net < 0 ? "loss" : "be", rMultiple: null, notes: "", source: "mt5", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: null, mfe: null, ...extra,
});
const link = { accountId: "a", symbols: ["XAUUSD"], from: "2026-12-01" };
const challenge = (rules: Partial<ChallengeRules> = {}, extra: Partial<Challenge> = {}): Challenge => ({
  ...newChallenge(), start: 1000, link, rows: [], rules: [{ since: "1970-01-01T00:00:00Z", rules: { ...NO_RULES, ...rules } }], ...extra,
});
const rowsOf = (c: Challenge, trades: Trade[]) => linkedRows(c, linkedGroups(trades, c.link!, "USD", "UTC").groups, "USD", "UTC");
const brokenRules = (c: Challenge, trades: Trade[]) => rowsOf(c, trades).map((r) => r.verdict.broken.map((b) => b.rule));

describe("linked challenge", () => {
  it("knows a pair by any broker's name", () => {
    expect(["XAUUSDz", "XAUUSD.r", "gold", "EURUSDm", "US30Z", "US500", "US50", "BTCUSDz"].map(baseSymbol)).toEqual(["XAUUSD", "XAUUSD", "XAUUSD", "EURUSD", "US30", "US500", "US50", "BTCUSD"]);
  });

  it("makes one row of four positions opened within 5 minutes", () => {
    const { groups } = linkedGroups([tr("02T09:00", "02T10:00", 10), tr("02T09:01", "02T10:30", 20), tr("02T09:03", "02T11:00", -5), tr("02T09:05", "02T09:30", 15), tr("02T09:06", "02T12:00", 1), tr("02T09:02", "02T10:00", 7, { side: "sell" })], link, "USD", "UTC");
    expect(groups.map((g) => [g.trades.length, g.net])).toEqual([[1, 7], [4, 40], [1, 1]]);
  });

  it("counts only the chosen pairs, account and dates, and says what it left out", () => {
    const r = linkedGroups([tr("02T09:00", "02T10:00", 10), tr("02T09:00", "02T10:00", 10, { symbol: "EURUSD" }), tr("02T09:00", "02T10:00", 10, { accountId: "b" })], { ...link, from: "2026-12-02" }, "USD", "UTC");
    expect([r.groups.length, r.outside]).toEqual([1, 1]);
    expect(linkedGroups([tr("01T09:00", "02T10:00", 10)], { ...link, from: "2026-12-02" }, "USD", "UTC").groups).toEqual([]);
  });

  it("a row is done only when every position is closed", () => {
    const c = challenge({}, { rows: newChallenge().rows.slice(0, 3) });
    const rows = rowsOf(c, [tr("02T09:00", "02T10:00", 50), tr("03T09:00", "03T10:00", 10), tr("03T09:01", null, 0)]);
    expect(rows.map((r) => r.state)).toEqual(["done", "open", "plan"]);
    expect([rows[0].end, rows[1].start, rows[1].profit]).toEqual([1050, 1050, null]);
    expect(summary(c, rows).balance).toBe(1050);
  });

  it("keeps a hand edit over the account's result", () => {
    const t1 = tr("02T09:00", "02T10:00", 50);
    const rows = rowsOf(challenge({}, { edits: { [t1.id]: { profit: 80 } } }), [t1, tr("03T09:00", "03T10:00", -30)]);
    expect(rows.map((r) => [r.edited, r.profit, r.end])).toEqual([[true, 80, 1080], [false, -30, 1050]]);
  });

  it("checks grades: allowed, not allowed, and not graded yet", () => {
    const c = challenge({ grades: ["A+", "A"] });
    const rows = rowsOf(c, [tr("02T09:00", "02T10:00", 10, { grade: "a" }), tr("03T09:00", "03T10:00", -40, { grade: "C" }), tr("04T09:00", "04T10:00", 5)]);
    expect(rows.map((r) => r.verdict.status)).toEqual(["ok", "broken", "grade"]);
    expect(rows[2].end).toBe(975); // the trade that broke the rule still counts
    expect(discipline(rows)).toEqual({ checked: 3, ok: 1, broken: 1, ungraded: 1, brokenNet: -40 });
  });

  it("checks session, stop and trades per day", () => {
    expect(brokenRules(challenge({ sessions: ["london"] }), [tr("02T09:00", "02T10:00", 1), tr("02T02:00", "02T03:00", 1)])).toEqual([["session"], []]);
    expect(brokenRules(challenge({ needStop: true }), [tr("02T09:00", "02T10:00", 1, { stop: null })])).toEqual([["stop"]]);
    expect(brokenRules(challenge({ maxPerDay: 1 }), [tr("02T09:00", "02T10:00", 1), tr("02T11:00", "02T12:00", 1), tr("03T09:00", "03T10:00", 1)])).toEqual([[], ["perDay"], []]);
  });

  it("checks risk at the stop, and a loss bigger than the limit when the stop was moved", () => {
    const c = challenge({ maxRiskPct: 2 });
    // +$10 for 10 points = $1 a point; a 10 point stop risks $10 = 1% of $1,000.
    expect(brokenRules(c, [tr("02T09:00", "02T10:00", 10)])).toEqual([[]]);
    expect(brokenRules(c, [tr("02T09:00", "02T10:00", 30)])).toEqual([["risk"]]);
    expect(brokenRules(c, [tr("02T09:00", "02T10:00", -50, { exit: "1990", stop: "2000" })])).toEqual([["risk"]]);
  });

  it("flags only trades opened after the daily loss limit was reached", () => {
    const day = [tr("02T09:00", "02T10:00", -60), tr("02T11:00", "02T12:00", -50), tr("02T13:00", "02T14:00", 90), tr("02T15:00", "02T16:00", 5), tr("03T09:00", "03T10:00", 5)];
    const want = [[], [], ["dailyLoss"], ["dailyLoss"], []];
    expect(brokenRules(challenge({ dailyLoss: { value: 100, unit: "money" } }), day)).toEqual(want);
    expect(brokenRules(challenge({ dailyLoss: { value: 10, unit: "pct" } }), day)).toEqual(want);
  });

  it("new rules leave earlier trades under the old ones", () => {
    const strict = { ...NO_RULES, needStop: true };
    const versions = [{ since: "1970-01-01T00:00:00Z", rules: NO_RULES }, { since: "2026-12-03T00:00:00Z", rules: strict }];
    expect(rulesAt(versions, "2026-12-02T09:00:00Z")).toBe(NO_RULES);
    expect(rulesAt(versions, "2026-12-03T09:00:00Z")).toBe(strict);
    expect(rulesAt(undefined, "2026-12-03T09:00:00Z")).toBe(NO_RULES);
  });

  it("puts the nearest target first, whatever order the positions were opened in", () => {
    const far = tr("02T09:00", "02T10:00", 30, { target: "2030" });
    const none = tr("02T09:00", "02T10:00", 5, { target: null });
    const near = tr("02T09:01", "02T09:30", 10, { target: "2010" });
    expect(byTarget([far, none, near]).map((x) => x.netPnl / 100)).toEqual([10, 30, 5]);
  });
});
