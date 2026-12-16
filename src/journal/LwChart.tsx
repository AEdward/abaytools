// TradingView-style candle chart (lightweight-charts, Apache-2.0; the TradingView credit stays on).
// One component for the trade chart, replay, the live Chart page and backtesting: candles,
// markers, price lines, drawings, indicators (overlay or own pane), a running-P&L pane and a news
// strip at the bottom. New bars or a changed last bar use update(), so live prices stay cheap.
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle } from "./api";
import { OVERLAY, compute, type IndicatorSpec } from "./indicators";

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

export interface NewsMark {
  t: number;
  color: string;
  text: string;
}

export type DrawKind = "hline" | "ray" | "trend" | "rect" | "fib" | "text" | "rr";
export interface Drawing {
  id: string;
  kind: DrawKind;
  /** Points in click order; older saves used a / b. */
  pts?: { t: number; p: number }[];
  a?: { t: number; p: number };
  b?: { t: number; p: number };
  text?: string;
}
/** How many clicks each drawing needs. */
export const DRAW_POINTS: Record<DrawKind, number> = { hline: 1, ray: 1, text: 1, trend: 2, rect: 2, fib: 2, rr: 3 };
export const pointsOf = (d: Drawing) => d.pts ?? [d.a, d.b].filter((x): x is { t: number; p: number } => !!x);

export interface ChartSettings {
  autoScale: boolean;
  scale: "normal" | "log" | "percent";
  grid: boolean;
  magnet: boolean;
  upColor: string;
  downColor: string;
}
export const DEFAULT_SETTINGS: ChartSettings = { autoScale: true, scale: "normal", grid: true, magnet: false, upColor: "#16a34a", downColor: "#dc2626" };

export interface ChartHandle {
  fit: () => void;
  reset: () => void;
}

export interface LwChartProps {
  candles: Candle[];
  tfS: number;
  markers?: ChartMarker[];
  lines?: ChartLine[];
  /** Second pane: one value per time (e.g. running P&L). */
  pane?: { t: number; v: number }[];
  news?: NewsMark[];
  indicators?: IndicatorSpec[];
  drawings?: Drawing[];
  settings?: ChartSettings;
  zone?: string;
  height?: number;
  /** Price decimals for the scale. */
  digits?: number;
  /** Clicked price and time (UTC seconds), e.g. to set a stop or draw. */
  onPick?: (price: number, t: number | null) => void;
  /** Change to re-fit the view (new symbol / timeframe). */
  fitKey?: string;
  handleRef?: RefObject<ChartHandle | null>;
}

const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const ts = (t: number) => t as UTCTimestamp;

