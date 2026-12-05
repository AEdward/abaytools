import { api } from "@/lib/tauri";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { renamePreview, type ImageOptions, type MarkPosition, type Watermark } from "./presets";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const POSITIONS: MarkPosition[] = ["bottomRight", "bottomLeft", "topRight", "topLeft", "center"];

/** Watermark (text or logo) and batch renaming for the Image Converter. */
export function BatchExtras({ value, set }: { value: ImageOptions; set: (p: Partial<ImageOptions>) => void }) {
  const w = value.watermark;
  const setMark = (p: Partial<Watermark>) => w && set({ watermark: { ...w, ...p } as Watermark });
  const kind = w?.kind ?? "none";

  return (
    <div className="flex flex-col gap-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-semibold">{t("image.watermark.title")}</span>
        <select
          aria-label={t("image.watermark.title")}
          value={kind}
          onChange={(e) => {
            const k = e.target.value;
            if (k === "none") set({ watermark: undefined });
            else if (k === "text")
              set({
                watermark: {
                  kind: "text",
                  text: "",
                  size: 4,
                  opacity: 0.6,
                  position: "bottomRight",
                  color: "#ffffff",
                },
              });
            else
              set({
                watermark: {
                  kind: "image",
                  path: "",
                  size: 20,
                  opacity: 0.6,
                  position: "bottomRight",
                },
              });
          }}
          className={field}
        >
          <option value="none">{t("image.watermark.none")}</option>
          <option value="text">{t("image.watermark.text")}</option>
          <option value="image">{t("image.watermark.logo")}</option>
        </select>
        {w?.kind === "text" && (
          <>
            <input
              value={w.text}
              maxLength={200}
              placeholder={t("image.watermark.textPlaceholder")}
              onChange={(e) => setMark({ text: e.target.value })}
              aria-label={t("image.watermark.text")}
              className={cn(field, "w-56")}
            />
            <input
              type="color"
              value={w.color}
              onChange={(e) => setMark({ color: e.target.value })}
              aria-label={t("image.watermark.color")}
              className="h-8 w-10 rounded"
            />
          </>
        )}
        {w?.kind === "image" && (
          <button
            type="button"
            onClick={async () => {
              const p = await api.pickImage();
              if (p) setMark({ path: p });
            }}
            className="rounded-md border border-border-strong px-3 py-1.5 hover:bg-muted"
          >
            {w.path ? w.path.split(/[\\/]/).pop() : t("image.watermark.chooseLogo")}
          </button>
        )}
      </div>
      {w && (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t("image.watermark.position")}</span>
            <select value={w.position} onChange={(e) => setMark({ position: e.target.value as MarkPosition })} className={field}>
              {POSITIONS.map((p) => (
                <option key={p} value={p}>
                  {t(`image.watermark.positions.${p}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t("image.watermark.size")}</span>
            <input type="range" min={1} max={w.kind === "text" ? 20 : 60} value={w.size} onChange={(e) => setMark({ size: Number(e.target.value) })} />
            <span className="w-10 tabular-nums">{w.size}%</span>
          </label>
          <label className="flex items-center gap-1.5">
            <span className="text-muted-foreground">{t("image.watermark.opacity")}</span>
            <input type="range" min={10} max={100} value={Math.round(w.opacity * 100)} onChange={(e) => setMark({ opacity: Number(e.target.value) / 100 })} />
            <span className="w-10 tabular-nums">{Math.round(w.opacity * 100)}%</span>
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 font-semibold">
          <input
            type="checkbox"
            checked={value.rename !== undefined}
            onChange={(e) => set({ rename: e.target.checked ? "{name}-{n}" : undefined })}
            className="accent-primary"
          />
          {t("image.rename.title")}
        </label>
        {value.rename !== undefined && (
          <>
            <input
              value={value.rename}
              maxLength={120}
              onChange={(e) => set({ rename: e.target.value })}
              aria-label={t("image.rename.title")}
              className={cn(field, "w-48 font-mono")}
            />
            <span className="text-xs text-muted-foreground">
              {t("image.rename.hint")} {t("image.rename.example").replace("{example}", renamePreview(value.rename, "IMG_2041", 0, 12))}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/** Problem with the extras as an i18n key, or null. */
export function extrasError(o: ImageOptions): string | null {
  if (o.watermark?.kind === "text" && !o.watermark.text.trim()) return "image.watermark.needText";
  if (o.watermark?.kind === "image" && !o.watermark.path) return "image.watermark.needLogo";
  if (o.rename !== undefined && !o.rename.trim()) return "image.rename.needPattern";
  return null;
}
