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
