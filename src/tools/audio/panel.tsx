import { t } from "@/i18n";
import { formatSize } from "@/lib/format";
import { AUDIO_FORMATS, KBPS, SAMPLE_RATES, estimateBytes, holdsCover, isLossless, type AudioFormat, type AudioOptions } from "./options";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";

function Pick<T extends string | number>({ label, value, options, name, onChange }: { label: string; value: T; options: T[]; name: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <select value={String(value)} onChange={(e) => onChange(options.find((o) => String(o) === e.target.value)!)} className={field}>
        {options.map((o) => (
          <option key={o} value={String(o)}>
            {name(o)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AudioOptionsPanel({ value, onChange }: { value: AudioOptions; onChange: (o: AudioOptions) => void }) {
  const set = (patch: Partial<AudioOptions>) => onChange({ ...value, ...patch });
  const f = value.format;
  const perMinute = estimateBytes(value, 60);

  return (
    <section aria-label={t("audio.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-4">
        <Pick label={t("audio.format")} value={f} options={AUDIO_FORMATS} name={(x) => t(`audio.formatNames.${x}`)} onChange={(format: AudioFormat) => set({ format })} />
        {isLossless(f) ? (
          <Pick label={t("audio.bits")} value={value.bits} options={[16, 24] as (16 | 24)[]} name={(b) => t(`audio.bitNames.${b}`)} onChange={(bits) => set({ bits })} />
        ) : (
          <Pick label={t("audio.quality")} value={value.kbps} options={KBPS} name={(k) => `${k} kbps${k === 192 ? ` (${t("audio.recommended")})` : ""}`} onChange={(kbps) => set({ kbps })} />
        )}
        {perMinute !== null && <span className="text-xs text-muted-foreground">{t("audio.perMinute").replace("{size}", formatSize(perMinute))}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {f !== "opus" && (
          <Pick
            label={t("audio.sampleRate")}
            value={value.sampleRate ?? 0}
            options={[0, ...SAMPLE_RATES]}
            name={(r) => (r === 0 ? t("audio.keep") : `${(r / 1000).toLocaleString("en")} kHz`)}
            onChange={(r) => set({ sampleRate: r || undefined })}
          />
        )}
        <Pick label={t("audio.channels")} value={value.channels ?? 0} options={[0, 1, 2]} name={(c) => t(`audio.channelNames.${c}`)} onChange={(c) => set({ channels: (c || undefined) as AudioOptions["channels"] })} />
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2" title={t("audio.keepTagsHint")}>
          <input type="checkbox" checked={value.keepTags} onChange={(e) => set({ keepTags: e.target.checked })} className="accent-primary" />
          {t(holdsCover(f) ? "audio.keepTagsCover" : "audio.keepTags")}
        </label>
        <label className="flex items-center gap-2" title={t("video.normalizeHint")}>
          <input type="checkbox" checked={value.normalize} onChange={(e) => set({ normalize: e.target.checked })} className="accent-primary" />
          {t("video.normalize")}
        </label>
      </div>
    </section>
  );
}
