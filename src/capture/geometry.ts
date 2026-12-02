// Pure geometry for the capture overlay (unit-tested).
// The overlay shows a frozen screenshot of one monitor. CSS pixels on screen map to the
// screenshot's physical pixels by `scale` (= image width / window width, i.e. the DPI factor).

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

/** Rectangle spanned by a drag, whichever direction it went. */
export function dragRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** A drag this small is treated as a click (select the window under the cursor). */
export const isClick = (r: Rect) => r.width < 4 && r.height < 4;

/** CSS rect -> physical pixel rect inside the image, rounded and clamped to the image. */
export function toPhysical(r: Rect, scale: number, imageW: number, imageH: number): Rect {
  const x = Math.max(0, Math.round(r.x * scale));
  const y = Math.max(0, Math.round(r.y * scale));
  const right = Math.min(imageW, Math.round((r.x + r.width) * scale));
  const bottom = Math.min(imageH, Math.round((r.y + r.height) * scale));
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** Physical rect -> CSS rect (to draw a window highlight). */
export const toCss = (r: Rect, scale: number): Rect => ({ x: r.x / scale, y: r.y / scale, width: r.width / scale, height: r.height / scale });

/** Topmost window (list is in z-order, top first) containing the physical point, clipped to the monitor. */
export function windowAt<W extends Rect>(windows: W[], p: Point, monitorW: number, monitorH: number): W | null {
  const hit = windows.find((w) => p.x >= w.x && p.x < w.x + w.width && p.y >= w.y && p.y < w.y + w.height);
  if (!hit) return null;
  const x = Math.max(0, hit.x);
  const y = Math.max(0, hit.y);
  return { ...hit, x, y, width: Math.min(monitorW, hit.x + hit.width) - x, height: Math.min(monitorH, hit.y + hit.height) - y };
}
