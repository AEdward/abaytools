import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import base from "../src-tauri/tauri.conf.json";
// @ts-expect-error plain .mjs build script without types
import { FLAVORS, flavorConfig } from "./flavors.mjs";
import { TOOLS } from "../src/tools/registry";

describe("build flavors", () => {
  it("has one flavor per tool, named like the app", () => {
    expect(Object.keys(FLAVORS).filter((f) => f !== "journal").sort()).toEqual(TOOLS.map((t) => t.id).sort());
    for (const t of TOOLS) expect(FLAVORS[t.id].name).toBe(`Abay ${t.standaloneName}`);
  });
  it("every app's icon files exist", () => {
    for (const f of Object.keys(FLAVORS))
      for (const icon of flavorConfig(f, base).bundle.icon) expect(existsSync(`src-tauri/${icon}`), icon).toBe(true);
  });
  it("video bundles whisper for automatic subtitles", () => {
    const c = flavorConfig("video", base);
    expect(c.bundle.resources["binaries/whisper/"]).toBe("whisper/");
    expect(c.bundle.resources["binaries/qpdf/"]).toBeNull();
  });

  it("pdf bundles qpdf, pdfium and tesseract but no ffmpeg", () => {
    const c = flavorConfig("pdf", base);
    expect(c.productName).toBe("Abay PDF Toolkit");
    expect(c.identifier).toBe("com.abaytools.pdf");
    expect(c.bundle.externalBin).toEqual([]);
    expect(c.bundle.resources).toEqual({ "binaries/qpdf/": "qpdf/", "binaries/pdfium/": "pdfium/", "binaries/tesseract/": "tesseract/", "binaries/whisper/": null });
    expect(c.app.windows[0]).toMatchObject({ label: "main", title: "Abay PDF Toolkit", visible: false });
    expect(c.plugins.updater.endpoints).toEqual(["https://downloads.abaytools.com/pdf-toolkit/latest.json"]);
  });
  it("compress bundles only ffmpeg + ffprobe and removes every engine folder", () => {
    const c = flavorConfig("compress", base);
    expect(c.bundle.externalBin).toEqual(["binaries/ffmpeg", "binaries/ffprobe"]);
    expect(Object.values(c.bundle.resources)).toEqual([null, null, null, null]);
    expect(c.mainBinaryName).toBe("abay-video-compressor");
    expect(c.bundle.icon).toContain("icons/flavors/compress/icon.ico");
  });
  it("rejects unknown flavors (and the suite, which uses tauri.conf.json as is)", () => {
    expect(() => flavorConfig("suite", base)).toThrow(/Unknown flavor/);
    expect(() => flavorConfig("../x", base)).toThrow(/Unknown flavor/);
  });
});

// @ts-expect-error plain .mjs build script without types
import { feed, mergeFeeds, slugFor } from "./updater-json.mjs";

describe("update feeds", () => {
  it("each app has its own slug, matching its update address", () => {
    expect(slugFor("suite")).toBe("all-in-one");
    expect(slugFor("pdf")).toBe("pdf-toolkit");
    expect(flavorConfig("pdf", base).plugins.updater.endpoints[0]).toContain(`/${slugFor("pdf")}/`);
    expect(base.plugins.updater.endpoints[0]).toContain(`/${slugFor("suite")}/`);
    expect(() => slugFor("x")).toThrow();
  });
  it("writes the Tauri static update format", () => {
    expect(feed({ version: "0.2.0", signature: "sig", url: "https://x/a.exe", date: "2026-12-03T00:00:00Z" })).toEqual({
      version: "0.2.0",
      notes: "",
      pub_date: "2026-12-03T00:00:00Z",
      platforms: { "windows-x86_64": { signature: "sig", url: "https://x/a.exe" } },
    });
  });
  it("merges the Windows and Linux feeds of one release", () => {
    const win = feed({ version: "0.2.0", signature: "w", url: "https://x/a.exe", date: "d" });
    const lin = feed({ version: "0.2.0", signature: "l", url: "https://x/a.AppImage", date: "d", platform: "linux-x86_64" });
    expect(Object.keys(mergeFeeds(win, lin).platforms).sort()).toEqual(["linux-x86_64", "windows-x86_64"]);
    expect(() => mergeFeeds(win, { ...lin, version: "0.1.0" })).toThrow();
  });
  it("adds the journal's MT5 helper only to release builds", () => {
    expect(flavorConfig("journal", base).bundle.resources["binaries/mt5/abay-mt5.exe"]).toBeUndefined();
    expect(flavorConfig("journal", base, { helpers: true }).bundle.resources["binaries/mt5/abay-mt5.exe"]).toBe("abay-mt5.exe");
  });
  it("gives every installer its app's icon", () => {
    for (const f of Object.keys(FLAVORS)) {
      const icon = flavorConfig(f, base).bundle.windows.nsis.installerIcon;
      expect(icon).toBe(`icons/flavors/${f}/icon.ico`);
      expect(existsSync(`src-tauri/${icon}`), icon).toBe(true);
    }
    expect(base.bundle.windows.nsis.installerIcon).toBe("icons/icon.ico");
  });
  it("the journal has its own version; the other apps follow tauri.conf.json", () => {
    expect(flavorConfig("journal", base).version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(flavorConfig("pdf", base).version).toBeUndefined();
  });
});
