import { describe, expect, it } from "vitest";
import type { Account, Playbook, Trade } from "./api";
import { EMPTY_FILTER, activeCount, applyFilter, normalizeFilter, sessionsOf } from "./filters";

const acc: Account = {
  id: "a", name: "A", kind: "live", broker: "", platform: "manual", login: "", currency: "USD", startingBalance: 0, archived: false,
  createdAt: "", terminalPath: "", serverOffsetMin: null, lastSyncAt: null,
};
const pb: Playbook = { id: "p1", name: "ICC", description: "", rules: ["a", "b", "c", "d"], grades: ["A+"], archived: false };
const base: Trade = {
  id: "1", accountId: "a", symbol: "XAUUSD", side: "buy", openTime: "2026-12-14T08:30:00Z", closeTime: "2026-12-14T10:00:00Z",
  entry: "1", exit: "2", volume: "0.5", stop: "0.5", target: null, grossPnl: 2500, commission: 0, swap: 0, fees: 0, netPnl: 2500,
  result: "win", rMultiple: 2, notes: "ok", source: "mt5", rating: 4, setup: "ICC", grade: "A+", playbookId: "p1", rulesChecked: [0, 1, 2], tagIds: ["t1"], mae: null, mfe: null,
};
const loss: Trade = { ...base, id: "2", symbol: "EURUSD", side: "sell", openTime: "2026-12-12T14:00:00Z", closeTime: null, netPnl: -1000, result: "loss", rMultiple: -1, stop: null, notes: "", playbookId: null, rulesChecked: [], tagIds: [], grade: "", rating: null };
const ctx = { zone: "UTC", accounts: [acc], playbooks: [pb] };
const run = (patch: Partial<typeof EMPTY_FILTER>) => applyFilter([base, loss], { ...EMPTY_FILTER, ...patch }, ctx).map((x) => x.id);

describe("trade filters", () => {
  it("passes everything with no filter", () => {
    expect(activeCount(EMPTY_FILTER)).toBe(0);
    expect(run({})).toEqual(["1", "2"]);
  });
  it("filters by trade fields", () => {
    expect(run({ symbols: ["xauusd"] })).toEqual(["1"]);
    expect(run({ side: "sell" })).toEqual(["2"]);
    expect(run({ results: ["loss"] })).toEqual(["2"]);
    expect(run({ includeOpen: false })).toEqual(["1"]);
    expect(run({ sources: ["manual"] })).toEqual([]);
  });
  it("filters by time", () => {
    expect(sessionsOf("2026-12-14T08:30:00Z")).toEqual(["london"]);
    expect(sessionsOf("2026-12-14T23:30:00Z")).toEqual(["asia"]);
    expect(run({ sessions: ["newyork"] })).toEqual(["2"]);
    expect(run({ weekdays: [1] })).toEqual(["1"]); // 14 Dec 2026 is a Monday
    expect(run({ hourFrom: 12, hourTo: 23 })).toEqual(["2"]);
    expect(run({ dateFrom: "2026-12-13" })).toEqual(["1"]);
    expect(run({ durationMin: 60, durationMax: 120 })).toEqual(["1"]);
  });
  it("filters by numbers", () => {
    expect(run({ pnlMin: 0 })).toEqual(["1"]);
    expect(run({ pnlMax: -5 })).toEqual(["2"]);
    expect(run({ rMin: 1.5 })).toEqual(["1"]);
    expect(run({ hasStop: false })).toEqual(["2"]);
  });
  it("filters by journal fields", () => {
    expect(run({ tagsAny: ["t1"] })).toEqual(["1"]);
    expect(run({ tagsNone: ["t1"] })).toEqual(["2"]);
    expect(run({ playbooks: ["none"] })).toEqual(["2"]);
    expect(run({ grades: ["A+"] })).toEqual(["1"]);
    expect(run({ ratingMin: 5 })).toEqual([]);
    expect(run({ rulesMin: 75 })).toEqual(["1"]);
    expect(run({ rulesMin: 80 })).toEqual([]);
    expect(run({ hasNotes: true })).toEqual(["1"]);
  });
  it("fills missing fields of an old saved filter", () => {
    expect(normalizeFilter({ symbols: ["X"] }).includeOpen).toBe(true);
  });
});
