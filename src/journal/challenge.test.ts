import { describe, expect, it } from "vitest";
import { blankRows, calc, newChallenge, summary, type Challenge } from "./challenge";

// The owner's sheet: $192, 20% risk, 10 pip stop, TP1 15 / TP2 30 pips, $10 per pip per lot.
const sheet = (): Challenge => ({
  ...newChallenge(),
  start: 192,
  rows: [
    { sl: null, tp1: -20, tp2: -20.5, note: "" },
    { sl: null, tp1: -30, tp2: -30, note: "" },
    { sl: null, tp1: -13, tp2: -12, note: "" },
    { sl: null, tp1: 9.98, tp2: 14, note: "" },
    { sl: null, tp1: 12.78, tp2: null, note: "" },
  ],
});

describe("challenge sheet", () => {
  it("matches the spreadsheet row by row", () => {
    const rows = calc(sheet());
    expect(rows.map((r) => r.start)).toEqual([192, 151.5, 91.5, 66.5, 90.48]);
    expect(rows.map((r) => r.risk)).toEqual([38.4, 30.3, 18.3, 13.3, 18.1]);
    expect(rows.map((r) => r.lots)).toEqual([0.38, 0.3, 0.18, 0.13, 0.18]);
    expect(rows.map((r) => r.half)).toEqual([0.19, 0.15, 0.09, 0.07, 0.09]);
    expect(rows.map((r) => r.profit)).toEqual([-40.5, -60, -25, 23.98, 12.78]);
    expect(rows[4].end).toBe(103.26);
  });

  it("sums the challenge", () => {
    const c = sheet();
    const s = summary(c, calc(c));
    expect(s).toMatchObject({ balance: 103.26, won: 2, lost: 3, total: 5 });
    expect(s.growthPct).toBeCloseTo(-46.22, 2);
  });

  it("an open row follows the plan (both targets hit)", () => {
    const c = { ...sheet(), rows: [{ sl: 20, tp1: null, tp2: null, note: "" }] };
    const [r] = calc(c);
    expect([r.lots, r.half, r.profit, r.tp1Win, r.planned, r.projected, r.end]).toEqual([0.19, 0.1, null, 15, 45, true, 237]);
    expect(summary(c, [r]).balance).toBe(192); // the real balance doesn't count the plan
  });

  it("a real result moves every later row", () => {
    const c = { ...sheet(), start: 1000, rows: blankRows(3) };
    const plan = calc(c).map((r) => r.end);
    const real = calc({ ...c, rows: [{ ...c.rows[0], profit: 80 }, ...c.rows.slice(1)] });
    expect(real[0].end).toBe(1080);
    expect(real[1].start).toBe(1080);
    expect(real[2].end).not.toBe(plan[2]);
    expect(summary(c, calc(c)).targetAt).toBeNull();
  });
});
