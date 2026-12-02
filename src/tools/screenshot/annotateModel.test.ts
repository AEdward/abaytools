import { describe, expect, it } from "vitest";
import { FREE_TOOLS, addShape, arrowHead, emptyHistory, nextStep, rectOf, redo, setCrop, undo, type Shape } from "./annotateModel";

const shape = (id: number, tool: Shape["tool"], n?: number): Shape => ({ id, tool, color: "#e5484d", width: 4, points: [{ x: 0, y: 0 }], n });

describe("annotate history", () => {
  it("undo and redo walk the history; a new shape clears redo", () => {
    let h = emptyHistory();
    h = addShape(h, shape(1, "arrow"));
    h = addShape(h, shape(2, "rect"));
    expect(h.present.map((s) => s.id)).toEqual([1, 2]);
    h = undo(h);
    expect(h.present.map((s) => s.id)).toEqual([1]);
    h = redo(h);
    expect(h.present.map((s) => s.id)).toEqual([1, 2]);
    h = undo(undo(h));
    expect(h.present).toEqual([]);
    expect(undo(h)).toBe(h);
    h = addShape(h, shape(3, "text"));
    expect(h.future).toEqual([]);
    expect(redo(h)).toBe(h);
  });

  it("crop survives undo", () => {
    let h = addShape(emptyHistory(), shape(1, "arrow"));
    h = setCrop(h, { x: 1, y: 2, width: 3, height: 4 });
    expect(undo(h).crop).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});

describe("annotate helpers", () => {
  it("numbers steps 1, 2, 3 even after deletions", () => {
    expect(nextStep([])).toBe(1);
    expect(nextStep([shape(1, "step", 1), shape(2, "arrow"), shape(3, "step", 4)])).toBe(5);
  });
  it("rects and arrowheads", () => {
    expect(rectOf({ x: 10, y: 10 }, { x: 0, y: 5 })).toEqual({ x: 0, y: 5, width: 10, height: 5 });
    const [h1, h2] = arrowHead({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
    expect(h1.x).toBeLessThan(100);
    expect(h1.y).toBeCloseTo(-h2.y);
  });
  it("free version: arrow, box, text and crop only", () => {
    expect([...FREE_TOOLS].sort()).toEqual(["arrow", "crop", "rect", "text"]);
  });
});
