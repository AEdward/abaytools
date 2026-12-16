// News for a chart's bottom strip: Medium / High impact events for the symbol's currencies in the
// candles' time range (economic calendar kept by the app; refreshed online when due).
import { useEffect, useMemo, useState } from "react";
import { journalApi, type Candle, type NewsEvent } from "./api";
import type { NewsMark } from "./LwChart";

export function useNewsEvents(symbol: string, from: number, to: number): NewsEvent[] {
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
  return events;
}

export function useNewsMarks(symbol: string, candles: Candle[]): NewsMark[] {
  const from = candles[0]?.t ?? 0;
  const to = candles[candles.length - 1]?.t ?? 0;
  const events = useNewsEvents(symbol, from, to);
  return useMemo(
    () =>
      events
        .filter((e) => e.time >= from && e.time <= to + 86400)
        .map((e) => ({ t: e.time, color: e.impact === "High" ? "#dc2626" : "#f59e0b", text: `${e.impact === "High" ? "●" : "○"} ${e.currency} ${e.title}${e.forecast ? ` (f ${e.forecast}, p ${e.previous})` : ""}` })),
    [events, from, to],
  );
}
