import { describe, expect, it } from "vitest";
import { blankRows, calc, lotRound, newChallenge, rowDone, summary, targets, upgrade, withPositions, type Challenge } from "./challenge";

// The owner's sheet, as saved before 1.0.5 (tp1 / tp2): $192, 20% risk, 10 pip stop, TP 15 / 30.
const sheet = (): Challenge =>
  upgrade({
    ...newChallenge(), positions: undefined, tpPips: undefined, tp1Pips: 15, tp2Pips: 30, start: 192,
    rows: [[-20, -20.5], [-30, -30], [-13, -12], [9.98, 14], [12.78, null]].map(([tp1, tp2]) => ({ sl: null, tp1, tp2, note: "" })),
  });

describe("challenge sheet", () => {
  it("matches the spreadsheet row by row, with lots rounded down", () => {
    const rows = calc(sheet());
    expect(rows.map((r) => r.start)).toEqual([192, 151.5, 91.5, 66.5, 90.48]);
    expect(rows.map((r) => r.risk)).toEqual([38.4, 30.3, 18.3, 13.3, 18.1]);
    expect(rows.map((r) => r.lots)).toEqual([0.38, 0.3, 0.18, 0.13, 0.18]);
    expect(rows.map((r) => r.each)).toEqual([0.19, 0.15, 0.09, 0.06, 0.09]); // the sheet had 0.07
    expect(rows.map((r) => r.profit)).toEqual([-40.5, -60, -25, 23.98, 12.78]);
    expect(rows[4].end).toBe(103.26);
    expect(summary(sheet(), rows)).toMatchObject({ balance: 103.26, won: 2, lost: 3, total: 5 });
  });

  it("splits the lot over any number of positions, never above the risk", () => {
    for (let positions = 1; positions <= 5; positions++) {
      const [r] = calc({ ...newChallenge(), start: 192, positions, rows: blankRows(1) });
      expect(r.wins).toHaveLength(positions);
      expect(r.each * positions).toBeLessThanOrEqual(r.lots + 1e-9);
    }
    const [one] = calc({ ...newChallenge(), start: 192, positions: 1, tpPips: [15], rows: blankRows(1) });
    expect([one.each, one.wins, one.planned]).toEqual([0.38, [57], 57]);
    expect(lotRound(0.29)).toBe(0.29);
  });

  it("continues the targets when a position is added", () => {
    expect(targets({ positions: 4, tpPips: [15, 30] })).toEqual([15, 30, 45, 60]);
    expect(targets({ positions: 2, tpPips: [20] })).toEqual([20, 40]);
    expect(targets({ positions: 1, tpPips: [15, 30] })).toEqual([15]);
  });

  it("an open row follows the plan", () => {
    const c = { ...sheet(), rows: blankRows(1) };
    const [r] = calc(c);
    expect([r.each, r.wins, r.planned, r.projected, r.end]).toEqual([0.19, [28.5, 57], 85.5, true, 277.5]);
    expect(summary(c, [r]).balance).toBe(192); // the real balance doesn't count the plan
  });

  it("a real result moves every later row", () => {
    const c = { ...sheet(), start: 1000, rows: blankRows(3) };
    const plan = calc(c).map((r) => r.end);
    const real = calc({ ...c, rows: [{ ...c.rows[0], profit: 80 }, ...c.rows.slice(1)] });
    expect([real[0].end, real[1].start]).toEqual([1080, 1080]);
    expect(real[2].end).not.toBe(plan[2]);
  });

  it("a row is complete with a profit or every position", () => {
    const row = { sl: null, tps: [5, 0], note: "" };
    expect([rowDone(row, 2), rowDone(row, 3), rowDone({ ...row, tps: [] }, 1), rowDone({ ...row, tps: [], profit: 80 }, 3)]).toEqual([true, false, false, true]);
  });

  it("changing the number of positions keeps finished results", () => {
    const c = withPositions(sheet(), 3, [15, 30, 45]);
    expect(calc(c).map((r) => r.profit)).toEqual([-40.5, -60, -25, 23.98, 12.78]);
    expect(c.rows.map((r) => rowDone(r, 3))).toEqual([true, true, true, true, false]);
  });
});
