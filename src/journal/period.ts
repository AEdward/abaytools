// Date periods for the trade list. A trade belongs to the day it closed (open trades: the day
// they opened), the same rule as the calendar and the daily journal.
import type { Trade } from "./api";
import { tradeDay } from "./stats";

export type Period = "today" | "week" | "month" | "lastMonth" | "all" | "custom";
export const PERIODS: Period[] = ["today", "week", "month", "lastMonth", "all", "custom"];

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** First and last day (YYYY-MM-DD, inclusive) of a period; null = no limit on that side. */
export function periodRange(p: Period, today: string, custom: { from: string; to: string }): { from: string | null; to: string | null } {
  const [y, m, d] = today.split("-").map(Number);
  switch (p) {
    case "today":
      return { from: today, to: today };
    case "week": {
      const back = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // weeks start on Monday
      return { from: iso(y, m - 1, d - back), to: iso(y, m - 1, d - back + 6) };
    }
    case "month":
      return { from: iso(y, m - 1, 1), to: iso(y, m, 0) };
    case "lastMonth":
      return { from: iso(y, m - 2, 1), to: iso(y, m - 1, 0) };
    case "custom":
      return { from: custom.from || null, to: custom.to || null };
    case "all":
      return { from: null, to: null };
  }
}

export function inPeriod(trades: Trade[], r: { from: string | null; to: string | null }, zone?: string): Trade[] {
  if (!r.from && !r.to) return trades;
  return trades.filter((tr) => {
    const day = tradeDay(tr, zone);
    return (!r.from || day >= r.from) && (!r.to || day <= r.to);
  });
}
