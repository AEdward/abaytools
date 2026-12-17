// The daily journal (F-3.1–3.3): one page per day in the journal's time zone, with the
// pre-session plan, post-session review, mood, notes, media and that day's trades.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { TradeDetail } from "./TradeDetail";
import { ChevronLeft, ChevronRight, LayoutTemplate } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Day, type Trade } from "./api";
import { formatDateTime, formatMoney, inputToUtc, utcToInput } from "./format";
import { useFiltered, useJournal, useZone } from "./store";
import { ErrorNote, btn, btnPrimary, focus, input, pnlClass } from "./ui";
import { tradeDay } from "./stats";
import { MediaPanel, TemplatePicker, TemplatesDialog, appendText, useTemplates } from "./notes";

/** "2026-12-14" plus `n` days. */
export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Today's date in `zone`. */
export const todayIn = (zone?: string) => utcToInput(new Date().toISOString(), zone).slice(0, 10);

/** The UTC range [from, to) that a calendar day covers in `zone`. */
export const dayRange = (date: string, zone?: string) => ({ from: inputToUtc(`${date}T00:00`, zone), to: inputToUtc(`${addDays(date, 1)}T00:00`, zone) });

const MOODS = [1, 2, 3, 4, 5];
const MOOD_FACE = ["😣", "🙁", "😐", "🙂", "😄"];

