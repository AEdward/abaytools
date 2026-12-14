// Calendar (F-5): a month of days coloured by P&L, with trade counts and weekly totals.
// Clicking a day opens its daily journal page.
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, NotebookPen } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { formatMoney } from "./format";
import { useZone } from "./store";
import { dailyTotals, monthGrid } from "./stats";
import { todayIn } from "./DaysPage";
import { useViewTrades } from "./useViewTrades";
import { ErrorNote, btn, focus, pnlClass } from "./ui";

const shift = (ym: string, n: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export default function CalendarPage() {
  const zone = useZone();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const thisMonth = todayIn(zone).slice(0, 7);
  const ym = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : thisMonth;
  const setYm = (v: string) => setParams({ month: v }, { replace: true });
  const [y, m] = ym.split("-").map(Number);
  const { trades, currency, error } = useViewTrades();
  const [noted, setNoted] = useState<Set<string>>(new Set());

  const byDate = useMemo(() => new Map(dailyTotals(trades, zone).map((d) => [d.date, d])), [trades, zone]);
  const weeks = useMemo(() => monthGrid(y, m), [y, m]);
  const today = todayIn(zone);

  useEffect(() => {
    let alive = true;
    journalApi.daysWithNotes(`${ym}-01`, `${ym}-31`).then(
      (list) => alive && setNoted(new Set(list)),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [ym]);

  const monthNet = weeks.flat().reduce((s, d) => s + (d ? (byDate.get(d)?.net ?? 0) : 0), 0);
  const money = (v: number) => formatMoney(v, currency, true);
  const title = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  const weekdays = t("journal.calendar.weekdays").split(",");
  const count = (n: number) => (n === 1 ? t("journal.calendar.trade") : t("journal.calendar.trades").replace("{n}", String(n)));

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.calendar.title")}</h1>
          <p className="text-sm text-muted-foreground">
            {title} · {t("journal.calendar.month")} <span className={cn("font-semibold tabular-nums", pnlClass(monthNet))}>{money(monthNet)}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} onClick={() => setYm(shift(ym, -1))} aria-label={t("journal.calendar.prev")}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => setYm(thisMonth)}>
            {t("journal.calendar.thisMonth")}
          </button>
          <button type="button" className={btn} onClick={() => setYm(shift(ym, 1))} aria-label={t("journal.calendar.next")}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      <div className="grid grid-cols-[repeat(7,minmax(0,1fr))_minmax(0,0.9fr)] gap-1.5 text-sm">
        {[...weekdays, t("journal.calendar.week")].map((w) => (
          <div key={w} className="px-2 pb-1 text-xs font-medium text-muted-foreground">
            {w}
          </div>
        ))}
        {weeks.map((week, wi) => {
          const wk = week.reduce(
            (acc, d) => {
              const v = d ? byDate.get(d) : undefined;
              return v ? { net: acc.net + v.net, n: acc.n + v.trades } : acc;
            },
            { net: 0, n: 0 },
          );
          return [
            ...week.map((d, i) => {
              if (!d) return <div key={`e${wi}-${i}`} />;
              const v = byDate.get(d);
              return (
                <button
                  key={d}
                  type="button"
                  onClick={() => navigate(`/days?date=${d}`)}
                  className={cn(
                    "flex min-h-20 flex-col items-start gap-0.5 rounded-lg border p-2 text-left hover:ring-2 hover:ring-primary/40",
                    focus,
                    !v && "border-border",
                    v && v.net > 0 && "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/50",
                    v && v.net < 0 && "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/50",
                    v && v.net === 0 && "border-border bg-muted",
                    d === today && "ring-2 ring-primary",
                  )}
                >
                  <span className="flex w-full items-center justify-between text-xs text-muted-foreground">
                    {Number(d.slice(8))}
                    {noted.has(d) && <NotebookPen className="size-3" aria-label={t("journal.calendar.noted")} />}
                  </span>
                  {v && (
                    <>
                      <span className={cn("font-semibold tabular-nums", pnlClass(v.net))}>{money(v.net)}</span>
                      <span className="text-xs text-muted-foreground">{count(v.trades)}</span>
                    </>
                  )}
                </button>
              );
            }),
            <div key={`w${wi}`} className="flex min-h-20 flex-col justify-center rounded-lg bg-muted p-2">
              {wk.n > 0 && (
                <>
                  <span className={cn("font-semibold tabular-nums", pnlClass(wk.net))}>{money(wk.net)}</span>
                  <span className="text-xs text-muted-foreground">{count(wk.n)}</span>
                </>
              )}
            </div>,
          ];
        })}
      </div>
    </div>
  );
}
