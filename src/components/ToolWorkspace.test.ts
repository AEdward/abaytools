import { describe, expect, it } from "vitest";
import { filterByExt } from "./ToolWorkspace";

describe("filterByExt", () => {
  it("keeps accepted extensions case-insensitively and counts the rest", () => {
    const r = filterByExt(["/a/x.JPG", "C:\\b\\y.png", "/c/notes.txt", "/d/noext"], ["jpg", "png"]);
    expect(r.kept).toEqual(["/a/x.JPG", "C:\\b\\y.png"]);
    expect(r.skipped).toBe(2);
  });
  it("keeps everything when no filter is given", () => {
    expect(filterByExt(["/a.txt"]).kept).toEqual(["/a.txt"]);
  });
});