function DayForm({ initial, onSaved }: { initial: Day; onSaved: (d: Day) => void }) {
  const { templates, reload } = useTemplates();
  const [d, setD] = useState(initial);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const up = <K extends keyof Day>(k: K, v: Day[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    setState("idle");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("saving");
    setError(null);
    try {
      onSaved(await journalApi.saveDay(d));
      setState("saved");
    } catch (err) {
      setError(friendlyError(err));
      setState("idle");
    }
  };

  const area = (k: "plan" | "review" | "notes", tall = true) => (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`day-${k}`} className="font-medium">
          {t(`journal.days.${k}`)}
        </label>
        {k !== "notes" && <TemplatePicker templates={templates} kind="day" onPick={(body) => up(k, appendText(d[k], body))} />}
      </div>
      <textarea id={`day-${k}`} className={cn(input, tall ? "min-h-36" : "min-h-20")} value={d[k]} onChange={(e) => up(k, e.target.value)} />
    </div>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1 font-medium">{t("journal.days.mood")}</legend>
        <div className="flex gap-1">
          {MOODS.map((m) => (
            <button
              key={m}
              type="button"
              title={t(`journal.days.moods.${m}`)}
              aria-label={t(`journal.days.moods.${m}`)}
              aria-pressed={d.mood === m}
              onClick={() => up("mood", d.mood === m ? null : m)}
              className={cn("rounded-md border px-2 py-1 text-lg", d.mood === m ? "border-primary bg-primary-tint" : "border-border hover:bg-muted", focus)}
            >
              {MOOD_FACE[m - 1]}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 lg:grid-cols-2">
        {area("plan")}
        {area("review")}
      </div>
      {area("notes", false)}
      <ErrorNote text={error} />
      <div className="flex items-center justify-between gap-3">
        <button type="button" className={btn} onClick={() => setManage(true)}>
          <LayoutTemplate className="size-3.5" aria-hidden />
          {t("journal.templates.manage")}
        </button>
        <div className="flex items-center gap-3">
          {state === "saved" && <span className="text-sm text-emerald-700 dark:text-emerald-400">{t("journal.journalTab.saved")}</span>}
          <button type="submit" className={btnPrimary} disabled={state === "saving"}>
            {state === "saving" ? t("journal.journalTab.saving") : t("journal.common.save")}
          </button>
        </div>
      </div>
      <TemplatesDialog
        open={manage}
        onClose={() => {
          setManage(false);
          reload();
        }}
      />
    </form>
  );
}

function DayTrades({ trades, selected, onSelect }: { trades: Trade[]; selected: string | null; onSelect: (id: string | null) => void }) {
  const accounts = useJournal((s) => s.accounts);
  const zone = useZone();
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  // P&L per currency: accounts in different currencies are not added together here.
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const tr of trades) {
      const cur = byId.get(tr.accountId)?.currency ?? "";
      m.set(cur, (m.get(cur) ?? 0) + tr.netPnl);
    }
    return [...m.entries()];
  }, [trades, byId]);
  const won = trades.filter((x) => x.result === "win").length;
  const lost = trades.filter((x) => x.result === "loss").length;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">{t("journal.days.trades")}</h2>
        <span className="text-sm text-muted-foreground">
          {t("journal.days.counts").replace("{total}", String(trades.length)).replace("{won}", String(won)).replace("{lost}", String(lost))}
          {totals.map(([cur, v]) => (
            <span key={cur} className={cn("ml-3 font-semibold tabular-nums", pnlClass(v))}>
              {t("journal.days.dayPnl")} {formatMoney(v, cur, true)}
            </span>
          ))}
        </span>
      </div>
      {trades.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("journal.days.noTrades")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {trades.map((tr) => {
            const acc = byId.get(tr.accountId);
            return (
              <li key={tr.id}>
                <button
                  type="button"
                  aria-pressed={selected === tr.id}
                  onClick={() => onSelect(selected === tr.id ? null : tr.id)}
                  className={cn("flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted", focus, selected === tr.id && "bg-primary-tint")}
                >
                <span>
                  <span className="font-medium">{tr.symbol}</span>{" "}
                  <span className={tr.side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{t(`journal.trades.${tr.side}`)}</span>
                  <span className="ml-2 text-xs text-muted-foreground">{formatDateTime(tr.openTime, zone)}</span>
                  {tr.setup && <span className="ml-2 text-xs text-muted-foreground">{tr.setup}</span>}
                </span>
                <span className={cn("font-medium tabular-nums", pnlClass(tr.netPnl))}>{acc ? formatMoney(tr.netPnl, acc.currency, true) : tr.netPnl}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export default function DaysPage() {
  const zone = useZone();
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayIn(zone);
  const setDate = (d: string) => setParams({ date: d }, { replace: true });
  const selected = params.get("trade");
  const select = (id: string | null) => setParams(id ? { date, trade: id } : { date }, { replace: true });
  const accounts = useJournal((s) => s.accounts);
  const navigate = useNavigate();
  const [day, setDay] = useState<Day | null>(null);
  const [dayTrades, setTrades] = useState<Trade[]>([]);
  const trades = useFiltered(dayTrades);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    journalApi.day(date).then(
      (d) => {
        setDay(d);
        setError(null);
      },
      (e) => setError(friendlyError(e)),
    );
    // Same rule as the calendar: a trade belongs to the day it closed (open trades: the day they
    // opened). The list is asked by open time, so look back far enough for trades held for days.
    const { to } = dayRange(date, zone);
    const from = dayRange(addDays(date, -60), zone).from;
    journalApi.trades({ accountId, from, to }).then(
      (list) => setTrades(list.filter((tr) => tradeDay(tr, zone) === date).reverse()),
      (e) => setError(friendlyError(e)),
    );
    // version: reload after an MT5 sync
  }, [date, zone, accountId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  const title = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.days.title")}</h1>
          <p className="text-sm text-muted-foreground">{title}</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} onClick={() => setDate(addDays(date, -1))} aria-label={t("journal.days.prev")}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <input type="date" aria-label={t("journal.days.pickDate")} className={cn(input, "w-auto")} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
          <button type="button" className={btn} onClick={() => setDate(addDays(date, 1))} aria-label={t("journal.days.next")}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => setDate(todayIn(zone))}>
            {t("journal.days.today")}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      <DayTrades trades={trades} selected={selected} onSelect={select} />
      {(() => {
        const tr = dayTrades.find((x) => x.id === selected);
        const acc = tr && accounts.find((a) => a.id === tr.accountId);
        if (!tr || !acc) return null;
        return (
          <section className="flex flex-col gap-3 rounded-xl border border-primary/40 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t("journal.days.reviewTrade")}</h2>
              <button type="button" className={btn} onClick={() => select(null)}>
                {t("journal.common.close")}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{t("journal.days.reviewHint")}</p>
            <TradeDetail
              key={tr.id}
              trade={tr}
              account={acc}
              onEditNumbers={() => navigate("/trades")}
              onSaved={(saved) => setTrades((list) => list.map((x) => (x.id === saved.id ? saved : x)))}
            />
          </section>
        );
      })()}
      {day && day.date === date && <DayForm key={date} initial={day} onSaved={setDay} />}
      <MediaPanel key={`media-${date}`} ownerKind="day" ownerId={date} />
    </div>
  );
}
