import { t } from "@/i18n";
import { BatchExtras, extrasError } from "./BatchExtras";
import { cn } from "@/lib/utils";
import { AiModelGate } from "@/components/AiModel";
import { EditPanel } from "./EditPanel";
import { useLimits } from "@/license/store";
import { IMAGE_FORMATS, LOSSY, NO_ALPHA, PRESETS, activePreset, applyPreset, type Fit, type ImageOptions, type PresetId, type Resize } from "./presets";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const num = (v: string) => (v === "" ? undefined : Math.max(1, Math.floor(Number(v))));

function NumberInput({ label, value, onChange }: { label: string; value: number | undefined; onChange: (v: number | undefined) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input type="number" min={1} max={20000} value={value ?? ""} onChange={(e) => onChange(num(e.target.value))} className={cn(field, "w-24")} />
    </label>
  );
}

function ResizeFields({ resize, onChange }: { resize: Resize; onChange: (r: Resize) => void }) {
  switch (resize.mode) {
    case "percent":
      return <NumberInput label="%" value={resize.percent} onChange={(v) => onChange({ mode: "percent", percent: v ?? 100 })} />;
    case "max":
      return (
        <>
          <NumberInput label={t("image.width")} value={resize.width} onChange={(width) => onChange({ ...resize, width })} />
          <NumberInput label={t("image.height")} value={resize.height} onChange={(height) => onChange({ ...resize, height })} />
        </>
      );
    case "exact":
      return (
        <>
          <NumberInput label={t("image.width")} value={resize.width} onChange={(v) => onChange({ ...resize, width: v ?? 1 })} />
          <NumberInput label={t("image.height")} value={resize.height} onChange={(v) => onChange({ ...resize, height: v ?? 1 })} />
          <select aria-label={t("image.fit")} value={resize.fit} onChange={(e) => onChange({ ...resize, fit: e.target.value as Fit })} className={field}>
            {(["contain", "cover", "stretch"] as Fit[]).map((f) => (
              <option key={f} value={f}>
                {t(`image.fitModes.${f}`)}
              </option>
            ))}
          </select>
        </>
      );
    default:
      return null;
  }
}

function defaultResize(mode: Resize["mode"]): Resize {
  switch (mode) {
    case "percent":
      return { mode, percent: 50 };
    case "max":
      return { mode, width: 1920, height: 1920 };
    case "exact":
      return { mode, width: 1080, height: 1080, fit: "contain" };
    default:
      return { mode: "none" };
  }
}

/** True if the options can be sent (e.g. "max" needs at least one side). */
export function imageOptionsValid(o: ImageOptions): boolean {
  return !(o.resize.mode === "max" && !o.resize.width && !o.resize.height) && extrasError(o) === null;
}

export function ImageOptionsPanel({ value, onChange, file = null }: { value: ImageOptions; onChange: (o: ImageOptions) => void; file?: string | null }) {
  const set = (patch: Partial<ImageOptions>) => onChange({ ...value, ...patch });
  const ai = useLimits("image").ai;
  const preset = activePreset(value);

  return (
    <section aria-label={t("image.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{t("image.presets")}</span>
        {(Object.keys(PRESETS) as PresetId[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={preset === id}
            onClick={() => onChange(applyPreset(value, id))}
            className={cn(
              "rounded-full border px-3 py-1 text-xs focus-visible:outline-2 focus-visible:outline-primary",
              preset === id ? "border-primary bg-primary hover:bg-primary-hover text-primary-foreground" : "border-border hover:bg-muted",
            )}
          >
            {t(`image.presetNames.${id}`)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("image.format")}</span>
          <select value={value.format} onChange={(e) => set({ format: e.target.value as ImageOptions["format"] })} className={field}>
            {IMAGE_FORMATS.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
        </label>

        {LOSSY.has(value.format) && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("image.quality")}</span>
            <input type="range" min={1} max={100} value={value.quality} onChange={(e) => set({ quality: Number(e.target.value) })} className="accent-primary" />
            <span className="w-8 tabular-nums">{value.quality}</span>
          </label>
        )}

        {NO_ALPHA.has(value.format) && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("image.background")}</span>
            <input
              type="color"
              value={value.background}
              onChange={(e) => set({ background: e.target.value })}
              className="h-7 w-10 cursor-pointer rounded border border-border-strong"
            />
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("image.resize")}</span>
          <select value={value.resize.mode} onChange={(e) => set({ resize: defaultResize(e.target.value as Resize["mode"]) })} className={field}>
            {(["none", "percent", "max", "exact"] as const).map((m) => (
              <option key={m} value={m}>
                {t(`image.resizeModes.${m}`)}
              </option>
            ))}
          </select>
        </label>
        <ResizeFields resize={value.resize} onChange={(resize) => set({ resize })} />
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        {value.format === "pdf" && (
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("image.pdfMode")}</span>
            <select value={value.pdfMode} onChange={(e) => set({ pdfMode: e.target.value as ImageOptions["pdfMode"] })} className={field}>
              <option value="perImage">{t("image.pdfModes.perImage")}</option>
              <option value="combined">{t("image.pdfModes.combined")}</option>
            </select>
          </label>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.autoOrient} onChange={(e) => set({ autoOrient: e.target.checked })} className="accent-primary" />
          {t("image.autoOrient")}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.keepMetadata} onChange={(e) => set({ keepMetadata: e.target.checked })} className="accent-primary" />
          {t("image.keepMetadata")}
        </label>
        <span className="text-xs text-muted-foreground">
          {!value.keepMetadata
            ? t("image.metadataNote")
            : ["jpg", "png", "avif"].includes(value.format)
              ? t("image.metadataKept")
              : t("image.metadataUnsupported")}
        </span>
      </div>
      <EditPanel value={value} set={set} file={file} />
      <div className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("image.upscale")}</span>
          <select
            value={value.upscale ?? ""}
            onChange={(e) => set({ upscale: e.target.value ? (Number(e.target.value) as 2 | 4) : undefined })}
            className={field}
          >
            <option value="">{t("image.upscaleOff")}</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
          <span className="text-xs text-muted-foreground">{t("image.upscaleHint")}</span>
        </label>
        {value.upscale && <AiModelGate id="upscale" ai={ai} />}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!value.blurFaces} onChange={(e) => set({ blurFaces: e.target.checked })} className="accent-primary" />
          {t("image.blurFaces")}
          <span className="text-xs text-muted-foreground">{t("image.blurFacesHint")}</span>
        </label>
        {value.blurFaces && <AiModelGate id="faces" ai={ai} />}
      </div>
      <div className="flex flex-col gap-2 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!!value.removeBackground} onChange={(e) => set({ removeBackground: e.target.checked })} className="accent-primary" />
          {t("image.removeBg")}
          <span className="text-xs text-muted-foreground">{NO_ALPHA.has(value.format) ? t("image.removeBgColour") : t("image.removeBgHint")}</span>
        </label>
        {value.removeBackground && <AiModelGate id="background" ai={ai} />}
      </div>
      <BatchExtras value={value} set={set} />
    </section>
  );
}
