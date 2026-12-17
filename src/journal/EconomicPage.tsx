// Economic calendar: Today (default), This week or This month, grouped by day in the user's
// time zone, filtered by impact and currency.
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type NewsEvent } from "./api";
import { addDays, todayIn } from "./DaysPage";
import { inputToUtc } from "./format";
import { useSaved } from "./ChartTools";
import { useZone } from "./store";
import { ErrorNote, btn, focus } from "./ui";

const IMPACTS = ["High", "Medium", "Low", "Holiday"];
const CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "NZD", "CAD", "CHF", "CNY"];
const DOT: Record<string, string> = { High: "bg-red-600", Medium: "bg-amber-500", Low: "bg-yellow-300", Holiday: "bg-zinc-400" };

/** Monday of the week that holds `date` (YYYY-MM-DD). */
export function mondayOf(date: string): string {
  const wd = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -wd);
}

type View = "day" | "week" | "month";

/** First day of the period that holds `date`, and the first day after it. */
export function period(view: View, date: string): [string, string] {
  if (view === "day") return [date, addDays(date, 1)];
  if (view === "week") {
    const m = mondayOf(date);
    return [m, addDays(m, 7)];
  }
  const first = `${date.slice(0, 7)}-01`;
  const [y, mo] = first.split("-").map(Number);
  const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
  return [first, next];
}

/** Moves a date by one period. */
function shift(view: View, date: string, dir: 1 | -1): string {
  if (view === "day") return addDays(date, dir);
  if (view === "week") return addDays(date, 7 * dir);
  const [y, m] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + dir;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}-01`;
}

function periodLabel(view: View, from: string, to: string): string {
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...o }).format(new Date(`${d}T00:00:00Z`));
  if (view === "day") return f(from, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (view === "month") return f(from, { month: "long", year: "numeric" });
  return `${f(from, { day: "numeric", month: "short" })} – ${f(addDays(to, -1), { day: "numeric", month: "short", year: "numeric" })}`;
}

export default function EconomicPage() {
  const zone = useZone();
  const [view, setView] = useState<View>("day");
  const [date, setDate] = useState(() => todayIn(zone));
  const [from, to] = period(view, date);
  const [events, setEvents] = useState<NewsEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useSaved<{ impacts: string[]; currencies: string[] }>("ui.econ_filter", { impacts: ["High", "Medium"], currencies: [] });

  useEffect(() => {
    let alive = true;
    const fromS = Date.parse(inputToUtc(`${from}T00:00`, zone)) / 1000;
    const toS = Date.parse(inputToUtc(`${to}T00:00`, zone)) / 1000 - 1;
    journalApi.economicCalendar(fromS, toS).then(
      (e) => {
        if (!alive) return;
        setEvents(e);
        setError(null);
      },
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [from, to, zone]);

  const dayOf = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }), [zone]);
  const timeOf = useMemo(() => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), [zone]);
  const shown = (events ?? []).filter((e) => filter.impacts.includes(e.impact) && (!filter.currencies.length || filter.currencies.includes(e.currency)));
  const days = useMemo(() => {
    const m = new Map<string, NewsEvent[]>();
    for (const e of shown) {
      const d = dayOf.format(new Date(e.time * 1000));
      m.set(d, [...(m.get(d) ?? []), e]);
    }
    return [...m.entries()];
  }, [shown, dayOf]);
  const nowS = useState(() => Date.now() / 1000)[0];
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const heading = (d: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.econ.title")}</h1>
          <p className="text-sm text-muted-foreground">{periodLabel(view, from, to)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" className="flex rounded-md border border-border p-0.5">
            {(["day", "week", "month"] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => {
                  setView(v);
                  setDate(todayIn(zone));
                }}
                className={cn("rounded px-3 py-1 text-sm", view === v ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}
              >
                {t(`journal.econ.views.${v}`)}
              </button>
            ))}
          </div>
          <button type="button" className={btn} onClick={() => setDate(shift(view, date, -1))} aria-label={t("journal.econ.prev")}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => setDate(todayIn(zone))}>
            {t(`journal.econ.current.${view}`)}
          </button>
          <button type="button" className={btn} onClick={() => setDate(shift(view, date, 1))} aria-label={t("journal.econ.next")}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <span className="mr-1 text-muted-foreground">{t("journal.econ.impact")}</span>
        {IMPACTS.map((i) => (
          <button key={i} type="button" aria-pressed={filter.impacts.includes(i)} onClick={() => setFilter({ ...filter, impacts: toggle(filter.impacts, i) })} className={cn("flex items-center gap-1 rounded-full border px-2.5 py-1", filter.impacts.includes(i) ? "border-primary bg-primary-tint font-semibold text-primary" : "border-border hover:bg-muted", focus)}>
            <span className={cn("size-2 rounded-full", DOT[i])} aria-hidden />
            {t(`journal.econ.impacts.${i}`)}
          </button>
        ))}
        <span className="ml-3 mr-1 text-muted-foreground">{t("journal.econ.currency")}</span>
        {CURRENCIES.map((c) => (
          <button key={c} type="button" aria-pressed={filter.currencies.includes(c)} onClick={() => setFilter({ ...filter, currencies: toggle(filter.currencies, c) })} className={cn("rounded-full border px-2.5 py-1", filter.currencies.includes(c) ? "border-primary bg-primary-tint font-semibold text-primary" : "border-border hover:bg-muted", focus)}>
            {c}
          </button>
        ))}
      </div>
      <ErrorNote text={error} />
      {events && !days.length && <p className="text-sm text-muted-foreground">{events.length ? t("journal.econ.noneFiltered") : t("journal.econ.none")}</p>}
      {days.map(([d, list]) => (
        <section key={d} className="overflow-hidden rounded-xl border border-border">
          <h2 className="bg-muted px-4 py-2 text-sm font-semibold">{heading(d)}</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-16 px-4 py-1 font-medium">{t("journal.econ.time")}</th>
                <th className="w-16 py-1 font-medium">{t("journal.econ.currency")}</th>
                <th className="py-1 font-medium">{t("journal.econ.event")}</th>
                <th className="w-24 py-1 text-right font-medium">{t("journal.econ.forecast")}</th>
                <th className="w-24 px-4 py-1 text-right font-medium">{t("journal.econ.previous")}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={`${e.time}${e.currency}${e.title}`} className={cn("border-t border-border", e.time < nowS && "text-muted-foreground")}>
                  <td className="px-4 py-1.5 tabular-nums">{timeOf.format(new Date(e.time * 1000))}</td>
                  <td className="py-1.5 font-medium">{e.currency}</td>
                  <td className="py-1.5">
                    <span className="flex items-center gap-2">
                      <span className={cn("size-2 shrink-0 rounded-full", DOT[e.impact] ?? "bg-zinc-300")} title={t(`journal.econ.impacts.${e.impact}`)} />
                      {e.title}
                    </span>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{e.forecast || "—"}</td>
                  <td className="px-4 py-1.5 text-right tabular-nums">{e.previous || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="text-xs text-muted-foreground">{t("journal.econ.note")}</p>
    </div>
  );
}
