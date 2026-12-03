import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  ArrowUpRight,
  Circle,
  Crop,
  EyeOff,
  Hash,
  Highlighter,
  Lock,
  Minus,
  Pencil,
  Redo2,
  Square,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/tauri";
import { brand } from "@/config/brand";
import { baseName } from "@/components/FileList";
import { useLimits } from "@/license/store";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import {
  COLORS,
  FREE_TOOLS,
  TOOLS,
  WIDTHS,
  addShape,
  draw,
  drawShape,
  emptyHistory,
  exportPng,
  nextStep,
  rectOf,
  redo,
  setCrop,
  undo,
  type History,
  type Point,
  type Shape,
  type Tool,
} from "./annotateModel";
import { friendlyError } from "@/lib/errors";

const ICONS: Record<Tool, LucideIcon> = {
  arrow: ArrowUpRight,
  rect: Square,
  ellipse: Circle,
  line: Minus,
  pen: Pencil,
  highlight: Highlighter,
  text: Type,
  step: Hash,
  blur: EyeOff,
  crop: Crop,
};
const btn = "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
let ids = 1;

/** Annotate a picture: shapes, text, steps, blur, crop; saves "<name> (edited).png" and copies it. */
export function Annotate({ path, onClose }: { path: string; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [h, setH] = useState<History>(emptyHistory);
  const [tool, setTool] = useState<Tool>("arrow");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(WIDTHS[1]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [cropDraft, setCropDraft] = useState<{ a: Point; b: Point } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  /** Text being typed: where (image px + screen px) and what. */
  const [typing, setTyping] = useState<{ p: Point; left: number; top: number; value: string } | null>(null);
  const full = useLimits("screenshot").annotateFull;

  useEffect(() => {
    let live = true;
    api
      .imageDataUrl(path)
      .then((url) => {
        const i = new Image();
        i.onload = () => live && setImg(i);
        i.src = url;
      })
      .catch((e) => live && setError(friendlyError(e)));
    return () => {
      live = false;
    };
  }, [path]);

  // Redraw: picture, saved shapes, the shape being drawn, and the crop frame.
  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !img) return;
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    draw(ctx, img, h.present);
    if (draft) drawShape(ctx, draft);
    const crop = cropDraft ? rectOf(cropDraft.a, cropDraft.b) : h.crop;
    if (crop) {
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.beginPath();
      ctx.rect(0, 0, c.width, c.height);
      ctx.rect(crop.x, crop.y, crop.width, crop.height);
      ctx.fill("evenodd");
      ctx.strokeStyle = "#ffffff";
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(crop.x, crop.y, crop.width, crop.height);
      ctx.restore();
    }
  }, [img, h, draft, cropDraft]);

  const toImage = (e: React.PointerEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.current!.width, y: ((e.clientY - r.top) / r.height) * canvas.current!.height };
  };

  const onDown = (e: React.PointerEvent) => {
    if (!img) return;
    const p = toImage(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === "crop") return setCropDraft({ a: p, b: p });
    if (tool === "text") {
      const box = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
      setTyping({ p, left: e.clientX - box.left, top: e.clientY - box.top, value: "" });
      return;
    }
    if (tool === "step") return setH(addShape(h, { id: ids++, tool, color, width, points: [p], n: nextStep(h.present) }));
    setDraft({ id: ids++, tool, color, width, points: [p, p] });
  };
  const commitText = () => {
    if (typing?.value.trim()) setH(addShape(h, { id: ids++, tool: "text", color, width, points: [typing.p], text: typing.value }));
    setTyping(null);
  };
  const onMove = (e: React.PointerEvent) => {
    const p = toImage(e);
    if (cropDraft) return setCropDraft({ ...cropDraft, b: p });
    if (!draft) return;
    setDraft({ ...draft, points: draft.tool === "pen" || draft.tool === "highlight" ? [...draft.points, p] : [draft.points[0], p] });
  };
  const onUp = () => {
    if (cropDraft) {
      const r = rectOf(cropDraft.a, cropDraft.b);
      setH(setCrop(h, r.width >= 4 && r.height >= 4 ? r : null));
      setCropDraft(null);
      return;
    }
    if (draft) {
      const [a, b] = draft.points;
      const moved = draft.points.length > 2 || Math.hypot(b.x - a.x, b.y - a.y) > 3;
      if (moved) setH(addShape(h, draft));
      setDraft(null);
    }
  };

  const save = useCallback(async () => {
    if (!canvas.current || !img) return;
    // Export without the crop frame: redraw clean first.
    const ctx = canvas.current.getContext("2d")!;
    draw(ctx, img, h.present);
    try {
      const out = await api.saveAnnotated(path, exportPng(canvas.current, h.crop));
      setSaved(out);
    } catch (e) {
      setError(friendlyError(e));
    }
    setH({ ...h }); // redraw the crop frame
  }, [h, img, path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "z") setH((x) => undo(x));
      if (e.key === "y") setH((x) => redo(x));
      if (e.key === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);

  if (error)
    return (
      <p role="alert" className="text-sm text-red-600">
        {error}
      </p>
    );

  return (
    <section aria-label={t("annotate.title")} className="flex flex-col gap-3">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto truncate text-lg font-medium" title={path}>
          {t("annotate.title")}: {baseName(path)}
        </h2>
        <button type="button" onClick={onClose} className={btn}>
          {t("annotate.close")}
        </button>
      </header>

      <div role="toolbar" aria-label={t("annotate.tools")} className="flex flex-wrap items-center gap-1">
        {TOOLS.map((id) => {
          const Icon = ICONS[id];
          const locked = !full && !FREE_TOOLS.has(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={tool === id}
              title={locked ? t("annotate.locked") : t(`annotate.toolNames.${id}`)}
              onClick={() => (locked ? openUrl(brand.pricingUrl) : setTool(id))}
              className={cn(
                "relative rounded-md p-2 focus-visible:outline-2 focus-visible:outline-primary",
                tool === id ? "bg-primary hover:bg-primary-hover text-primary-foreground" : "hover:bg-muted",
                locked && "opacity-50",
              )}
            >
              <Icon className="size-4" />
              <span className="sr-only">{t(`annotate.toolNames.${id}`)}</span>
              {locked && <Lock className="absolute right-0.5 bottom-0.5 size-2.5" />}
            </button>
          );
        })}
        <span className="mx-2 h-6 w-px bg-border" />
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            aria-pressed={color === c}
            onClick={() => setColor(c)}
            className={cn("size-6 rounded-full border border-border focus-visible:outline-2 focus-visible:outline-primary", color === c && "ring-2 ring-primary ring-offset-2")}
            style={{ background: c }}
          />
        ))}
        <span className="mx-2 h-6 w-px bg-border" />
        <select aria-label={t("annotate.width")} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="rounded-md border border-border-strong bg-background px-2 py-1 text-sm">
          {WIDTHS.map((w, i) => (
            <option key={w} value={w}>
              {t(`annotate.widths.${i}`)}
            </option>
          ))}
        </select>
        <span className="mx-2 h-6 w-px bg-border" />
        <button type="button" aria-label={t("annotate.undo")} disabled={!h.past.length} onClick={() => setH(undo(h))} className="rounded-md p-2 hover:bg-muted disabled:opacity-40">
          <Undo2 className="size-4" />
        </button>
        <button type="button" aria-label={t("annotate.redo")} disabled={!h.future.length} onClick={() => setH(redo(h))} className="rounded-md p-2 hover:bg-muted disabled:opacity-40">
          <Redo2 className="size-4" />
        </button>
      </div>

      <div className="relative overflow-auto rounded-lg border border-border bg-muted p-2">
        {typing && (
          <textarea
            autoFocus
            aria-label={t("annotate.textPrompt")}
            value={typing.value}
            onChange={(e) => setTyping({ ...typing, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                commitText();
              }
              if (e.key === "Escape") setTyping(null);
            }}
            onBlur={commitText}
            placeholder={t("annotate.textPrompt")}
            style={{ left: typing.left, top: typing.top, color }}
            className="absolute z-10 min-w-48 rounded border-2 border-primary bg-white/95 px-1 py-0.5 text-sm font-semibold shadow"
          />
        )}
        <canvas
          ref={canvas}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          className="mx-auto block max-h-[65vh] max-w-full cursor-crosshair touch-none object-contain"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={!img} className="rounded-md bg-primary hover:bg-primary-hover px-5 py-2 font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {t("annotate.save")}
        </button>
        {h.crop && (
          <button type="button" onClick={() => setH(setCrop(h, null))} className={btn}>
            {t("annotate.removeCrop")}
          </button>
        )}
        <span className="text-xs text-muted-foreground">{t("annotate.saveNote")}</span>
        {saved && (
          <span role="status" className="text-sm">
            {t("annotate.saved")}{" "}
            <button type="button" onClick={() => revealItemInDir(saved)} className="text-primary hover:underline">
              {t("jobs.showInFolder")}
            </button>
          </span>
        )}
      </div>
    </section>
  );
}
