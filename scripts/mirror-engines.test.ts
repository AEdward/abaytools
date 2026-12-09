import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs build script without types
import { mirrorName, pinned } from "./mirror-engines.mjs";

describe("engine mirror", () => {
  it("names copies by content hash and covers archives and tools", () => {
    expect(mirrorName("https://github.com/x/y/releases/download/chromium%2F8125/pdfium-win-x64.tgz", "ab12")).toBe("ab12-pdfium-win-x64.tgz");
    const list = pinned({ archives: [{ id: "a", url: "https://e/a.zip", sha256: "1" }], tools: { "7zr": { url: "https://e/7zr.exe", sha256: "2" } } });
    expect(list.map((f: { id: string }) => f.id)).toEqual(["a", "7zr"]);
  });
});
