import { describe, expect, it } from "vitest";
import { FREE_LIMITS, batchProblem, isFree, isLimitError } from "./limits";

describe("license limits (UI mirror)", () => {
  it("free allows 10 files and flags the 11th", () => {
    expect(batchProblem(FREE_LIMITS, 10)).toBeNull();
    expect(batchProblem(FREE_LIMITS, 11)).toEqual({ key: "license.tooManyFiles", n: 10 });
  });
  it("paid limits have no file cap", () => {
    const paid = { ...FREE_LIMITS, maxFiles: null, maxInputBytes: null, watermark: false };
    expect(isFree({ ...FREE_LIMITS, maxFiles: 50, watermark: false })).toBe(false); // Basic
    expect(isFree(paid)).toBe(false);
    expect(batchProblem(paid, 500)).toBeNull();
  });
  it("recognises backend limit errors", () => {
    expect(isLimitError("Plan limit: your plan converts up to 10 files at a time")).toBe(true);
    expect(isLimitError("File not found: x")).toBe(false);
  });
});

describe("subscription plans", () => {
  it("names plans and counts days left", async () => {
    const { planName, daysLeft } = await import("./limits");
    expect(planName("3m")).toBe("3-month");
    expect(planName("custom")).toBe("custom");
    expect(daysLeft("2026-12-10T00:00:00Z", new Date("2026-12-03T00:00:00Z"))).toBe(7);
    expect(daysLeft("2026-12-01T00:00:00Z", new Date("2026-12-03T00:00:00Z"))).toBe(0);
    expect(daysLeft(null)).toBeNull();
  });
});
