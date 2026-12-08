import { t } from "@/i18n";
import { Lock } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { brand } from "@/config/brand";
import { isFree } from "@/license/limits";
import { useLimits } from "@/license/store";
import { cn } from "@/lib/utils";
import {
  AUDIO_KBPS,
  FPS_CAPS,
  MAX_HEIGHTS,
  PLATFORMS,
  TARGET_SIZES,
  activePlatform,
  compressOptionsError,
  type CompressOptions,
  type Level,
  type PlatformId,
} from "./options";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const chip = (on: boolean) =>
  cn(
    "rounded-full border px-3 py-1 text-xs focus-visible:outline-2 focus-visible:outline-primary",
    on ? "border-primary bg-primary hover:bg-primary-hover text-primary-foreground" : "border-border hover:bg-muted",
  );

export function CompressOptionsPanel({ value, onChange }: { value: CompressOptions; onChange: (o: CompressOptions) => void }) {
  const set = (patch: Partial<CompressOptions>) => onChange({ ...value, ...patch });
  const platform = activePlatform(value);
  // Platform presets are an "advanced preset" (spec §7.3): free users see them locked.
  const locked = isFree(useLimits("compress"));
  const mode = value.mode;
  const error = compressOptionsError(value);
  const customSize = mode.kind === "target" && !TARGET_SIZES.includes(mode.mb);
  const optNum = (v: string) => (v === "" ? undefined : Number(v));

  return (
    <section aria-label={t("compress.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">{t("compress.platforms")}</span>
        {(Object.keys(PLATFORMS) as PlatformId[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={platform === id}
            title={locked ? t("license.presetLocked") : undefined}
            onClick={() => (locked ? openUrl(brand.pricingUrl) : onChange(PLATFORMS[id]))}
            className={cn(chip(platform === id), "inline-flex items-center gap-1", locked && "opacity-70")}
          >
            {locked && <Lock className="size-3" aria-label={t("license.locked")} />}
            {t(`compress.platformNames.${id}`)}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("compress.mode")}</span>
          <select
            value={mode.kind}
            onChange={(e) => set({ mode: e.target.value === "target" ? { kind: "target", mb: 50 } : { kind: "quality", level: "medium" } })}
            className={field}
          >
            <option value="target">{t("compress.modes.target")}</option>
            <option value="quality">{t("compress.modes.quality")}</option>
          </select>
        </label>
        {mode.kind === "target" ? (
          <div role="group" aria-label={t("compress.size")} className="flex flex-wrap items-center gap-2">
            {TARGET_SIZES.map((mb) => (
              <button key={mb} type="button" aria-pressed={mode.mb === mb} onClick={() => set({ mode: { kind: "target", mb } })} className={chip(mode.mb === mb)}>
                {mb} MB
              </button>
            ))}
            <label className="flex items-center gap-1.5 text-sm">
              <span className={cn("text-muted-foreground", customSize && "text-foreground")}>{t("compress.custom")}</span>
              <input
                type="number"
                min={0.5}
                step={1}
                value={mode.mb}
                onChange={(e) => set({ mode: { kind: "target", mb: Number(e.target.value) } })}
                className={cn(field, "w-24")}
              />
              <span className="text-muted-foreground">MB</span>
            </label>
          </div>
        ) : (
          <div role="group" aria-label={t("compress.modes.quality")} className="flex gap-2">
            {(["high", "medium", "low"] as Level[]).map((level) => (
              <button key={level} type="button" aria-pressed={mode.level === level} onClick={() => set({ mode: { kind: "quality", level } })} className={chip(mode.level === level)}>
                {t(`compress.levels.${level}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("compress.maxResolution")}</span>
          <select value={value.maxHeight ?? ""} onChange={(e) => set({ maxHeight: optNum(e.target.value) })} className={field}>
            <option value="">{t("compress.keep")}</option>
            {MAX_HEIGHTS.map((h) => (
              <option key={h} value={h}>
                {h}p
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("compress.maxFps")}</span>
          <select value={value.maxFps ?? ""} onChange={(e) => set({ maxFps: optNum(e.target.value) })} className={field}>
            <option value="">{t("compress.keep")}</option>
            {FPS_CAPS.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("compress.audio")}</span>
          <select value={value.audioKbps} onChange={(e) => set({ audioKbps: Number(e.target.value) })} className={field}>
            {AUDIO_KBPS.map((k) => (
              <option key={k} value={k}>
                {k} kbps
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm" title={t("codec.hint")}>
          <span className="text-muted-foreground">{t("codec.label")}</span>
          <select value={value.codec ?? "h264"} onChange={(e) => set({ codec: e.target.value as "h264" | "av1" })} className={field}>
            <option value="h264">{t("codec.h264")}</option>
            <option value="av1">{t("codec.av1")}</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t("compress.outputNote")}</p>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {t(error)}
        </p>
      )}
    </section>
  );
}
