import { describe, expect, it } from "vitest";
import { DEFAULT_COMPRESS_OPTIONS, PLATFORMS, activePlatform, compressOptionsError } from "./options";
import { formatSize, percentSaved } from "@/lib/format";

describe("compress options", () => {
  it("recognises platform presets, also after a round-trip with undefined keys", () => {
    expect(activePlatform(PLATFORMS.whatsapp)).toBe("whatsapp");
    expect(activePlatform({ ...PLATFORMS.youtube, maxHeight: undefined })).toBe("youtube");
    expect(activePlatform({ ...PLATFORMS.email, audioKbps: 192 })).toBeNull();
    expect(activePlatform(DEFAULT_COMPRESS_OPTIONS)).toBeNull();
  });
  it("platform targets stay under their limits", () => {
    expect(PLATFORMS.whatsapp.mode).toEqual({ kind: "target", mb: 15 });
    expect(PLATFORMS.email.mode).toEqual({ kind: "target", mb: 24 });
  });
  it("validates target size", () => {
    expect(compressOptionsError(DEFAULT_COMPRESS_OPTIONS)).toBeNull();
    expect(compressOptionsError({ ...DEFAULT_COMPRESS_OPTIONS, mode: { kind: "target", mb: 0 } })).toBe("compress.errors.target");
    expect(compressOptionsError({ ...DEFAULT_COMPRESS_OPTIONS, mode: { kind: "target", mb: NaN } })).toBe("compress.errors.target");
  });
});

describe("format", () => {
  it("sizes and savings", () => {
    expect(formatSize(48_700_000)).toBe("48.7 MB");
    expect(formatSize(512)).toBe("512 B");
    expect(percentSaved(300_000_000, 48_000_000)).toBe(84);
    expect(percentSaved(100, 120)).toBe(-20);
    expect(percentSaved(0, 5)).toBe(0);
  });
});

describe("activePlatform key order", () => {
  it("matches regardless of the order options were set in", () => {
    const o = { mode: { kind: "target" as const, mb: 15 }, audioKbps: 96, maxHeight: 720, maxFps: 30 };
    expect(activePlatform(o)).toBe("whatsapp");
  });
});
