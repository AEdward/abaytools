// News markers for a chart: Medium / High impact events for the symbol's currencies in the
// candles' time range (economic calendar kept by the app; refreshed online when due).
import { useEffect, useMemo, useState } from "react";
import { journalApi, type Candle, type NewsEvent } from "./api";
import type { ChartMarker } from "./LwChart";

export function useNewsMarkers(symbol: string, candles: Candle[]): ChartMarker[] {
  const from = candles[0]?.t ?? 0;
  const to = candles[candles.length - 1]?.t ?? 0;
  // Re-ask only when the range moves by a day, not on every live tick.
  const key = `${symbol}:${Math.floor(from / 86400)}:${Math.floor(to / 86400)}`;
  const [events, setEvents] = useState<NewsEvent[]>([]);
  useEffect(() => {
    if (!symbol || !from) return;
    let alive = true;
    journalApi.news(symbol, from, to + 86400).then((e) => alive && setEvents(e), () => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key carries symbol and range
  }, [key]);
  return useMemo(
    () =>
      events
        .filter((e) => e.time >= from && e.time <= to + 86400)
        .map((e) => ({ t: e.time, position: "aboveBar" as const, shape: "square" as const, color: e.impact === "High" ? "#dc2626" : "#f59e0b", text: `${e.currency} ${e.title}` })),
    [events, from, to],
  );
}
