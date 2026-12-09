import { describe, expect, it } from "vitest";
import { compareVersions, notesSince, shouldAskReview } from "./noticeRules";

const log = { "0.1.0": { "1": "First" }, "0.2.0": { "1": "PDF to Excel", "2": "PDF/A" }, "0.10.0": { "1": "Later" } };

describe("What's new", () => {
  it("compares versions numerically", () => {
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("0.2.0", "0.2.1")).toBe(-1);
  });
  it("shows only the versions since the last one seen, newest first", () => {
    expect(notesSince(null, "0.2.0", log)).toEqual([]); // fresh install
    expect(notesSince("0.2.0", "0.2.0", log)).toEqual([]);
    expect(notesSince("0.1.0", "0.10.0", log)).toEqual([
      { version: "0.10.0", items: ["Later"] },
      { version: "0.2.0", items: ["PDF to Excel", "PDF/A"] },
    ]);
  });
});

describe("review request", () => {
  it("asks once, after a few good results", () => {
    expect(shouldAskReview(4, false)).toBe(false);
    expect(shouldAskReview(5, false)).toBe(true);
    expect(shouldAskReview(50, true)).toBe(false);
  });
});
