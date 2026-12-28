import { describe, expect, it } from "vitest";
import { changed, common, numberTracks, setCover, setTag, toEdit, type TagRow } from "./tags";

const row = (path: string, artist: string, coverAllowed = true): TagRow => ({
  path,
  original: { artist },
  tags: { artist },
  hasCover: false,
  coverAllowed,
  cover: { kind: "keep" },
});

describe("batch tags", () => {
  const rows = [row("a.mp3", "X"), row("b.mp3", "X"), row("c.ogg", "Y", false)];
  const ab = new Set(["a.mp3", "b.mp3"]);

  it("shows a shared value or marks it as different", () => {
    expect(common(rows.slice(0, 2), "artist")).toBe("X");
    expect(common(rows, "artist")).toBeNull();
    expect(common(rows, "album")).toBe("");
  });

  it("edits only the selected files and tells what changed", () => {
    const next = setTag(rows, ab, "album", "Live");
    expect(next.map((r) => r.tags.album)).toEqual(["Live", "Live", undefined]);
    expect(next.map(changed)).toEqual([true, true, false]);
    expect(changed(setTag(rows, ab, "artist", "X ")[0])).toBe(false); // spaces alone are no change
  });

  it("numbers tracks in list order and sets covers only where allowed", () => {
    const all = new Set(rows.map((r) => r.path));
    expect(numberTracks(rows, all).map((r) => r.tags.track)).toEqual(["1", "2", "3"]);
    const covered = setCover(rows, all, { kind: "set", path: "c.png" });
    expect(covered.map((r) => r.cover.kind)).toEqual(["set", "set", "keep"]);
  });

  it("sends every tag, empty ones to remove them", () => {
    const e = toEdit(setTag(rows, ab, "title", "  Hi ")[0]);
    expect(e.tags.title).toBe("Hi");
    expect(e.tags.genre).toBe("");
    expect(Object.keys(e.tags)).toHaveLength(8);
  });
});
