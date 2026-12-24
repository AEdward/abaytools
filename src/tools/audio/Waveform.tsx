// The editor's waveform: drag to select, click to place the cursor, Ctrl + wheel to zoom, wheel to
// scroll. Drawn on a canvas, one low/high line per pixel column.
import { useEffect, useRef } from "react";
import { t } from "@/i18n";
import { formatClock } from "./time";
import { length, peaks, type Clip, type Range } from "./edit";

export interface View {
  from: number;
  to: number;
}

/** Zooms around `at` (a sample); factor < 1 zooms in. Never past the whole clip or under 100 samples. */
export function zoom(v: View, at: number, factor: number, total: number): View {
  const span = Math.min(total, Math.max(100, (v.to - v.from) * factor));
  const from = Math.max(0, Math.min(total - span, at - ((at - v.from) / (v.to - v.from || 1)) * span));
  return { from, to: from + span };
}

/** Moves the view by `samples` without leaving the clip. */
export function scroll(v: View, samples: number, total: number): View {
  const span = v.to - v.from;
  const from = Math.max(0, Math.min(total - span, v.from + samples));
  return { from, to: from + span };
}

export function Waveform({
  clip,
  view,
  sel,
  cursor,
  playhead,
  onSelect,
  onView,
}: {
  clip: Clip;
  view: View;
  sel: Range | null;
  cursor: number;
  playhead: number | null;
  onSelect: (r: Range | null, cursor: number) => void;
  onView: (v: View) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<number | null>(null);
  const total = length(clip);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    const w = (c.width = Math.round(c.clientWidth * ratio));
    const h = (c.height = Math.round(c.clientHeight * ratio));
    const css = getComputedStyle(c);
    const x = (sample: number) => ((sample - view.from) / (view.to - view.from)) * w;
    ctx.clearRect(0, 0, w, h);
    if (sel && sel.end > sel.start) {
      ctx.fillStyle = css.getPropertyValue("--wave-sel");
      ctx.fillRect(x(sel.start), 0, Math.max(1, x(sel.end) - x(sel.start)), h);
    }
    const p = peaks(clip, view.from, view.to, w);
    ctx.fillStyle = css.getPropertyValue("--wave");
    for (let i = 0; i < w; i++) {
      const top = ((1 - p.max[i]) / 2) * h;
      ctx.fillRect(i, top, 1, Math.max(1, ((p.max[i] - p.min[i]) / 2) * h));
    }
    ctx.fillStyle = css.getPropertyValue("--wave-line");
    ctx.fillRect(x(playhead ?? cursor), 0, Math.max(1, ratio), h);
  }, [clip, view, sel, cursor, playhead]);

  const at = (clientX: number) => {
    const r = canvas.current!.getBoundingClientRect();
    return Math.round(view.from + ((clientX - r.left) / r.width) * (view.to - view.from));
  };

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={t("audio.edit.waveform").replace("{len}", formatClock(total / clip.rate))}
      className="h-48 w-full cursor-text touch-none rounded-lg border border-border bg-muted/40 [--wave-line:var(--danger)] [--wave-sel:var(--primary-tint)] [--wave:var(--primary)]"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = at(e.clientX);
        onSelect(null, drag.current);
      }}
      onPointerMove={(e) => {
        if (drag.current === null) return;
        const b = Math.max(0, Math.min(total, at(e.clientX)));
        if (Math.abs(b - drag.current) > (view.to - view.from) / 400) onSelect({ start: Math.min(drag.current, b), end: Math.max(drag.current, b) }, drag.current);
      }}
      onPointerUp={() => (drag.current = null)}
      onWheel={(e) => {
        if (e.ctrlKey) onView(zoom(view, at(e.clientX), e.deltaY < 0 ? 0.8 : 1.25, total));
        else onView(scroll(view, ((e.deltaY || e.deltaX) / 500) * (view.to - view.from), total));
      }}
    />
  );
}
