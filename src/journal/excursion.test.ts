import { describe, expect, it } from "vitest";
import type { Trade } from "./api";
import { excursionReport, moneyPerPoint, runningPnl, tradeExcursion } from "./excursion";

const base: Trade = {
  id: "1", accountId: "a", symbol: "XAUUSD", side: "buy", openTime: "2026-12-14T08:00:00Z", closeTime: "2026-12-14T09:00:00Z",
  entry: "2000", exit: "2010", volume: "1", stop: "1995", target: null, grossPnl: 100000, commission: 0, swap: 0, fees: 0, netPnl: 100000,
  result: "win", rMultiple: 2, notes: "", source: "mt5", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: 1, mfe: 20,
};

describe("MAE / MFE", () => {
  it("works out R and the share of the best move kept", () => {
    expect(tradeExcursion(base)).toEqual({ maeR: 0.2, mfeR: 4, keptPct: 50 });
    expect(tradeExcursion({ ...base, stop: null }).maeR).toBeNull();
  });
  it("reports tight stops and losers that were up first", () => {
    const loser: Trade = { ...base, id: "2", exit: "1995", result: "loss", rMultiple: -1, netPnl: -50000, mae: 5, mfe: 6 };
    const r = excursionReport([base, loser, { ...base, id: "3", mae: null, mfe: null }]);
    expect([r.measured, r.tightStopWinners, r.winnersWithStop, r.losersOnceUp1R, r.losersWithStop]).toEqual([2, 1, 1, 1, 1]);
    expect(r.mostLeft[0].keptPct).toBe(50);
  });
  it("draws the running result while the trade is open", () => {
    const open = Date.parse(base.openTime) / 1000;
    const bars = [open - 60, open, open + 60, open + 7200].map((t, i) => ({ t, o: 2000, h: 2000, l: 2000, c: 2000 + i }));
    expect(runningPnl(bars, base, open, open + 3600, 60).map((p) => p.v)).toEqual([1, 2]);
    expect(moneyPerPoint(base)).toBe(10000);
  });
});
