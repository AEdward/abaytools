import { describe, expect, it } from "vitest";
import { isDark } from "./theme";

describe("theme", () => {
  it("follows the system only when set to system", () => {
    expect(isDark("system", true)).toBe(true);
    expect(isDark("system", false)).toBe(false);
    expect(isDark("light", true)).toBe(false);
    expect(isDark("dark", false)).toBe(true);
  });
});
