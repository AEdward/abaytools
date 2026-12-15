// One trade on the TradingView-style chart (F-2.1, F-2.5, F-12.2): candles, entry / exit
// markers, entry / stop / target lines and the running P&L in a lower pane. `upto` hides later
// candles for replay.
import { useMemo } from "react";
import type { Candle, Trade } from "./api";
import { runningPnl } from "./excursion";
import { LwChart, type ChartLine, type ChartMarker } from "./LwChart";
import { useNewsMarkers } from "./useNews";

const num = (s: string | null) => (s == null || s.trim() === "" ? null : Number(s));
const digitsOf = (s: string | null) => (s && s.includes(".") ? Math.min(6, s.split(".")[1].length) : undefined);

export interface ChartProps {
  candles: Candle[];
  trade: Trade;
  tfS: number;
  zone?: string;
  /** Show candles [0, upto]; undefined = all. */
  upto?: number;
  /** Kept for callers; the pane shows the running P&L in price units. */
  formatPnl?: (v: number) => string;
  labels: { entry: string; exit: string; stop: string; target: string; pnl: string };
  height?: number;
}

export function CandleChart({ candles, trade, tfS, zone, upto, labels, height }: ChartProps) {
  const shown = useMemo(() => (upto == null ? candles : candles.slice(0, upto + 1)), [candles, upto]);
  const openS = Date.parse(trade.openTime) / 1000;
  const closeS = trade.closeTime ? Date.parse(trade.closeTime) / 1000 : null;
  const last = shown[shown.length - 1];
  const entered = !!last && last.t + tfS > openS;
  const exited = !!last && closeS != null && last.t + tfS > closeS;

  const lines = useMemo<ChartLine[]>(() => {
    const out: ChartLine[] = [];
    const add = (v: number | null, color: string, title: string) => {
      if (v != null && Number.isFinite(v)) out.push({ price: v, color, title, dashed: true });
    };
    add(num(trade.entry), "#0ea5e9", labels.entry);
    add(num(trade.stop), "#dc2626", labels.stop);
    add(num(trade.target), "#16a34a", labels.target);
    return out;
  }, [trade.entry, trade.stop, trade.target, labels]);

  const markers = useMemo<ChartMarker[]>(() => {
    const buy = trade.side === "buy";
    const out: ChartMarker[] = [];
    if (entered) out.push({ t: openS, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: "#0ea5e9", text: labels.entry });
    if (exited && closeS != null) out.push({ t: closeS, position: buy ? "aboveBar" : "belowBar", shape: "circle", color: trade.netPnl >= 0 ? "#16a34a" : "#dc2626", text: labels.exit });
    return out;
  }, [trade.side, trade.netPnl, openS, closeS, entered, exited, labels]);

  const news = useNewsMarkers(trade.symbol, candles);
  const allMarkers = useMemo(() => [...markers, ...news], [markers, news]);
  const pane = useMemo(() => runningPnl(shown, trade, openS, closeS, tfS), [shown, trade, openS, closeS, tfS]);

  return <LwChart candles={shown} tfS={tfS} markers={allMarkers} lines={lines} pane={pane} zone={zone} digits={digitsOf(trade.entry)} fitKey={`${trade.id}:${tfS}`} height={height} />;
}
