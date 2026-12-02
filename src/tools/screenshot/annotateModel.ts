// Annotate editor model: shapes in image pixels, undo/redo, drawing. Pure apart from `draw`.

export type Tool = "arrow" | "rect" | "ellipse" | "line" | "pen" | "highlight" | "text" | "step" | "blur" | "crop";
export interface Point {
  x: number;
  y: number;
}
export interface Shape {
  id: number;
  tool: Exclude<Tool, "crop">;
  color: string;
  width: number;
  /** Two points (from, to) for most tools; many for pen/highlight; one for text/step. */
  points: Point[];
  text?: string;
  /** Step number (1, 2, 3...). */
  n?: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const TOOLS: Tool[] = ["arrow", "rect", "ellipse", "line", "pen", "highlight", "text", "step", "blur", "crop"];
/** Free version tools; the rest need a subscription (spec: "basic annotate" is free). */
export const FREE_TOOLS: ReadonlySet<Tool> = new Set<Tool>(["arrow", "rect", "text", "crop"]);
export const COLORS = ["#e5484d", "#f5a524", "#30a46c", "#1f6feb", "#8e4ec6", "#111111", "#ffffff"];
export const WIDTHS = [2, 4, 8];

// ---------- history ----------

export interface History {
  past: Shape[][];
  present: Shape[];
  future: Shape[][];
  crop: Rect | null;
}
export const emptyHistory = (): History => ({ past: [], present: [], future: [], crop: null });

export const commit = (h: History, shapes: Shape[]): History => ({ past: [...h.past, h.present], present: shapes, future: [], crop: h.crop });
export const addShape = (h: History, s: Shape) => commit(h, [...h.present, s]);
export const undo = (h: History): History =>
  h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future], crop: h.crop } : h;
export const redo = (h: History): History =>
  h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1), crop: h.crop } : h;
export const setCrop = (h: History, crop: Rect | null): History => ({ ...h, crop });

/** Next number for the "step" tool. */
export const nextStep = (shapes: Shape[]) => shapes.filter((s) => s.tool === "step").reduce((m, s) => Math.max(m, s.n ?? 0), 0) + 1;

export function rectOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Two arrowhead points for an arrow from `a` to `b`. */
export function arrowHead(a: Point, b: Point, size: number): [Point, Point] {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const spread = Math.PI / 7;
  return [
    { x: b.x - size * Math.cos(ang - spread), y: b.y - size * Math.sin(ang - spread) },
    { x: b.x - size * Math.cos(ang + spread), y: b.y - size * Math.sin(ang + spread) },
  ];
}

// ---------- drawing ----------

/** Pixelates a region of what is already on the canvas (the picture and shapes under it). */
function pixelate(ctx: CanvasRenderingContext2D, r: Rect, block: number) {
  const { x, y, width: w, height: h } = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
  if (w < 2 || h < 2) return;
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.ceil(w / block));
  small.height = Math.max(1, Math.ceil(h / block));
  const sctx = small.getContext("2d")!;
  sctx.drawImage(ctx.canvas, x, y, w, h, 0, 0, small.width, small.height);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
  ctx.restore();
}

export function drawShape(ctx: CanvasRenderingContext2D, s: Shape) {
  const [a, b] = s.points;
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (s.tool) {
    case "blur": {
      // Blocks scale with the area so text is unreadable at any size.
      const r = rectOf(a, b ?? a);
      pixelate(ctx, r, Math.max(8, Math.round(Math.min(r.width, r.height) / 8)));
      break;
    }
    case "rect": {
      const r = rectOf(a, b ?? a);
      ctx.strokeRect(r.x, r.y, r.width, r.height);
      break;
    }
    case "ellipse": {
      const r = rectOf(a, b ?? a);
      ctx.beginPath();
      ctx.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "line":
    case "arrow": {
      const to = b ?? a;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      if (s.tool === "arrow") {
        const [h1, h2] = arrowHead(a, to, 6 + s.width * 3);
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(h1.x, h1.y);
        ctx.lineTo(h2.x, h2.y);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case "pen":
    case "highlight": {
      if (s.tool === "highlight") {
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = s.width * 5;
        ctx.lineCap = "square";
      }
      ctx.beginPath();
      s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      break;
    }
    case "text": {
      const size = 12 + s.width * 4;
      ctx.font = `600 ${size}px system-ui, "Nyala", "Ebrima", sans-serif`;
      ctx.textBaseline = "top";
      const lines = (s.text ?? "").split("\n");
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = s.color === "#ffffff" ? "#111111" : "#ffffff";
      ctx.fillRect(a.x - 4, a.y - 3, w + 8, lines.length * size * 1.25 + 6);
      ctx.globalAlpha = 1;
      ctx.fillStyle = s.color;
      lines.forEach((l, i) => ctx.fillText(l, a.x, a.y + i * size * 1.25));
      break;
    }
    case "step": {
      const r = 12 + s.width * 2;
      ctx.beginPath();
      ctx.arc(a.x, a.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = s.color === "#ffffff" ? "#111111" : "#ffffff";
      ctx.font = `700 ${r * 1.1}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(s.n ?? 1), a.x, a.y + 1);
      break;
    }
  }
  ctx.restore();
}

/** Picture + shapes, in order (blur pixelates whatever is under it at that point). */
export function draw(ctx: CanvasRenderingContext2D, img: CanvasImageSource, shapes: Shape[]) {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(img, 0, 0);
  shapes.forEach((s) => drawShape(ctx, s));
}

/** Final PNG: the drawing, cut to the crop rectangle if there is one. Returns base64 (no prefix). */
export function exportPng(canvas: HTMLCanvasElement, crop: Rect | null): string {
  let out = canvas;
  if (crop && crop.width >= 2 && crop.height >= 2) {
    out = document.createElement("canvas");
    out.width = Math.round(crop.width);
    out.height = Math.round(crop.height);
    out.getContext("2d")!.drawImage(canvas, Math.round(crop.x), Math.round(crop.y), out.width, out.height, 0, 0, out.width, out.height);
  }
  return out.toDataURL("image/png").split(",")[1];
}
