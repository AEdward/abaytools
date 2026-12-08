import { useEffect, useRef, useState } from "react";
import { Crop, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw } from "lucide-react";
import { api, inTauri } from "@/lib/tauri";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { CropBox, ImageOptions } from "./presets";

const btn = "flex items-center gap-1.5 rounded-md border border-border-strong px-2.5 py-1.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";
const RATIOS: Array<[string, number | null]> = [["free", null], ["1:1", 1], ["4:3", 4 / 3], ["3:2", 3 / 2], ["16:9", 16 / 9], ["9:16", 9 / 16]];
const FULL: CropBox = { x: 0, y: 0, w: 1, h: 1 };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The biggest centred box with this width/height ratio, in shares of a picture of size iw×ih. Pure. */
export function centredBox(ratio: number, iw: number, ih: number): CropBox {
  const pic = iw / ih;
  return ratio > pic ? { x: 0, y: (1 - pic / ratio) / 2, w: 1, h: pic / ratio } : { x: (1 - ratio / pic) / 2, y: 0, w: ratio / pic, h: 1 };
}

/**
 * Rotate / flip / crop for the whole batch. The crop box is drawn on the first picture and
 * applied to every picture as the same share of its size.
 */
export function EditPanel({ value, set, file }: { value: ImageOptions; set: (p: Partial<ImageOptions>) => void; file: string | null }) {
  const [src, setSrc] = useState<{ file: string; url: string } | null>(null);
  const [ratio, setRatio] = useState<string>("free");
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | "new"; sx: number; sy: number; start: CropBox } | null>(null);
  const crop = value.crop;
  const url = src?.file === file ? src.url : null;

  useEffect(() => {
    if (!crop || !file || !inTauri()) return;
    let live = true;
    api.imageDataUrl(file).then((u) => live && setSrc({ file, url: u })).catch(() => {});
    return () => {
      live = false;
    };
  }, [crop, file]);

  const turn = (d: number) => set({ rotate: (((value.rotate ?? 0) + d) % 360 + 360) % 360 });
  const point = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
  };
  const ratioValue = RATIOS.find(([k]) => k === ratio)?.[1] ?? null;
  const aspect = () => {
    const img = box.current?.querySelector("img");
    return img ? img.naturalWidth / img.naturalHeight : 1;
  };
  const down = (e: React.PointerEvent) => {
    if (!crop) return;
    const p = point(e);
    const inside = p.x >= crop.x && p.x <= crop.x + crop.w && p.y >= crop.y && p.y <= crop.y + crop.h;
    drag.current = { mode: inside ? "move" : "new", sx: p.x, sy: p.y, start: crop };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    if (d.mode === "move") {
      const x = clamp(d.start.x + p.x - d.sx, 0, 1 - d.start.w);
      const y = clamp(d.start.y + p.y - d.sy, 0, 1 - d.start.h);
      set({ crop: { ...d.start, x, y } });
      return;
    }
    let w = Math.abs(p.x - d.sx);
    let h = Math.abs(p.y - d.sy);
    if (ratioValue) h = Math.min((w * aspect()) / ratioValue, 1); // keep the chosen shape
    const x = clamp(Math.min(p.x, d.sx), 0, 1);
    const y = clamp(p.y < d.sy ? d.sy - h : d.sy, 0, 1);
    w = Math.min(w, 1 - x);
    h = Math.min(h, 1 - y);
    if (w > 0.01 && h > 0.01) set({ crop: { x, y, w, h } });
  };
  const pickRatio = (k: string, r: number | null) => {
    setRatio(k);
    if (r) set({ crop: centredBox(r, aspect(), 1) });
  };

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{t("image.edit.title")}</span>
        <button type="button" className={btn} onClick={() => turn(-90)} aria-label={t("image.edit.left")}><RotateCcw className="size-4" /></button>
        <button type="button" className={btn} onClick={() => turn(90)} aria-label={t("image.edit.right")}><RotateCw className="size-4" /></button>
        <button type="button" className={cn(btn, value.flipH && "border-primary bg-primary-tint")} aria-pressed={!!value.flipH} onClick={() => set({ flipH: !value.flipH })}>
          <FlipHorizontal2 className="size-4" /> {t("image.edit.flipH")}
        </button>
        <button type="button" className={cn(btn, value.flipV && "border-primary bg-primary-tint")} aria-pressed={!!value.flipV} onClick={() => set({ flipV: !value.flipV })}>
          <FlipVertical2 className="size-4" /> {t("image.edit.flipV")}
        </button>
        <button type="button" className={cn(btn, crop && "border-primary bg-primary-tint")} aria-pressed={!!crop} onClick={() => set({ crop: crop ? undefined : FULL })}>
          <Crop className="size-4" /> {t("image.edit.crop")}
        </button>
        {(value.rotate ?? 0) !== 0 && <span className="text-muted-foreground">{t("image.edit.turned").replace("{deg}", String(value.rotate))}</span>}
      </div>

      {crop && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {RATIOS.map(([k, r]) => (
              <button key={k} type="button" onClick={() => pickRatio(k, r)} className={cn("rounded-full border px-2.5 py-0.5 text-xs", ratio === k ? "border-primary bg-primary-tint text-primary" : "border-border")}>
                {k === "free" ? t("image.edit.free") : k}
              </button>
            ))}
            <span className="text-xs text-muted-foreground">{t("image.edit.cropHint")}</span>
          </div>
          {!file ? (
            <p className="text-muted-foreground">{t("image.edit.addFirst")}</p>
          ) : !url ? (
            <p className="text-muted-foreground">{t("image.edit.loading")}</p>
          ) : (
            <div ref={box} className="relative w-fit max-w-full touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = null)}>
              <img src={url} alt="" draggable={false} className="block max-h-80 max-w-full" />
              {/* Dim everything outside the crop. */}
              <div
                className="pointer-events-none absolute border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.5)] outline outline-1 outline-black/40"
                style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
              />
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t("image.edit.batchNote")}</p>
        </div>
      )}
    </div>
  );
}
