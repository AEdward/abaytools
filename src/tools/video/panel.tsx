import { api } from "@/lib/tauri";
import { useState } from "react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { AiModelGate } from "@/components/AiModel";
import { useLimits } from "@/license/store";
import {
  AUDIO_FORMATS,
  AUDIO_KBPS,
  RESOLUTIONS,
  VIDEO_FORMATS,
  isAudioFormat,
  parseTime,
  usesAudioBitrate,
  videoOptionsError,
  DEFAULT_AUTO_SUBTITLES,
  SUBTITLE_LANGUAGES,
  type AutoSubtitles,
  type Level,
  type OutFormat,
  type VideoOptions,
} from "./options";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";

/** Free-text time field ("1:30"); keeps what the user typed, reports parsed seconds. */
function TimeInput({ label, onChange }: { label: string; onChange: (secs: number | undefined) => void }) {
  const [text, setText] = useState("");
  const invalid = Number.isNaN(parseTime(text));
  return (
    <label className="flex items-center gap-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        value={text}
        placeholder="0:00"
        aria-invalid={invalid}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseTime(e.target.value));
        }}
        className={cn(field, "w-24 tabular-nums", invalid && "border-red-600")}
      />
    </label>
  );
}

export function VideoOptionsPanel({ value, onChange }: { value: VideoOptions; onChange: (o: VideoOptions) => void }) {
  const set = (patch: Partial<VideoOptions>) => onChange({ ...value, ...patch });
  const audioOnly = isAudioFormat(value.format);
  const error = videoOptionsError(value);
  const ai = useLimits("video").ai;
  const auto = value.autoSubtitles;
  const setAuto = (patch: Partial<AutoSubtitles>) => auto && set({ autoSubtitles: { ...auto, ...patch } });

  return (
    <section aria-label={t("video.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("video.format")}</span>
          <select value={value.format} onChange={(e) => set({ format: e.target.value as OutFormat })} className={field}>
            <optgroup label={t("video.videoFormats")}>
              {VIDEO_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {t(`video.formatNames.${f}`)}
                </option>
              ))}
            </optgroup>
            <optgroup label={t("video.audioFormats")}>
              {AUDIO_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {t(`video.formatNames.${f}`)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        {audioOnly && <span className="text-xs text-muted-foreground">{t("video.extractNote")}</span>}
      </div>

      {!audioOnly && (
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("video.resolution")}</span>
            <select
              value={value.resolution}
              onChange={(e) =>
                set({
                  resolution: e.target.value as VideoOptions["resolution"],
                })
              }
              className={field}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r}>
                  {r === "keep" ? t("video.keep") : `${r}p`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("video.fps")}</span>
            <select
              value={value.fps ?? ""}
              onChange={(e) =>
                set({
                  fps: e.target.value ? Number(e.target.value) : undefined,
                })
              }
              className={field}
            >
              <option value="">{t("video.keep")}</option>
              {[60, 30, 25, 24, 15, 10].map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          {value.format !== "gif" && (
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">{t("video.quality")}</span>
              <select
                value={value.quality.mode === "quality" ? value.quality.level : "bitrate"}
                onChange={(e) =>
                  set({
                    quality: e.target.value === "bitrate" ? { mode: "bitrate", kbps: 4000 } : { mode: "quality", level: e.target.value as Level },
                  })
                }
                className={field}
              >
                {(["high", "medium", "low"] as Level[]).map((l) => (
                  <option key={l} value={l}>
                    {t(`video.levels.${l}`)}
                  </option>
                ))}
                <option value="bitrate">{t("video.levels.bitrate")}</option>
              </select>
            </label>
          )}
          {value.format !== "gif" && value.quality.mode === "bitrate" && (
            <label className="flex items-center gap-1.5 text-sm">
              <input
                type="number"
                min={100}
                max={100000}
                aria-label={t("video.levels.bitrate")}
                value={value.quality.kbps}
                onChange={(e) =>
                  set({
                    quality: { mode: "bitrate", kbps: Number(e.target.value) },
                  })
                }
                className={cn(field, "w-24")}
              />
              <span className="text-muted-foreground">kbps</span>
            </label>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {usesAudioBitrate(value.format) && !value.removeAudio && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("video.audioBitrate")}</span>
            <select value={value.audioKbps} onChange={(e) => set({ audioKbps: Number(e.target.value) })} className={field}>
              {AUDIO_KBPS.map((k) => (
                <option key={k} value={k}>
                  {k} kbps
                </option>
              ))}
            </select>
          </label>
        )}
        {(audioOnly || (value.format !== "gif" && !value.removeAudio)) && (
          <label className="flex items-center gap-2 text-sm" title={t("video.normalizeHint")}>
            <input type="checkbox" checked={value.normalize} onChange={(e) => set({ normalize: e.target.checked })} className="accent-primary" />
            {t("video.normalize")}
          </label>
        )}
        {["mp4", "mkv", "webm"].includes(value.format) && (
          <label className="flex items-center gap-2 text-sm" title={t("codec.hint")}>
          <span className="text-muted-foreground">{t("codec.label")}</span>
          <select value={value.codec ?? "h264"} onChange={(e) => set({ codec: e.target.value as "h264" | "av1" })} className={field}>
            <option value="h264">{t("codec.h264")}</option>
            <option value="av1">{t("codec.av1")}</option>
          </select>
        </label>
        )}
        {!audioOnly && value.format !== "gif" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={value.removeAudio} onChange={(e) => set({ removeAudio: e.target.checked })} className="accent-primary" />
            {t("video.removeAudio")}
          </label>
        )}
      </div>

      {!audioOnly && !value.merge && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">{t("video.subtitles")}</span>
          {value.subtitles ? (
            <>
              <span className="max-w-xs truncate font-mono text-xs" title={value.subtitles}>
                {value.subtitles.split(/[\\/]/).pop()}
              </span>
              <button type="button" onClick={() => set({ subtitles: undefined })} className="text-primary underline">
                {t("video.subtitlesRemove")}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={async () => {
                const p = await api.pickSubtitles();
                if (p) set({ subtitles: p });
              }}
              className="rounded-md border border-border-strong px-3 py-1.5 hover:bg-muted"
            >
              {t("video.subtitlesAdd")}
            </button>
          )}
          <span className="text-xs text-muted-foreground">{t("video.subtitlesHint")}</span>
        </div>
      )}

      {!value.merge && (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={!!auto}
              onChange={(e) => set({ autoSubtitles: e.target.checked ? DEFAULT_AUTO_SUBTITLES : undefined })}
              className="accent-primary"
            />
            {t("video.auto.title")}
            <span className="text-xs text-muted-foreground">{t("video.auto.hint")}</span>
          </label>
          {auto && (
            <div className="ml-6 flex flex-col gap-2">
              <AiModelGate id={auto.model === "better" ? "speechBetter" : "speechStandard"} ai={ai} />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">{t("video.auto.language")}</span>
                  <select value={auto.language} onChange={(e) => setAuto({ language: e.target.value })} className={field}>
                    {SUBTITLE_LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {t(`video.auto.lang.${l}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">{t("video.auto.model")}</span>
                  <select value={auto.model} onChange={(e) => setAuto({ model: e.target.value as AutoSubtitles["model"] })} className={field}>
                    <option value="standard">{t("video.auto.standard")}</option>
                    <option value="better">{t("video.auto.better")}</option>
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={auto.translate} onChange={(e) => setAuto({ translate: e.target.checked })} className="accent-primary" />
                  {t("video.auto.translate")}
                </label>
              </div>
              {!audioOnly && !value.removeAudio && (
                <div className="flex flex-wrap items-center gap-4" role="radiogroup" aria-label={t("video.auto.output")}>
                  {(["file", "burn"] as const).map((m) => (
                    <label key={m} className="flex items-center gap-1.5">
                      <input type="radio" name="auto-subs-mode" checked={auto.mode === m} onChange={() => setAuto({ mode: m })} className="accent-primary" />
                      {t(`video.auto.${m}`)}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={value.merge} onChange={(e) => set({ merge: e.target.checked })} className="accent-primary" />
        {t("video.merge")}
        <span className="text-xs text-muted-foreground">{t("video.mergeHint")}</span>
      </label>

      {!value.merge && (
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-sm text-muted-foreground">{t("video.trim")}</span>
          <TimeInput label={t("video.start")} onChange={(start) => set({ trim: { ...value.trim, start } })} />
          <TimeInput label={t("video.end")} onChange={(end) => set({ trim: { ...value.trim, end } })} />
          <span className="text-xs text-muted-foreground">{t("video.trimHint")}</span>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {t(error)}
        </p>
      )}
    </section>
  );
}
