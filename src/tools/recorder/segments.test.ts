import { describe, expect, it } from "vitest";
import { clock, initialSegments, outputDuration, playableTime, removeSegment, splitAt, toExport, updateSegment } from "./segments";

describe("editor timeline", () => {
  it("trim + cut + speed + mute gives the expected export", () => {
    let s = initialSegments(10);
    s = splitAt(s, 1); // trim start
    s = splitAt(s, 4);
    s = splitAt(s, 6); // 4-6 will be cut
    expect(s.map((x) => [x.start, x.end])).toEqual([[0, 1], [1, 4], [4, 6], [6, 10]]);
    s = removeSegment(s, s[0].id);
    s = removeSegment(s, s[1].id);
    s = updateSegment(s, s[1].id, { speed: 2, muted: true });
    expect(toExport(s)).toEqual([
      { start: 1, end: 4, speed: 1, muted: false },
      { start: 6, end: 10, speed: 2, muted: true },
    ]);
    expect(outputDuration(s)).toBe(5);
  });

  it("ignores splits in cut parts or at edges", () => {
    const s = removeSegment(splitAt(initialSegments(10), 5), 0);
    const cut = splitAt(initialSegments(10), 5);
    const withoutFirst = removeSegment(cut, cut[0].id);
    expect(splitAt(withoutFirst, 2)).toBe(withoutFirst);
    expect(splitAt(s, 5.05)).toBe(s);
  });

  it("playback skips cut parts and stops at the end", () => {
    let s = splitAt(splitAt(initialSegments(10), 3), 6);
    s = removeSegment(s, s[1].id); // cut 3-6
    expect(playableTime(s, 2)).toBe(2);
    expect(playableTime(s, 4)).toBe(6);
    s = removeSegment(s, s[1].id); // cut 6-10 too
    expect(playableTime(s, 7)).toBeNull();
  });

  it("formats times", () => {
    expect(clock(65)).toBe("1:05");
    expect(clock(3723.9)).toBe("1:02:03");
  });
});
