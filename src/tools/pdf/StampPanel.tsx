import { api } from "@/lib/tauri";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Edge, PdfOptions, StampSpec } from "./options";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const EDGES: Edge[] = ["bottomCenter", "bottomRight", "bottomLeft", "topCenter", "topRight", "topLeft"];
/** Where the signature goes: left/top of the image as a fraction of the page. */
const SPOTS: Record<string, { x: number; y: number }> = {
  bottomRight: { x: 0.62, y: 0.82 },
  bottomLeft: { x: 0.08, y: 0.82 },
  bottomCenter: { x: 0.375, y: 0.82 },
  middleRight: { x: 0.62, y: 0.45 },
  topRight: { x: 0.62, y: 0.06 },
};

type Stamp = Extract<PdfOptions, { op: "stamp" }>;

/** Options for the Page numbers, Watermark and Sign cards. */
export function StampPanel({ o, set }: { o: Stamp; set: (o: PdfOptions) => void }) {
  const spec = o.spec;
  const patch = (p: Partial<StampSpec>) => set({ ...o, spec: { ...spec, ...p } });

  if (o.card === "number") {
    const pn = spec.pageNumbers!;
    const setPn = (p: Partial<typeof pn>) => patch({ pageNumbers: { ...pn, ...p } });
    return (
      <div className="flex flex-col gap-3 text-sm">
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.stamp.format")}</span>
            <select value={pn.format} onChange={(e) => setPn({ format: e.target.value })} className={field}>
              {["{n}", "Page {n}", "Page {n} of {total}", "{n} / {total}", "- {n} -"].map((f) => (
                <option key={f} value={f}>
                  {f.replace("{n}", "3").replace("{total}", "12")}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.stamp.position")}</span>
            <select value={pn.position} onChange={(e) => setPn({ position: e.target.value as Edge })} className={field}>
              {EDGES.map((e) => (
                <option key={e} value={e}>
                  {t(`pdf.stamp.edges.${e}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.stamp.start")}</span>
            <input
              type="number"
              min={0}
              max={100000}
              value={pn.start}
              onChange={(e) =>
                setPn({
                  start: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                })
              }
              className={cn(field, "w-20")}
            />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={pn.skipFirst} onChange={(e) => setPn({ skipFirst: e.target.checked })} className="accent-primary" />
            {t("pdf.stamp.skipFirst")}
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {(["header", "footer"] as const).map((k) => (
            <label key={k} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={spec[k] !== undefined}
                onChange={(e) => patch({ [k]: e.target.checked ? "" : undefined })}
                className="accent-primary"
              />
              {t(`pdf.stamp.${k}`)}
              {spec[k] !== undefined && (
                <input
                  value={spec[k]}
                  maxLength={200}
                  onChange={(e) => patch({ [k]: e.target.value })}
                  aria-label={t(`pdf.stamp.${k}`)}
                  className={cn(field, "w-56")}
                />
              )}
            </label>
          ))}
        </div>
      </div>
    );
  }

  if (o.card === "watermark") {
    const w = spec.watermark!;
    return (
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("pdf.stamp.text")}</span>
          <input
            value={w.text}
            maxLength={200}
            placeholder={t("pdf.stamp.watermarkPlaceholder")}
            onChange={(e) => patch({ watermark: { ...w, text: e.target.value } })}
            className={cn(field, "w-56")}
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("pdf.stamp.opacity")}</span>
          <input
            type="range"
            min={5}
            max={60}
            value={Math.round(w.opacity * 100)}
            onChange={(e) =>
              patch({
                watermark: { ...w, opacity: Number(e.target.value) / 100 },
              })
            }
          />
          <span className="w-10 tabular-nums">{Math.round(w.opacity * 100)}%</span>
        </label>
        <span className="text-xs text-muted-foreground">{t("pdf.stamp.watermarkHint")}</span>
      </div>
    );
  }

  const s = spec.signature!;
  const setSig = (p: Partial<typeof s>) => patch({ signature: { ...s, ...p } });
  const spot = Object.entries(SPOTS).find(([, v]) => v.x === s.x && v.y === s.y)?.[0] ?? "bottomRight";
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={async () => {
            const p = await api.pickImage();
            if (p) setSig({ image: p });
          }}
          className="rounded-md border border-border-strong px-3 py-1.5 hover:bg-muted"
        >
          {s.image ? s.image.split(/[\\/]/).pop() : t("pdf.stamp.chooseSignature")}
        </button>
        <span className="text-xs text-muted-foreground">{t("pdf.stamp.signatureHint")}</span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("pdf.stamp.page")}</span>
          <select
            value={s.page === 0 ? "last" : s.page === 1 ? "first" : "n"}
            onChange={(e) =>
              setSig({
                page: e.target.value === "last" ? 0 : e.target.value === "first" ? 1 : 2,
              })
            }
            className={field}
          >
            <option value="last">{t("pdf.stamp.lastPage")}</option>
            <option value="first">{t("pdf.stamp.firstPage")}</option>
            <option value="n">{t("pdf.stamp.pageNumber")}</option>
          </select>
          {s.page > 1 && (
            <input
              type="number"
              min={2}
              value={s.page}
              onChange={(e) =>
                setSig({
                  page: Math.max(2, Math.floor(Number(e.target.value) || 2)),
                })
              }
              aria-label={t("pdf.stamp.pageNumber")}
              className={cn(field, "w-20")}
            />
          )}
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("pdf.stamp.position")}</span>
          <select value={spot} onChange={(e) => setSig(SPOTS[e.target.value])} className={field}>
            {Object.keys(SPOTS).map((k) => (
              <option key={k} value={k}>
                {t(`pdf.stamp.spots.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("pdf.stamp.size")}</span>
          <input type="range" min={10} max={50} value={Math.round(s.width * 100)} onChange={(e) => setSig({ width: Number(e.target.value) / 100 })} />
          <span className="w-10 tabular-nums">{Math.round(s.width * 100)}%</span>
        </label>
      </div>
    </div>
  );
}
