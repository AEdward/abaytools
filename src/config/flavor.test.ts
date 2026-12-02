import { describe, expect, it } from "vitest";
import { resolveFlavor, toolsForFlavor, appNameForFlavor } from "./flavor";

describe("flavor", () => {
  it("defaults to suite for unknown values", () => {
    expect(resolveFlavor(undefined)).toBe("suite");
    expect(resolveFlavor("nope")).toBe("suite");
  });
  it("suite has all 7 tools", () => {
    expect(toolsForFlavor("suite")).toHaveLength(7);
  });
  it("single flavor has one tool and a standalone name", () => {
    expect(toolsForFlavor("pdf").map((t) => t.id)).toEqual(["pdf"]);
    expect(appNameForFlavor("pdf")).toBe("Abay PDF Toolkit");
    expect(appNameForFlavor("suite")).toBe("Abay All-in-One Tools");
  });
});
