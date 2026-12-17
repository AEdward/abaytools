import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs build script without types
import { keyFor, plan } from "./r2-plan.mjs";
// @ts-expect-error plain .mjs build script without types
import { fileNames } from "./updater-json.mjs";

const GB = 1024 ** 3;

describe("R2 upload plan", () => {
  it("maps release files to stable bucket keys and skips signatures", () => {
    const n = fileNames("all-in-one");
    expect(keyFor(n.exe)).toBe("all-in-one/abay-all-in-one_x64-setup.exe");
    expect(keyFor(n.rpm)).toBe("all-in-one/abay-all-in-one.x86_64.rpm");
    expect(keyFor(fileNames("pdf-toolkit").appimage)).toBe("pdf-toolkit/abay-pdf-toolkit_amd64.AppImage");
    expect(keyFor("pdf-toolkit-latest.json")).toBe("pdf-toolkit/latest.json");
    expect(keyFor(`${n.exe}.sig`)).toBeNull();
    expect(keyFor("all-in-one-linux.json")).toBeNull();
  });

  it("uploads packages before feeds, deletes leftovers of the same app, and guards the size", () => {
    const incoming = [
      { name: "all-in-one-latest.json", size: 1000 },
      { name: "abay-all-in-one_x64-setup.exe", size: 2 * GB },
      { name: "abay-all-in-one_x64-setup.exe.sig", size: 400 },
    ];
    const existing = [
      { key: "all-in-one/abay-all-in-one_x64-setup.exe", size: 2 * GB },
      { key: "all-in-one/abay-all-in-one.x86_64.rpm", size: GB },
    ];
    const p = plan(existing, incoming);
    expect(p.uploads.map((u: { key: string }) => u.key)).toEqual(["all-in-one/abay-all-in-one_x64-setup.exe", "all-in-one/latest.json"]);
    expect(p.deletes).toEqual(["all-in-one/abay-all-in-one.x86_64.rpm"]);
    expect(p.fits).toBe(true);
    expect(plan([], [{ name: "abay-all-in-one_x64-setup.exe", size: 10 * GB }]).fits).toBe(false);
  });

  it("keeps the engine mirror and counts its size", () => {
    const engines = [{ key: "engines/abc-ffmpeg.zip", size: 4 * GB }];
    const p = plan(engines, [{ name: "abay-all-in-one_x64-setup.exe", size: 4 * GB }]);
    expect(p.deletes).toEqual([]);
    expect(p.totalAfter).toBe(8 * GB);
    expect(plan(engines, [{ name: "abay-all-in-one_x64-setup.exe", size: 6 * GB }]).fits).toBe(false);
  });
  it("a single-app release leaves the other apps alone and counts their size", () => {
    const existing = [
      { key: "all-in-one/abay-all-in-one_x64-setup.exe", size: 5 * GB },
      { key: "trading-journal/abay-trading-journal_x64-setup.exe", size: GB },
    ];
    const p = plan(existing, [{ name: "abay-trading-journal_x64-setup.exe", size: GB }, { name: "trading-journal-latest.json", size: 1000 }]);
    expect(p.deletes).toEqual([]);
    expect(p.totalAfter).toBe(6 * GB + 1000);
    expect(plan(existing, [{ name: "abay-trading-journal_x64-setup.exe", size: 4.5 * GB }]).fits).toBe(false);
  });
});
