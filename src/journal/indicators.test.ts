import { describe, expect, it } from "vitest";
import { atr, bollinger, ema, macd, rsi, sma, vwap } from "./indicators";

const bars = (closes: number[]) => closes.map((c, i) => ({ t: i * 60, o: c, h: c + 1, l: c - 1, c }));

describe("indicators", () => {
  it("moving averages", () => {
    const c = bars([1, 2, 3, 4, 5]);
    expect(sma(c, 3).map((p) => p.v)).toEqual([2, 3, 4]);
    const e = ema(c, 3);
    expect(e[0]).toEqual({ t: 120, v: 2 });
    expect(e[2].v).toBeCloseTo(4, 5);
  });

  it("bollinger bands are symmetric around the average", () => {
    const b = bollinger(bars([2, 4, 4, 4, 5, 5, 7, 9]), 8);
    expect(b.mid[0].v).toBe(5);
    expect(b.up[0].v - 5).toBeCloseTo(5 - b.lo[0].v, 9);
    expect(b.up[0].v).toBeCloseTo(9, 9); // sd = 2
  });

  it("rsi is 100 when price only rises and near 0 when it only falls", () => {
    expect(rsi(bars([1, 2, 3, 4, 5, 6]), 3).every((p) => p.v === 100)).toBe(true);
    expect(rsi(bars([6, 5, 4, 3, 2, 1]), 3).every((p) => p.v < 1)).toBe(true);
  });

  it("macd, atr and vwap have values", () => {
    const c = bars(Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 3) * 5));
    const m = macd(c);
    expect(m.macd.length).toBeGreaterThan(m.signal.length);
    expect(m.hist).toHaveLength(m.signal.length);
    expect(atr(c, 14).every((p) => p.v > 0)).toBe(true);
    expect(vwap(bars([3, 6]))[1].v).toBe(4.5);
  });
});
