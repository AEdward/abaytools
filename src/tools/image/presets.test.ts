import { describe, expect, it } from "vitest";
import { DEFAULT_IMAGE_OPTIONS, activePreset, applyPreset } from "./presets";

describe("image presets", () => {
  it("email = JPG 80, max 1600px", () => {
    const o = applyPreset(DEFAULT_IMAGE_OPTIONS, "email");
    expect(o.format).toBe("jpg");
    expect(o.quality).toBe(80);
    expect(o.resize).toEqual({ mode: "max", width: 1600, height: 1600 });
  });

  it("presets keep unrelated settings", () => {
    const o = applyPreset({ ...DEFAULT_IMAGE_OPTIONS, background: "#000000", autoOrient: false }, "web");
    expect(o.background).toBe("#000000");
    expect(o.autoOrient).toBe(false);
  });

  it("detects the active preset and drops it after an edit", () => {
    const o = applyPreset(DEFAULT_IMAGE_OPTIONS, "print");
    expect(activePreset(o)).toBe("print");
    expect(activePreset({ ...o, quality: 90 })).toBeNull();
  });
});

describe("renamePreview", () => {
  it("matches the Rust rename rules", async () => {
    const { renamePreview } = await import("./presets");
    expect(renamePreview("holiday-{n}", "IMG_1", 4, 120)).toBe("holiday-005");
    expect(renamePreview("{name} small", "cat", 0, 3)).toBe("cat small");
    expect(renamePreview("a/b:c?{n}", "x", 0, 1)).toBe("a_b_c_1");
    expect(renamePreview("a\\b", "x", 0, 1)).toBe("a_b");
    expect(renamePreview("...", "keep", 0, 1)).toBe("keep");
  });
});
