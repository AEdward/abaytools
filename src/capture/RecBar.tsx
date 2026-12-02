import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Circle, Pause, Play, Square } from "lucide-react";
import { api } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { clock } from "@/tools/recorder/segments";

/** Floating bar during a quick recording (hidden from the recording itself). */
export function RecBar() {
  const [tick, setTick] = useState<{ state: "recording" | "paused"; elapsed: number; limit: number | null }>({ state: "recording", elapsed: 0, limit: null });
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    const off = listen<typeof tick>("recorder://tick", (e) => setTick(e.payload));
    return () => {
      off.then((f) => f());
    };
  }, []);

  const paused = tick.state === "paused";
  const iconBtn = "rounded-md p-1.5 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-50";
  return (
    <div data-tauri-drag-region className="flex h-screen items-center gap-3 rounded-lg bg-neutral-900 px-3 text-sm text-white select-none">
      <Circle className={cn("size-3 fill-current", paused ? "text-neutral-400" : "animate-pulse text-red-500")} />
      <span data-tauri-drag-region className="font-medium tabular-nums">
        {stopping ? t("recorder.saving") : clock(tick.elapsed)}
      </span>
      {tick.limit && !stopping && <span className="text-xs text-neutral-400 tabular-nums">/ {clock(tick.limit)}</span>}
      <div className="ml-auto flex gap-1">
        <button type="button" disabled={stopping} aria-label={paused ? t("recorder.resume") : t("recorder.pause")} onClick={() => (paused ? api.recorderResume() : api.recorderPause())} className={iconBtn}>
          {paused ? <Play className="size-4" /> : <Pause className="size-4" />}
        </button>
        <button
          type="button"
          disabled={stopping}
          aria-label={t("recorder.stop")}
          onClick={() => {
            setStopping(true);
            api.recorderStop().catch(() => setStopping(false));
          }}
          className={cn(iconBtn, "bg-red-600 hover:bg-red-700")}
        >
          <Square className="size-4 fill-current" />
        </button>
      </div>
    </div>
  );
}
