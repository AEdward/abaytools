import { describe, expect, it } from "vitest";
import { resolveFlavor, toolsForFlavor, appNameForFlavor, licenseCovers, licensedToolNames } from "./flavor";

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

  it("journal is its own app with no tool pages", () => {
    expect(resolveFlavor("journal")).toBe("journal");
    expect(toolsForFlavor("journal")).toEqual([]);
    expect(appNameForFlavor("journal")).toBe("Abay Trading Journal");
  });

  it("knows what a license unlocks", () => {
    expect(licenseCovers(["*"], "video")).toBe(true);
    expect(licenseCovers(["pdf"], "suite")).toBe(true);
    expect(licenseCovers(["pdf"], "pdf")).toBe(true);
    expect(licenseCovers(["pdf"], "video")).toBe(false);
    expect(licenseCovers([], "suite")).toBe(false);
    expect(licensedToolNames(["*"])).toBeNull();
    expect(licensedToolNames(["pdf", "video"])).toBe("Abay Video Converter, Abay PDF Toolkit");
  });
});
