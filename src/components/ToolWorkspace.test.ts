import { describe, expect, it } from "vitest";
import { filterByExt, moveItem } from "./ToolWorkspace";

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

describe("moveItem", () => {
  it("moves within bounds and ignores out-of-range moves", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b"], 1, 0)).toEqual(["b", "a"]);
    expect(moveItem(["a", "b"], 1, 2)).toEqual(["a", "b"]);
  });
});
