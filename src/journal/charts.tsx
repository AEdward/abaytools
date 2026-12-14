// Small SVG charts for the dashboard: equity line with drawdown, and daily P&L bars.
// Hand-drawn to keep the app download small (no chart library).
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { DayTotal, EquityPoint } from "./stats";

const W = 640;
const H = 200;
const PAD = 8;

function scale(min: number, max: number, top: number, bottom: number) {
  const span = max - min || 1;
  return (v: number) => bottom - ((v - min) / span) * (bottom - top);
}

/** Balance line on top, drawdown area underneath (both share the width). */
export function EquityChart({ points, format, label }: { points: EquityPoint[]; format: (v: number) => string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) return null;
  const n = points.length - 1;
  const x = (i: number) => PAD + (i / n) * (W - 2 * PAD);
  const bal = points.map((p) => p.balance);
  const y = scale(Math.min(...bal), Math.max(...bal), PAD, H * 0.68);
  const minDd = Math.min(...points.map((p) => p.drawdown), -1);
  const yd = scale(minDd, 0, H * 0.76, H - PAD);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join("");
  const dd = `M${x(0)},${yd(0)}` + points.map((p, i) => `L${x(i).toFixed(1)},${yd(p.drawdown).toFixed(1)}`).join("") + `L${x(n)},${yd(0)}Z`;
  const up = bal[n] >= bal[0];
  const h = hover != null ? points[hover] : null;

  return (
    <figure className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={label}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.round((((e.clientX - r.left) / r.width) * W - PAD) / ((W - 2 * PAD) / n));
          setHover(Math.max(0, Math.min(n, i)));
        }}
      >
        <line x1={PAD} x2={W - PAD} y1={y(bal[0])} y2={y(bal[0])} className="stroke-border" strokeDasharray="4 4" />
        <path d={line} fill="none" strokeWidth={2} className={up ? "stroke-emerald-600" : "stroke-red-600"} />
        <path d={dd} className="fill-red-500/25" />
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={PAD} y2={H - PAD} className="stroke-muted-foreground" strokeWidth={1} />}
      </svg>
      {h && (
        <figcaption className="pointer-events-none absolute left-2 top-2 rounded-md bg-background/90 px-2 py-1 text-xs shadow">
          <div className="font-semibold tabular-nums">{format(h.balance)}</div>
          {h.drawdown < 0 && <div className="tabular-nums text-red-700 dark:text-red-400">{format(h.drawdown)}</div>}
          {h.at && <div className="text-muted-foreground">{new Date(h.at).toLocaleString()}</div>}
        </figcaption>
      )}
    </figure>
  );
}

/** One bar per trading day, green up / red down from the zero line. */
export function DailyBars({ days, format, label, onPick }: { days: DayTotal[]; format: (v: number) => string; label: string; onPick?: (date: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!days.length) return null;
  const vals = days.map((d) => d.net);
  const y = scale(Math.min(0, ...vals), Math.max(0, ...vals), PAD, H - PAD);
  const bw = (W - 2 * PAD) / days.length;
  const h = hover != null ? days[hover] : null;
  return (
    <figure className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        <line x1={PAD} x2={W - PAD} y1={y(0)} y2={y(0)} className="stroke-border" />
        {days.map((d, i) => {
          const top = Math.min(y(0), y(d.net));
          return (
            <rect
              key={d.date}
              x={PAD + i * bw + bw * 0.15}
              width={Math.max(1, bw * 0.7)}
              y={top}
              height={Math.max(1, Math.abs(y(d.net) - y(0)))}
              className={cn(d.net >= 0 ? "fill-emerald-600" : "fill-red-600", hover === i && "opacity-70", onPick && "cursor-pointer")}
              onMouseEnter={() => setHover(i)}
              onClick={() => onPick?.(d.date)}
            />
          );
        })}
      </svg>
      {h && (
        <figcaption className="pointer-events-none absolute left-2 top-2 rounded-md bg-background/90 px-2 py-1 text-xs shadow">
          <div className="font-semibold tabular-nums">{format(h.net)}</div>
          <div className="text-muted-foreground">
            {h.date} · {h.trades}
          </div>
        </figcaption>
      )}
    </figure>
  );
}
