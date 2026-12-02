import { describe, expect, it } from "vitest";
import { FREE_LIMITS, batchProblem, isFree, isLimitError } from "./limits";

describe("license limits (UI mirror)", () => {
  it("free allows 3 files and flags the 4th", () => {
    expect(batchProblem(FREE_LIMITS, 3)).toBeNull();
    expect(batchProblem(FREE_LIMITS, 4)).toEqual({ key: "license.tooManyFiles", n: 3 });
  });
  it("paid limits have no file cap", () => {
    const paid = { ...FREE_LIMITS, maxFiles: null, maxInputBytes: null, watermark: false };
    expect(isFree(paid)).toBe(false);
    expect(batchProblem(paid, 500)).toBeNull();
  });
  it("recognises backend limit errors", () => {
    expect(isLimitError("Free version limit: the free version converts up to 3 files at a time")).toBe(true);
    expect(isLimitError("File not found: x")).toBe(false);
  });
});
