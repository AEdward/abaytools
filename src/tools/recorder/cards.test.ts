import { describe, expect, it } from "vitest";
import { titleCards } from "./Editor";

describe("titleCards", () => {
  it("keeps only cards with text, up to 4 lines", () => {
    expect(titleCards("", "  ", 3)).toEqual({ intro: undefined, outro: undefined });
    expect(titleCards(" My tutorial ", "", 2)).toEqual({ intro: { text: "My tutorial", seconds: 2 }, outro: undefined });
    expect(titleCards("a\r\nb\nc\nd\ne", "", 3).intro?.text).toBe("a\nb\nc\nd");
  });
});
