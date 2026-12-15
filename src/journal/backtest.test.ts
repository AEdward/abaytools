import { describe, expect, it } from "vitest";
import { checkBar, checkLevels, checkPending, fills, nextBar, progress, rewardFor, riskFor, stepBar, summary, unrealized, visibleBars, type Pending, type Position } from "./backtest";

const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c });
const pos = (over: Partial<Position> = {}): Position => ({ id: 1, side: "buy", entry: 100, stop: 90, target: 120, openS: 0, risk: 50, ...over });

describe("backtest", () => {
  it("shows only closed bars and finds the next one", () => {
    const c = [bar(0, 1, 1, 1, 1), bar(60, 1, 1, 1, 1), bar(120, 1, 1, 1, 1)];
    expect(visibleBars(c, 120, 60)).toHaveLength(2);
    expect(nextBar(c, 120, 60)?.t).toBe(120);
    expect(nextBar(c, 180, 60)).toBeNull();
  });

  it("checks stop and target sides", () => {
    expect(checkLevels("buy", 100, 90, 120)).toBeNull();
    expect(checkLevels("buy", 100, 110, null)).toBe("stopSide");
    expect(checkLevels("sell", 100, 110, 120)).toBe("targetSide");
  });

  it("closes at target or stop, stop first when both are hit", () => {
    expect(checkBar(pos(), bar(60, 100, 121, 95, 118), 60)).toMatchObject({ exit: 120, reason: "target", pnl: 100, closeS: 120 });
    expect(checkBar(pos(), bar(60, 100, 121, 89, 100), 60)).toMatchObject({ exit: 90, reason: "stop", pnl: -50 });
    expect(checkBar(pos({ side: "sell", stop: 110, target: 80 }), bar(60, 100, 105, 79, 81), 60)).toMatchObject({ reason: "target", pnl: 100 });
    expect(checkBar(pos(), bar(60, 100, 110, 95, 105), 60)).toBeNull();
  });

  it("sums a session", () => {
    const won = checkBar(pos(), bar(60, 100, 121, 95, 118), 60)!;
    const lost = checkBar(pos(), bar(60, 100, 101, 89, 100), 60)!;
    expect(summary([won, lost, won])).toEqual({ total: 3, won: 2, lost: 1, pnl: 150, winRate: 67 });
  });
});


describe("backtesting 2", () => {
  const order = (over: Partial<Pending> = {}): Pending => ({ id: 1, side: "buy", type: "limit", price: 95, stop: 90, target: 110, risk: 100, placedS: 0, ...over });

  it("fills limit and stop orders on the right move", () => {
    expect(fills(order(), bar(60, 100, 101, 94, 99))).toBe(true);
    expect(fills(order(), bar(60, 100, 101, 96, 99))).toBe(false);
    expect(fills(order({ type: "stop", price: 105 }), bar(60, 100, 106, 99, 104))).toBe(true);
    expect(fills(order({ side: "sell", type: "limit", price: 105, stop: 110, target: 90 }), bar(60, 100, 106, 99, 104))).toBe(true);
    expect(checkPending("buy", "limit", 100, 95)).toBeNull();
    expect(checkPending("buy", "limit", 100, 105)).toBe("limitSide");
    expect(checkPending("sell", "stop", 100, 105)).toBe("stopOrderSide");
  });

  it("fills then closes in later bars; a stop inside the fill bar counts", () => {
    let id = 10;
    const a = stepBar([], [order()], bar(60, 100, 101, 94, 96), 60, () => id++);
    expect(a.open).toHaveLength(1);
    expect(a.pending).toHaveLength(0);
    const b = stepBar(a.open, [], bar(120, 96, 111, 95, 109), 60, () => id++);
    expect(b.closed[0]).toMatchObject({ reason: "target", pnl: 300 });
    const c = stepBar([], [order()], bar(60, 100, 101, 89, 92), 60, () => id++);
    expect(c.closed[0]).toMatchObject({ reason: "stop", pnl: -100 });
  });

  it("sizes, previews and measures", () => {
    expect(riskFor(10_000, 1)).toBe(100);
    expect(rewardFor(100, 90, 120, 100)).toBe(200);
    expect(rewardFor(100, 90, null, 100)).toBeNull();
    expect(unrealized({ id: 1, side: "sell", entry: 100, stop: 110, target: null, openS: 0, risk: 50 }, 95)).toBe(25);
    expect(progress({ startS: 0, endS: 100, cursor: 25 }, 999)).toBe(25);
  });
});
