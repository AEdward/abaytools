import { describe, expect, it } from "vitest";
import { centredBox } from "./EditPanel";

describe("crop shapes", () => {
  it("fits the biggest centred box of the chosen shape", () => {
    expect(centredBox(1, 2, 1)).toEqual({ x: 0.25, y: 0, w: 0.5, h: 1 }); // square in a wide picture
    const tall = centredBox(16 / 9, 1, 1); // 16:9 in a square picture
    expect(tall.w).toBe(1);
    expect(tall.h).toBeCloseTo(9 / 16);
    expect(tall.y).toBeCloseTo((1 - 9 / 16) / 2);
  });
});
