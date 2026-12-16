import { describe, expect, it } from "vitest";
import { cellId, colIndex, colName, display, evaluate } from "./formula";

describe("spreadsheet formulas", () => {
  it("names columns like Excel", () => {
    expect([colName(0), colName(25), colName(26), colName(27)]).toEqual(["A", "Z", "AA", "AB"]);
    expect(colIndex("AB")).toBe(27);
    expect(cellId(1, 0)).toBe("B1");
  });

  it("does arithmetic with references and ranges", () => {
    const v = evaluate({ A1: "192", A2: "20", A3: "=A1*A2/100", A4: "=SUM(A1:A3)", A5: "=ROUND(A3/10/10, 2)", A6: "=AVERAGE(A1,A2)", A7: "=2^3+10%", A8: "=-A2+(1+2)*3" });
    expect(v.A3).toBe(38.4);
    expect(v.A4).toBeCloseTo(250.4, 9);
    expect(v.A5).toBe(0.38);
    expect(v.A6).toBe(106);
    expect(v.A7).toBe(8.1);
    expect(v.A8).toBe(-11);
  });

  it("handles text, IF, MIN / MAX / COUNT", () => {
    const v = evaluate({ A1: "5", A2: "-3", A3: "note", B1: '=IF(A1>0,"win","loss")', B2: "=MIN(A1:A3)", B3: "=MAX(A1:A3)", B4: "=COUNT(A1:A3)", B5: '=A3&"!"' });
    expect([v.B1, v.B2, v.B3, v.B4, v.B5]).toEqual(["win", -3, 5, 2, "note!"]);
  });

  it("shows errors instead of crashing", () => {
    const v = evaluate({ A1: "=1/0", A2: "=A3", A3: "=A2", A4: "=FOO(1)", A5: "=A1+1", A6: "=1+" });
    expect([v.A1, v.A2, v.A4, v.A5, v.A6]).toEqual(["#DIV/0!", "#CYCLE!", "#NAME?", "#DIV/0!", "#VALUE!"]);
    expect(display(true)).toBe("TRUE");
    expect(display(0.1 + 0.2)).toBe("0.3");
  });
});
