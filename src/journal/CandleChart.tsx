// Candle chart for one trade (F-2.1, F-2.5, F-12.2): candles, entry / exit markers, stop /
// target / entry lines and a running P&L line under the price. `upto` hides later candles for
// replay. Plain SVG, no chart library.
import { useMemo, useState } from "react";
import type { Candle, Trade } from "./api";
import { formatDateTime } from "./format";
import { runningPnl } from "./excursion";

const W = 900;
const PRICE_H = 300;
const PNL_H = 80;
const GAP = 12;
const RIGHT = 70; // price labels

const num = (s: string | null) => (s == null || s.trim() === "" ? null : Number(s));
const iso = (t: number) => new Date(t * 1000).toISOString();

export interface ChartProps {
  candles: Candle[];
  trade: Trade;
  tfS: number;
  zone?: string;
  /** Show candles [0, upto]; undefined = all. */
  upto?: number;
  /** Formats a running P&L value (price units) for the label. */
  formatPnl: (v: number) => string;
  labels: { entry: string; exit: string; stop: string; target: string; pnl: string };
}

export function CandleChart({ candles, trade, tfS, zone, upto, formatPnl, labels }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const openS = Date.parse(trade.openTime) / 1000;
  const closeS = trade.closeTime ? Date.parse(trade.closeTime) / 1000 : null;
  const shown = upto == null ? candles : candles.slice(0, upto + 1);
  const last = shown[shown.length - 1];
  const entered = !!last && last.t + tfS > openS;
  const exited = !!last && closeS != null && last.t + tfS > closeS;

  const entry = num(trade.entry);
  const exit = num(trade.exit);
  const stop = num(trade.stop);
  const target = num(trade.target);

  // Scale on every candle (not only shown ones) so replay doesn't rescale each step.
  const { lo, hi } = useMemo(() => {
    const prices = [...candles.flatMap((c) => [c.l, c.h]), entry, stop, target, exit].filter((v): v is number => v != null && Number.isFinite(v));
    const a = Math.min(...prices);
    const b = Math.max(...prices);
    const pad = (b - a) * 0.05 || 1;
    return { lo: a - pad, hi: b + pad };
  }, [candles, entry, stop, target, exit]);

  const pnl = useMemo(() => runningPnl(shown, trade, openS, closeS, tfS), [shown, trade, openS, closeS, tfS]);
  const pnlAbs = Math.max(1e-9, ...runningPnl(candles, trade, openS, closeS, tfS).map((p) => Math.abs(p.v)));

  if (!candles.length) return null;
  const n = candles.length;
  const bw = (W - RIGHT) / n;
  const x = (i: number) => i * bw + bw / 2;
  const y = (p: number) => PRICE_H - ((p - lo) / (hi - lo)) * PRICE_H;
  const pnlTop = PRICE_H + GAP;
  const yp = (v: number) => pnlTop + PNL_H / 2 - (v / pnlAbs) * (PNL_H / 2 - 4);
  const idxAt = (t: number) => candles.findIndex((c) => c.t + tfS > t);
  const entryIdx = idxAt(openS);
  const exitIdx = closeS != null ? idxAt(closeS) : -1;
  const up = trade.side === "buy";

  const hLine = (v: number | null, cls: string, label: string, show: boolean) =>
    v != null && show ? (
      <g key={label}>
        <line x1={0} x2={W - RIGHT} y1={y(v)} y2={y(v)} className={cls} strokeDasharray="5 4" strokeWidth={1} />
        <text x={W - RIGHT + 4} y={y(v) + 4} className="fill-current text-[10px]">
          {label} {v}
        </text>
      </g>
    ) : null;

  const pnlPath = pnl.map((p, i) => `${i ? "L" : "M"}${x(candles.findIndex((c) => c.t === p.t)).toFixed(1)},${yp(p.v).toFixed(1)}`).join("");
  const h = hover != null && hover < shown.length ? shown[hover] : null;
  const hp = h ? pnl.find((p) => p.t === h.t) : undefined;

  return (
    <figure className="relative select-none">
      <svg
        viewBox={`0 0 ${W} ${PRICE_H + GAP + PNL_H}`}
        className="h-auto w-full text-muted-foreground"
        role="img"
        aria-label={`${trade.symbol} chart`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const i = Math.floor((((e.clientX - r.left) / r.width) * W) / bw);
          setHover(i >= 0 && i < n ? i : null);
        }}
      >
        {/* trade window shading */}
        {entryIdx >= 0 && entered && (
          <rect
            x={entryIdx * bw}
            width={((exited && exitIdx >= 0 ? exitIdx : shown.length - 1) - entryIdx + 1) * bw}
            y={0}
            height={PRICE_H}
            className={up ? "fill-emerald-500/5" : "fill-red-500/5"}
          />
        )}
        {shown.map((c, i) => {
          const rising = c.c >= c.o;
          const cls = rising ? "fill-emerald-600 stroke-emerald-600" : "fill-red-600 stroke-red-600";
          return (
            <g key={c.t} className={cls}>
              <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} strokeWidth={1} />
              <rect x={x(i) - bw * 0.35} width={Math.max(1, bw * 0.7)} y={y(Math.max(c.o, c.c))} height={Math.max(1, Math.abs(y(c.o) - y(c.c)))} />
            </g>
          );
        })}
        {hLine(entry, "stroke-blue-600", labels.entry, entered)}
        {hLine(stop, "stroke-red-600", labels.stop, entered)}
        {hLine(target, "stroke-emerald-600", labels.target, entered)}
        {/* execution markers */}
        {entered && entryIdx >= 0 && entry != null && (
          <path
            d={up ? `M${x(entryIdx)},${y(entry) + 4} l-6,10 h12 z` : `M${x(entryIdx)},${y(entry) - 4} l-6,-10 h12 z`}
            className="fill-blue-600"
          >
            <title>{labels.entry}</title>
          </path>
        )}
        {exited && exitIdx >= 0 && exit != null && (
          <path d={`M${x(exitIdx) - 6},${y(exit) - 6} l12,12 m0,-12 l-12,12`} className="stroke-foreground" strokeWidth={2.5}>
            <title>{labels.exit}</title>
          </path>
        )}
        {/* running P&L */}
        <line x1={0} x2={W - RIGHT} y1={pnlTop + PNL_H / 2} y2={pnlTop + PNL_H / 2} className="stroke-border" />
        <text x={W - RIGHT + 4} y={pnlTop + 12} className="fill-current text-[10px]">
          {labels.pnl}
        </text>
        {pnlPath && <path d={pnlPath} fill="none" strokeWidth={1.5} className={pnl[pnl.length - 1].v >= 0 ? "stroke-emerald-600" : "stroke-red-600"} />}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={0} y2={PRICE_H + GAP + PNL_H} className="stroke-muted-foreground" strokeWidth={0.5} />}
      </svg>
      {h && (
        <figcaption className="pointer-events-none absolute left-2 top-2 rounded-md bg-background/90 px-2 py-1 text-xs tabular-nums shadow">
          <div className="text-muted-foreground">{formatDateTime(iso(h.t), zone)}</div>
          <div>
            O {h.o} H {h.h} L {h.l} C {h.c}
          </div>
          {hp && (
            <div className={hp.v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
              {labels.pnl}: {formatPnl(hp.v)}
            </div>
          )}
        </figcaption>
      )}
    </figure>
  );
}
