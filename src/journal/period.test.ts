import { describe, expect, it } from "vitest";
import { periodRange } from "./period";

const none = { from: "", to: "" };
describe("trade periods", () => {
  it("covers whole weeks and months", () => {
    expect(periodRange("today", "2026-12-19", none)).toEqual({ from: "2026-12-19", to: "2026-12-19" });
    expect(periodRange("week", "2026-12-20", none)).toEqual({ from: "2026-12-14", to: "2026-12-20" }); // a Sunday
    expect(periodRange("month", "2028-02-10", none)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodRange("lastMonth", "2026-01-05", none)).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
  it("takes open-ended custom dates", () => {
    expect(periodRange("custom", "2026-12-19", { from: "2026-12-01", to: "" })).toEqual({ from: "2026-12-01", to: null });
    expect(periodRange("all", "2026-12-19", none)).toEqual({ from: null, to: null });
  });
});
