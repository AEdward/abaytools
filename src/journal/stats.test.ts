import { describe, expect, it } from "vitest";
import type { Trade } from "./api";
import { computeStats, dailyTotals, equityCurve, monthGrid } from "./stats";

let n = 0;
const tr = (close: string, net: number): Trade => ({
  id: String(n++), accountId: "a", symbol: "X", side: "buy", openTime: close, closeTime: close, entry: "1", exit: "1", volume: "1",
  stop: null, target: null, grossPnl: net, commission: 0, swap: 0, fees: 0, netPnl: net,
  result: net > 0 ? "win" : net < 0 ? "loss" : "be", rMultiple: null, notes: "", source: "manual", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: null, mfe: null,
});

const trades = [
  tr("2026-12-01T10:00:00Z", 1000),
  tr("2026-12-01T12:00:00Z", -500),
  tr("2026-12-02T10:00:00Z", -500),
  tr("2026-12-02T11:00:00Z", 0),
  tr("2026-12-03T10:00:00Z", 2000),
];

describe("journal stats", () => {
  it("adds up the headline numbers", () => {
    const s = computeStats(trades, 10000, "UTC");
    expect([s.net, s.total, s.won, s.lost, s.be]).toEqual([2000, 5, 2, 2, 1]);
    expect(s.winRate).toBe(50);
    expect(s.profitFactor).toBe(3);
    expect([s.avgWin, s.avgLoss, s.largestWin, s.largestLoss]).toEqual([1500, -500, 2000, -500]);
    expect([s.bestWinStreak, s.bestLossStreak, s.currentStreak]).toEqual([1, 2, 1]);
    expect(s.maxDrawdown).toBe(1000);
    expect(s.maxDrawdownPct).toBe(9.1);
    expect([s.tradingDays, s.winningDays]).toEqual([3, 66.7]);
  });
  it("puts trades on the day they closed in the chosen zone", () => {
    const late = [tr("2026-12-01T22:30:00Z", 100)];
    expect(dailyTotals(late, "UTC")[0].date).toBe("2026-12-01");
    expect(dailyTotals(late, "Africa/Addis_Ababa")[0].date).toBe("2026-12-02");
  });
  it("tracks balance and drawdown", () => {
    expect(equityCurve(trades, 0).map((p) => [p.balance, p.drawdown])).toEqual([[0, 0], [1000, 0], [500, -500], [0, -1000], [0, -1000], [2000, 0]]);
  });
  it("lays a month out Monday first", () => {
    const g = monthGrid(2026, 12); // 1 Dec 2026 is a Tuesday
    expect(g[0].slice(0, 2)).toEqual([null, "2026-12-01"]);
    expect(g.flat().filter(Boolean)).toHaveLength(31);
  });
  it("handles no trades", () => {
    const s = computeStats([], 0);
    expect([s.total, s.winRate, s.profitFactor, s.maxDrawdownPct]).toEqual([0, null, null, null]);
  });
});
