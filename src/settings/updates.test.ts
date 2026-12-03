import { describe, expect, it } from "vitest";
import { checkDue } from "./updates";

describe("update checks", () => {
  it("checks in the background at most once a day", () => {
    const day = 24 * 60 * 60 * 1000;
    expect(checkDue(null, 1000)).toBe(true);
    expect(checkDue(0, day - 1)).toBe(false);
    expect(checkDue(0, day)).toBe(true);
  });
});
