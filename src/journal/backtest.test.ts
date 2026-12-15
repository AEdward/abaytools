import { describe, expect, it } from "vitest";
import { checkBar, checkLevels, nextBar, summary, visibleBars, type Position } from "./backtest";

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
