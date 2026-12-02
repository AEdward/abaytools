import { describe, expect, it } from "vitest";
import { dragRect, isClick, toCss, toPhysical, windowAt } from "./geometry";

describe("capture overlay geometry", () => {
  it("drag in any direction gives a positive rect", () => {
    expect(dragRect({ x: 100, y: 80 }, { x: 40, y: 20 })).toEqual({ x: 40, y: 20, width: 60, height: 60 });
    expect(isClick(dragRect({ x: 5, y: 5 }, { x: 7, y: 6 }))).toBe(true);
  });

  it("converts CSS to physical pixels at 150% scaling and clamps to the image", () => {
    expect(toPhysical({ x: 10, y: 20, width: 100, height: 50 }, 1.5, 1920, 1080)).toEqual({ x: 15, y: 30, width: 150, height: 75 });
    expect(toPhysical({ x: -5, y: 1000, width: 2000, height: 200 }, 1, 1920, 1080)).toEqual({ x: 0, y: 1000, width: 1920, height: 80 });
    expect(toCss({ x: 15, y: 30, width: 150, height: 75 }, 1.5)).toEqual({ x: 10, y: 20, width: 100, height: 50 });
  });

  it("finds the topmost window under the cursor, clipped to the monitor", () => {
    const wins = [
      { title: "Dialog", x: 100, y: 100, width: 200, height: 100 },
      { title: "Browser", x: -10, y: 0, width: 2000, height: 1100 },
    ];
    expect(windowAt(wins, { x: 150, y: 150 }, 1920, 1080)?.title).toBe("Dialog");
    const browser = windowAt(wins, { x: 500, y: 500 }, 1920, 1080)!;
    expect(browser).toMatchObject({ title: "Browser", x: 0, y: 0, width: 1920, height: 1080 });
    expect(windowAt(wins, { x: 500, y: 1150 }, 1920, 1080)).toBeNull(); // below every window
  });
});
