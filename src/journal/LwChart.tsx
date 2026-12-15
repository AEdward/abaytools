// TradingView-style candle chart (lightweight-charts, Apache-2.0; the TradingView credit stays on).
// One component for the trade chart, replay, the live Chart page and backtesting: candles,
// markers, price lines, an optional second pane line (running P&L), zoom / scroll / crosshair.
// New bars or a changed last bar are applied with update(), so live prices and replay are cheap.
import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "./api";

export interface ChartMarker {
  /** UTC seconds; snapped to the bar that contains it. */
  t: number;
  position: "aboveBar" | "belowBar" | "inBar";
  shape: "circle" | "square" | "arrowUp" | "arrowDown";
  color: string;
  text?: string;
}

export interface ChartLine {
  price: number;
  color: string;
  title: string;
  dashed?: boolean;
}

export interface Drawing {
  id: string;
  kind: "hline" | "trend" | "fib";
  a: { t: number; p: number };
  b?: { t: number; p: number };
}

const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

export interface LwChartProps {
  candles: Candle[];
  tfS: number;
  markers?: ChartMarker[];
  lines?: ChartLine[];
  /** Second pane: one value per time (e.g. running P&L). */
  pane?: { t: number; v: number }[];
  zone?: string;
  height?: number;
  /** Price decimals for the scale. */
  digits?: number;
  /** Clicked price and time (UTC seconds), e.g. to set a stop. */
  onPick?: (price: number, t: number | null) => void;
  /** Change to re-fit the view (new symbol / timeframe). */
  fitKey?: string;
  drawings?: Drawing[];
}

const UP = "#16a34a";
const DOWN = "#dc2626";
const ts = (t: number) => t as UTCTimestamp;

