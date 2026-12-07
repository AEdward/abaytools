import { useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { Scissors, Trash2, Volume2, VolumeX } from "lucide-react";
import { api, type Timeline } from "@/lib/tauri";
import { useJobs } from "@/store/jobs";
import { useOutputDir } from "@/components/OutputFolderPicker";
import { JobRow } from "@/components/JobRow";
import { baseName } from "@/components/FileList";
import { useLimits } from "@/license/store";
import { isFree } from "@/license/limits";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { SPEEDS, clock, initialSegments, outputDuration, playableTime, removeSegment, segmentAt, splitAt, toExport, updateSegment, type Segment } from "./segments";
import { friendlyError } from "@/lib/errors";

const btn = "inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";

/** Waveform drawn on a canvas from 0..1 peaks. */
function Waveform({ peaks }: { peaks: number[] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const { width, height } = c;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = getComputedStyle(c).color;
    const w = width / peaks.length;
    peaks.forEach((p, i) => {
      const h = Math.max(1, p * height);
      ctx.fillRect(i * w, (height - h) / 2, Math.max(1, w - 0.5), h);
    });
  }, [peaks]);
  return <canvas ref={ref} width={1200} height={48} aria-hidden className="h-12 w-full text-primary/70" />;
}

/** Simple editor: preview, timeline (thumbnails + waveform + parts), split/delete/speed/mute, export. */
export function Editor({ path }: { path: string }) {
  const [timeline, setTimeline] = useState<Timeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [segs, setSegs] = useState<Segment[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [quality, setQuality] = useState<"high" | "medium" | "low">("medium");
  const [intro, setIntro] = useState("");
  const [outro, setOutro] = useState("");
  const [cardSecs, setCardSecs] = useState(3);
  const video = useRef<HTMLVideoElement>(null);
  const outputDir = useOutputDir();
  const free = isFree(useLimits("recorder"));
  const allJobs = useJobs((s) => s.jobs);
  const jobs = useMemo(() => Object.values(allJobs).filter((j) => j.tool === "recorder" && j.inputs[0] === path), [allJobs, path]);

  useEffect(() => {
    let live = true;
    api
      .recorderTimeline(path)
      .then((tl) => {
        if (!live) return;
        setTimeline(tl);
        setSegs(initialSegments(tl.duration));
      })
      .catch((e) => live && setError(friendlyError(e)));
    return () => {
      live = false;
    };
  }, [path]);

  // Preview follows the edit: skip cut parts, play each part at its speed, mute muted parts.
  const onTime = () => {
    const v = video.current;
    if (!v) return;
    const next = playableTime(segs, v.currentTime);
    if (next === null) {
      v.pause();
    } else if (next !== v.currentTime) {
      v.currentTime = next;
    }
    const s = segmentAt(segs, v.currentTime);
    if (s) {
      v.playbackRate = s.speed;
      v.muted = s.muted;
    }
    setTime(v.currentTime);
  };

  if (error)
    return (
      <p role="alert" className="text-sm text-red-600">
        {error}
      </p>
    );
  if (!timeline) return <p className="text-sm text-muted-foreground">{t("recorder.loading")}</p>;

  const d = timeline.duration;
  const pct = (x: number) => `${(x / d) * 100}%`;
  const sel = segs.find((s) => s.id === selected) ?? null;
  const seek = (x: number) => {
    if (video.current) video.current.currentTime = x;
    setTime(x);
  };
  const exportNow = async () => {
    if (!outputDir) return;
    setError(null);
    try {
      await api.enqueueJobs("recorder", [path], { segments: toExport(segs), quality, ...titleCards(intro, outro, cardSecs) }, outputDir);
      useJobs.getState().sync(await api.listJobs());
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  return (
    <section aria-label={t("recorder.editor")} className="flex flex-col gap-3">
      <h2 className="truncate text-lg font-medium" title={path}>
        {baseName(path)}
      </h2>
      <video ref={video} src={convertFileSrc(path)} controls onTimeUpdate={onTime} onSeeked={onTime} className="max-h-[45vh] w-full rounded-lg bg-black" />

      <div className="flex flex-col gap-1">
        {/* Timeline: click to seek; parts on top, cut ranges show the dimmed thumbnails beneath. */}
        <div
          role="slider"
          tabIndex={0}
          aria-label={t("recorder.editor")}
          aria-valuemin={0}
          aria-valuemax={Math.round(d)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={clock(time)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") seek(Math.min(d, time + 1));
            if (e.key === "ArrowLeft") seek(Math.max(0, time - 1));
          }}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            seek(((e.clientX - r.left) / r.width) * d);
          }}
          className="relative cursor-pointer select-none overflow-hidden rounded-md border border-border focus-visible:outline-2 focus-visible:outline-primary"
        >
          <div className="flex h-14 opacity-40">
            {timeline.thumbnails.map((src, i) => (
              <img key={i} src={src} alt="" className="h-full min-w-0 flex-1 object-cover" />
            ))}
          </div>
          {timeline.hasAudio && <Waveform peaks={timeline.peaks} />}
          {segs.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-label={`${clock(s.start)}–${clock(s.end)}`}
              aria-pressed={s.id === selected}
              onClick={(e) => {
                e.stopPropagation();
                setSelected(s.id);
                seek(Math.max(s.start, Math.min(time, s.end - 0.01)));
              }}
              style={{ left: pct(s.start), width: pct(s.end - s.start) }}
              className={cn(
                "absolute inset-y-0 border-x border-primary/60 bg-primary/10 text-[10px] text-foreground",
                s.id === selected && "border-2 border-primary bg-primary/25",
              )}
            >
              <span className="absolute left-1 top-0.5">
                {s.speed !== 1 && `${s.speed}×`} {s.muted && "🔇"}
              </span>
            </button>
          ))}
          <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-red-600" style={{ left: pct(time) }} />
        </div>
        <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
          <span>{clock(time)}</span>
          <span>{t("recorder.partCount").replace("{n}", String(segs.length)).replace("{len}", clock(outputDuration(segs)))}</span>
          <span>{clock(d)}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setSegs(splitAt(segs, time))} className={btn}>
          <Scissors className="size-4" /> {t("recorder.split")}
        </button>
        <button
          type="button"
          disabled={!sel || segs.length === 1}
          onClick={() => {
            if (!sel) return;
            setSegs(removeSegment(segs, sel.id));
            setSelected(null);
          }}
          className={btn}
        >
          <Trash2 className="size-4" /> {t("recorder.remove")}
        </button>
        <label className="flex items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("recorder.speed")}</span>
          <select disabled={!sel} value={sel?.speed ?? 1} onChange={(e) => sel && setSegs(updateSegment(segs, sel.id, { speed: Number(e.target.value) }))} className={field}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}×
              </option>
            ))}
          </select>
        </label>
        <button type="button" disabled={!sel} onClick={() => sel && setSegs(updateSegment(segs, sel.id, { muted: !sel.muted }))} className={btn}>
          {sel?.muted ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
          {sel?.muted ? t("recorder.unmute") : t("recorder.mute")}
        </button>
        {!sel && <span className="text-xs text-muted-foreground">{t("recorder.selectHint")}</span>}
      </div>

      <div className="flex flex-col gap-2 border-t border-border pt-3 text-sm">
        <span className="font-semibold">{t("recorder.cards.title")}</span>
        <div className="flex flex-wrap items-start gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">{t("recorder.cards.intro")}</span>
            <textarea value={intro} rows={2} maxLength={200} placeholder={t("recorder.cards.introPlaceholder")} onChange={(e) => setIntro(e.target.value)} className={cn(field, "w-64")} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">{t("recorder.cards.outro")}</span>
            <textarea value={outro} rows={2} maxLength={200} placeholder={t("recorder.cards.outroPlaceholder")} onChange={(e) => setOutro(e.target.value)} className={cn(field, "w-64")} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">{t("recorder.cards.seconds")}</span>
            <input type="number" min={1} max={10} value={cardSecs} onChange={(e) => setCardSecs(Math.min(10, Math.max(1, Number(e.target.value) || 3)))} className={cn(field, "w-20")} />
          </label>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("recorder.quality")}</span>
          <select value={quality} onChange={(e) => setQuality(e.target.value as typeof quality)} className={field}>
            {(["high", "medium", "low"] as const).map((q) => (
              <option key={q} value={q}>
                {t(`recorder.qualities.${q}`)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={!outputDir}
          onClick={exportNow}
          className="rounded-md bg-primary hover:bg-primary-hover px-5 py-2 font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t("recorder.export")}
        </button>
        <span className="text-xs text-muted-foreground">
          {t("recorder.exportNote")} {free && t("recorder.watermarkNote")}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {jobs.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {jobs.map((j) => (
            <JobRow key={j.id} job={j} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Title cards for the export: only those with text, at most 4 lines. */
export function titleCards(intro: string, outro: string, seconds: number) {
  const card = (text: string) => (text.trim() ? { text: text.trim().split(/\r?\n/).slice(0, 4).join("\n"), seconds } : undefined);
  return { intro: card(intro), outro: card(outro) };
}