function formatters(zone?: string) {
  const part = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", ...opts });
  const full = part({ day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" });
  const tick = { year: part({ year: "numeric" }), month: part({ month: "short" }), day: part({ day: "numeric", month: "short" }), time: part({ hour: "2-digit", minute: "2-digit" }) };
  const d = (t: Time) => new Date((t as number) * 1000);
  return {
    timeFormatter: (t: Time) => full.format(d(t)),
    tickMarkFormatter: (t: Time, type: TickMarkType) =>
      type === TickMarkType.Year ? tick.year.format(d(t)) : type === TickMarkType.Month ? tick.month.format(d(t)) : type === TickMarkType.DayOfMonth ? tick.day.format(d(t)) : tick.time.format(d(t)),
  };
}

/** The bar start that contains `t` (markers must sit on an existing bar); null past the last bar. */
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
  if (found == null) return null;
  const last = candles[candles.length - 1];
  return t >= last.t + tfS ? null : found;
}

const dedupe = (pts: { t: number; v: number }[]) => {
  const seen = new Set<number>();
  return pts.filter((p) => !seen.has(p.t) && seen.add(p.t)).map((p) => ({ time: ts(p.t), value: p.v }));
};

export function LwChart({ candles, tfS, markers = [], lines = [], pane, news = [], indicators = [], drawings = [], settings = DEFAULT_SETTINGS, zone, height = 380, digits, onPick, fitKey, handleRef }: LwChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; series: ISeriesApi<"Candlestick">; marks: ISeriesMarkersPluginApi<Time> } | null>(null);
  const shown = useRef<Candle[]>([]);
  const priceLines = useRef<IPriceLine[]>([]);
  const drawn = useRef<{ lines: IPriceLine[]; series: ISeriesApi<SeriesType>[]; marks: SeriesMarker<Time>[] }>({ lines: [], series: [], marks: [] });
  const extra = useRef<ISeriesApi<SeriesType>[]>([]);
  const newsAt = useRef(new Map<number, string[]>());
  const pick = useRef(onPick);
  const [legend, setLegend] = useState<{ ohlc: string; news: string[] } | null>(null);
  useEffect(() => {
    pick.current = onPick;
  });

  // Create once.
  useEffect(() => {
    if (!box.current) return;
    const dark = document.documentElement.classList.contains("dark");
    const chart = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: dark ? "#d4d4d8" : "#3f3f46", attributionLogo: true, panes: { separatorColor: dark ? "#3f3f46" : "#e4e4e7" } },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 8 },
      rightPriceScale: { borderVisible: false },
    });
    const series = chart.addSeries(CandlestickSeries, { borderVisible: false });
    const marks = createSeriesMarkers(series, []);
    api.current = { chart, series, marks };
    chart.subscribeClick((p) => {
      if (!pick.current || p.point == null) return;
      const price = series.coordinateToPrice(p.point.y);
      if (price != null) pick.current(price, p.time != null ? (p.time as number) : null);
    });
    chart.subscribeCrosshairMove((p) => {
      const raw = p.time != null ? p.seriesData.get(series) : undefined;
      if (!raw || !("open" in raw)) return setLegend(null);
      const bar = raw as unknown as { open: number; high: number; low: number; close: number };
      const f = (v: number) => series.priceFormatter().format(v);
      setLegend({ ohlc: `O ${f(bar.open)}  H ${f(bar.high)}  L ${f(bar.low)}  C ${f(bar.close)}`, news: newsAt.current.get(p.time as number) ?? [] });
    });
    if (handleRef) {
      handleRef.current = {
        fit: () => chart.timeScale().fitContent(),
        reset: () => {
          chart.priceScale("right").applyOptions({ autoScale: true });
          chart.timeScale().resetTimeScale();
          chart.timeScale().fitContent();
        },
      };
    }
    return () => {
      chart.remove();
      api.current = null;
      shown.current = [];
      priceLines.current = [];
      drawn.current = { lines: [], series: [], marks: [] };
      extra.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- created once; handleRef is a stable ref
  }, []);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const dark = document.documentElement.classList.contains("dark");
    const gridColor = settings.grid ? (dark ? "#27272a" : "#f4f4f5") : "transparent";
    a.chart.applyOptions({
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      crosshair: { mode: settings.magnet ? CrosshairMode.Magnet : CrosshairMode.Normal },
    });
    a.chart.priceScale("right").applyOptions({
      autoScale: settings.autoScale,
      mode: settings.scale === "log" ? PriceScaleMode.Logarithmic : settings.scale === "percent" ? PriceScaleMode.Percentage : PriceScaleMode.Normal,
    });
    a.series.applyOptions({ upColor: settings.upColor, downColor: settings.downColor, wickUpColor: settings.upColor, wickDownColor: settings.downColor });
  }, [settings]);

  useEffect(() => {
    const f = formatters(zone);
    api.current?.chart.applyOptions({ localization: { timeFormatter: f.timeFormatter }, timeScale: { tickMarkFormatter: f.tickMarkFormatter } });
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

  // Markers: trade markers plus text drawings.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const list: SeriesMarker<Time>[] = [];
    for (const m of markers) {
      const t = snap(candles, m.t, tfS);
      if (t != null) list.push({ time: ts(t), position: m.position, shape: m.shape, color: m.color, text: m.text });
    }
    for (const d of drawings) {
      const p = pointsOf(d)[0];
      if (d.kind !== "text" || !p) continue;
      const t = snap(candles, p.t, tfS);
      if (t != null) list.push({ time: ts(t), position: "atPriceMiddle", price: p.p, shape: "square", color: "#6366f1", text: d.text ?? "" });
    }
    list.sort((x, y) => (x.time as number) - (y.time as number));
    a.marks.setMarkers(list);
  }, [markers, drawings, candles, tfS]);

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    for (const l of priceLines.current) a.series.removePriceLine(l);
    priceLines.current = lines.map((l) => a.series.createPriceLine({ price: l.price, color: l.color, title: l.title, lineWidth: 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true }));
  }, [lines]);

  // Drawings on the price pane.
  useEffect(() => {
    const a = api.current;
    if (!a || !candles.length) return;
    for (const l of drawn.current.lines) a.series.removePriceLine(l);
    for (const sr of drawn.current.series) a.chart.removeSeries(sr);
    drawn.current = { lines: [], series: [], marks: [] };
    const lastT = candles[candles.length - 1].t;
    const seg = (t1: number, t2: number, price1: number, price2: number, color: string, style: LineStyle = LineStyle.Solid) => {
      const x = snap(candles, Math.min(t1, t2), tfS);
      const y = snap(candles, Math.max(t1, t2), tfS);
      if (x == null || y == null) return;
      const sr = a.chart.addSeries(LineSeries, { color, lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      const [p1, p2] = t1 <= t2 ? [price1, price2] : [price2, price1];
      sr.setData(x === y ? [{ time: ts(x), value: p1 }] : [{ time: ts(x), value: p1 }, { time: ts(y), value: p2 }]);
      drawn.current.series.push(sr);
    };
    const hl = (price: number, color: string, title = "", style: LineStyle = LineStyle.Solid) =>
      drawn.current.lines.push(a.series.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: !title, title }));
    for (const d of drawings) {
      const [p, q, r] = pointsOf(d);
      if (!p) continue;
      if (d.kind === "hline") hl(p.p, "#6366f1");
      else if (d.kind === "ray") seg(p.t, lastT, p.p, p.p, "#6366f1");
      else if (d.kind === "trend" && q) seg(p.t, q.t, p.p, q.p, "#6366f1");
      else if (d.kind === "rect" && q) {
        seg(p.t, q.t, p.p, p.p, "#0ea5e9");
        seg(p.t, q.t, q.p, q.p, "#0ea5e9");
      } else if (d.kind === "fib" && q) for (const f of FIB) hl(q.p + (p.p - q.p) * f, "#a855f7", String(f), LineStyle.Dotted);
      else if (d.kind === "rr" && q && r) {
        // Entry, stop, target from the first point's time to the second point's time.
        const end = Math.max(q.t, r.t, p.t + tfS * 10);
        seg(p.t, end, p.p, p.p, "#0ea5e9");
        seg(p.t, end, q.p, q.p, "#dc2626", LineStyle.Dashed);
        seg(p.t, end, r.p, r.p, "#16a34a", LineStyle.Dashed);
      }
    }
  }, [drawings, candles, tfS]);

  // Lower panes: oscillators, running P&L, news strip. The series are built only when the layout
  // changes (an indicator added, a pane shown); live prices just refresh their data.
  const hasPane = !!pane?.length;
  const hasNews = news.length > 0;
  const layoutKey = JSON.stringify([indicators.map((i) => [i.id, i.kind, i.period, i.color]), hasPane, hasNews]);
  const feeders = useRef<((c: Candle[]) => void)[]>([]);
  const dataRef = useRef({ pane, news, tfS });
  useEffect(() => {
    dataRef.current = { pane, news, tfS };
  });

  useEffect(() => {
    const a = api.current;
    if (!a) return;
    for (const sr of extra.current) a.chart.removeSeries(sr);
    extra.current = [];
    feeders.current = [];
    // Drop lower panes left empty (never the price pane).
    for (const p of [...a.chart.panes()].reverse()) if (p.paneIndex() > 0 && p.getSeries().length === 0) a.chart.removePane(p.paneIndex());
    let paneN = 1;
    const add = <T extends SeriesType>(sr: ISeriesApi<T>) => {
      extra.current.push(sr as unknown as ISeriesApi<SeriesType>);
      return sr;
    };
    const lineSeries = (color: string, target: number, width: 1 | 2 = 2) =>
      add(a.chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, target));
    const heights: [number, number][] = [];

    for (const spec of indicators) {
      const onPrice = OVERLAY.includes(spec.kind);
      const target = onPrice ? 0 : paneN++;
      if (spec.kind === "macd") {
        const m = lineSeries(spec.color, target);
        const sg = lineSeries("#f59e0b", target, 1);
        const h = add(a.chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, target));
        feeders.current.push((c) => {
          const out = compute(spec, c);
          m.setData(dedupe(out.macd));
          sg.setData(dedupe(out.signal));
          h.setData(dedupe(out.hist).map((p) => ({ ...p, color: p.value >= 0 ? "#16a34a88" : "#dc262688" })));
        });
      } else if (spec.kind === "bb") {
        const [mid, up, lo] = [lineSeries(spec.color, target, 1), lineSeries(spec.color, target, 1), lineSeries(spec.color, target, 1)];
        feeders.current.push((c) => {
          const out = compute(spec, c);
          mid.setData(dedupe(out.mid));
          up.setData(dedupe(out.up));
          lo.setData(dedupe(out.lo));
        });
      } else {
        const l = lineSeries(spec.color, target);
        feeders.current.push((c) => l.setData(dedupe(compute(spec, c).main)));
      }
      if (!onPrice) heights.push([target, 90]);
    }
    if (hasPane) {
      const l = lineSeries("#0ea5e9", paneN);
      feeders.current.push(() => l.setData(dedupe(dataRef.current.pane ?? [])));
      heights.push([paneN, 80]);
    }
    if (hasNews) {
      // A thin band along the bottom of the price pane, on its own hidden overlay scale (an extra
      // pane for it upset the chart's layout).
      const sr = add(a.chart.addSeries(HistogramSeries, { priceScaleId: "news", priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "volume" } }, 0));
      sr.priceScale().applyOptions({ scaleMargins: { top: 0.96, bottom: 0 } });
      feeders.current.push((c) => {
        const { news: list, tfS: step } = dataRef.current;
        newsAt.current = new Map();
        const strip: { time: UTCTimestamp; value: number; color: string }[] = [];
        for (const n of list) {
          const t = snap(c, n.t, step);
          if (t == null) continue;
          newsAt.current.set(t, [...(newsAt.current.get(t) ?? []), n.text]);
          strip.push({ time: ts(t), value: 1, color: n.color });
        }
        // One bar per time; high impact wins.
        strip.sort((x, y) => x.time - y.time || (x.color === "#dc2626" ? -1 : 1));
        sr.setData(strip.filter((s, i) => i === 0 || s.time !== strip[i - 1].time));
      });
    } else newsAt.current = new Map();
    // Heights once the panes exist.
    requestAnimationFrame(() => {
      const panes = api.current?.chart.panes() ?? [];
      for (const [i, h] of heights) panes[i]?.setHeight(h);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- layoutKey carries the layout
  }, [layoutKey]);

  useEffect(() => {
    if (!candles.length) return;
    for (const f of feeders.current) f(candles);
  }, [candles, pane, news, tfS, layoutKey]);

  return (
    <div className="relative">
      <div ref={box} style={{ height }} className="w-full rounded-lg border border-border" />
      {legend && (
        <div className="pointer-events-none absolute left-2 top-1 z-10 max-w-[80%] text-xs tabular-nums text-muted-foreground">
          <div>{legend.ohlc}</div>
          {legend.news.map((n, i) => (
            <div key={i} className="font-medium text-amber-700 dark:text-amber-400">
              {n}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