function formatters(zone?: string) {
  const part = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", ...opts });
  const full = part({ day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  const tick = {
    year: part({ year: "numeric" }),
    month: part({ month: "short" }),
    day: part({ day: "numeric", month: "short" }),
    time: part({ hour: "2-digit", minute: "2-digit" }),
  };
  const d = (t: Time) => new Date((t as number) * 1000);
  return {
    timeFormatter: (t: Time) => full.format(d(t)),
    tickMarkFormatter: (t: Time, type: TickMarkType) =>
      type === TickMarkType.Year ? tick.year.format(d(t)) : type === TickMarkType.Month ? tick.month.format(d(t)) : type === TickMarkType.DayOfMonth ? tick.day.format(d(t)) : tick.time.format(d(t)),
  };
}

/** The bar start that contains `t` (markers must sit on an existing bar). */
export function snap(candles: Candle[], t: number, tfS: number): number | null {
  let lo = 0;
  let hi = candles.length - 1;
  let found: number | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (candles[mid].t <= t) {
      found = candles[mid].t;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  // Inside a bar, or in a gap (weekend) before the next one; nothing past the last bar.
  if (found == null) return null;
  const last = candles[candles.length - 1];
  return t >= last.t + tfS ? null : found;
}

export function LwChart({ candles, tfS, markers = [], lines = [], pane, zone, height = 380, digits, onPick, fitKey, drawings = [] }: LwChartProps) {
  const drawn = useRef<{ lines: IPriceLine[]; series: ISeriesApi<"Line">[] }>({ lines: [], series: [] });
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; series: ISeriesApi<"Candlestick">; marks: ISeriesMarkersPluginApi<Time>; pnl: ISeriesApi<"Line"> | null } | null>(null);
  const shown = useRef<Candle[]>([]);
  const priceLines = useRef<IPriceLine[]>([]);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });

  // Create once.
  useEffect(() => {
    if (!box.current) return;
    const dark = document.documentElement.classList.contains("dark");
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#d4d4d8" : "#3f3f46", attributionLogo: true },
      grid: { vertLines: { color: dark ? "#27272a" : "#f4f4f5" }, horzLines: { color: dark ? "#27272a" : "#f4f4f5" } },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 8 },
      rightPriceScale: { borderVisible: false },
      crosshair: { mode: 0 },
    });
    const series = chart.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN });
    const marks = createSeriesMarkers(series, []);
    api.current = { chart, series, marks, pnl: null };
    chart.subscribeClick((p) => {
      if (!pick.current || p.point == null) return;
      const price = series.coordinateToPrice(p.point.y);
      if (price != null) pick.current(price, p.time != null ? (p.time as number) : null);
    });
    return () => {
      chart.remove();
      api.current = null;
      shown.current = [];
      priceLines.current = [];
      drawn.current = { lines: [], series: [] };
    };
  }, []);

  useEffect(() => {
    api.current?.chart.applyOptions({ localization: { timeFormatter: formatters(zone).timeFormatter }, timeScale: { tickMarkFormatter: formatters(zone).tickMarkFormatter } });
  }, [zone]);

  useEffect(() => {
    if (digits == null) return;
    api.current?.series.applyOptions({ priceFormat: { type: "price", precision: digits, minMove: 1 / 10 ** digits } });
  }, [digits]);

  // Candles: append / replace the last bar with update(), else load all.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const prev = shown.current;
    const grow = candles.length - prev.length;
    const sameStart = prev.length > 0 && candles.length > 0 && prev[0].t === candles[0].t;
    const bar = (c: Candle) => ({ time: ts(c.t), open: c.o, high: c.h, low: c.l, close: c.c });
    if (sameStart && grow >= 0 && grow <= 3 && (prev.length < 2 || candles[prev.length - 2]?.t === prev[prev.length - 2].t)) {
      for (let i = Math.max(0, prev.length - 1); i < candles.length; i++) a.series.update(bar(candles[i]));
    } else {
      a.series.setData(candles.map(bar));
    }
    shown.current = candles;
  }, [candles]);

  useEffect(() => {
    api.current?.chart.timeScale().fitContent();
  }, [fitKey]);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const list: SeriesMarker<Time>[] = [];
    for (const m of markers) {
      const t = snap(candles, m.t, tfS);
      if (t != null) list.push({ time: ts(t), position: m.position, shape: m.shape, color: m.color, text: m.text });
    }
    list.sort((x, y) => (x.time as number) - (y.time as number));
    a.marks.setMarkers(list);
  }, [markers, candles, tfS]);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    for (const l of priceLines.current) a.series.removePriceLine(l);
    priceLines.current = lines.map((l) =>
      a.series.createPriceLine({ price: l.price, color: l.color, title: l.title, lineWidth: 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true }),
    );
  }, [lines]);

  // Drawings: horizontal lines and Fibonacci levels as price lines, trend lines as 2-point lines.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    for (const l of drawn.current.lines) a.series.removePriceLine(l);
    for (const sr of drawn.current.series) a.chart.removeSeries(sr);
    drawn.current = { lines: [], series: [] };
    for (const d of drawings) {
      if (d.kind === "hline") {
        drawn.current.lines.push(a.series.createPriceLine({ price: d.a.p, color: "#6366f1", lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "" }));
      } else if (d.kind === "fib" && d.b) {
        for (const f of FIB) {
          const p = d.b.p + (d.a.p - d.b.p) * f;
          drawn.current.lines.push(a.series.createPriceLine({ price: p, color: "#a855f7", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: String(f) }));
        }
      } else if (d.kind === "trend" && d.b) {
        const ta = snap(candles, d.a.t, tfS);
        const tb = snap(candles, d.b.t, tfS);
        if (ta == null || tb == null || ta === tb) continue;
        const sr = a.chart.addSeries(LineSeries, { color: "#6366f1", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
        const pts = [
          { time: ts(ta), value: d.a.p },
          { time: ts(tb), value: d.b.p },
        ].sort((x, y) => (x.time as number) - (y.time as number));
        sr.setData(pts);
        drawn.current.series.push(sr);
      }
    }
  }, [drawings, candles, tfS]);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    if (!pane?.length) {
      if (a.pnl) {
        a.chart.removeSeries(a.pnl);
        a.pnl = null;
      }
      return;
    }
    if (!a.pnl) {
      a.pnl = a.chart.addSeries(LineSeries, { color: "#0ea5e9", lineWidth: 2, priceLineVisible: false }, 1);
      a.chart.panes()[1]?.setHeight(90);
    }
    const seen = new Set<number>();
    a.pnl.setData(pane.filter((p) => !seen.has(p.t) && seen.add(p.t)).map((p) => ({ time: ts(p.t), value: p.v })));
  }, [pane]);

  return <div ref={box} style={{ height }} className="w-full rounded-lg border border-border" />;
}
