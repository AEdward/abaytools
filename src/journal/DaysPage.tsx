// The daily journal (F-3.1–3.3). Opens on the list of saved journals; a day's page has that
// day's trades, the pre-session plan, post-session review, mood, notes and media, with one
// Save button for the day and the trade being reviewed.
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { TradeDetail, type SaveHandle } from "./TradeDetail";
import { ArrowLeft, ChevronLeft, ChevronRight, LayoutTemplate, Plus } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Day, type Trade } from "./api";
import { formatDateTime, formatMoney, inputToUtc, utcToInput } from "./format";
import { useFiltered, useJournal, useZone } from "./store";
import { Empty, ErrorNote, btn, btnPrimary, focus, input, pnlClass } from "./ui";
import { askConfirm } from "./confirm";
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

function DayForm({ initial, onSaved, saveRef }: { initial: Day; onSaved: (d: Day) => void; saveRef: RefObject<SaveHandle | null> }) {
  const { templates, reload } = useTemplates();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [manage, setManage] = useState(false);
  const up = <K extends keyof Day>(k: K, v: Day[K]) => setD((x) => ({ ...x, [k]: v }));
  const dirty = d.plan !== initial.plan || d.review !== initial.review || d.notes !== initial.notes || d.mood !== initial.mood;

  useImperativeHandle(saveRef, () => ({
    dirty: () => dirty,
    save: async () => {
      if (!dirty) return true;
      setError(null);
      try {
        onSaved(await journalApi.saveDay(d));
        return true;
      } catch (err) {
        setError(friendlyError(err));
        return false;
      }
    },
  }));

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
    <div className="flex flex-col gap-4">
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
      <button type="button" className={cn(btn, "w-fit")} onClick={() => setManage(true)}>
        <LayoutTemplate className="size-3.5" aria-hidden />
        {t("journal.templates.manage")}
      </button>
      <TemplatesDialog
        open={manage}
        onClose={() => {
          setManage(false);
          reload();
        }}
      />
    </div>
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

const longDate = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** Something was written about this trade in the journal. */
const reviewed = (tr: Trade) => !!(tr.notes.trim() || tr.grade || tr.rating || tr.playbookId);

/** The saved journals, newest first: days with anything written, and days with a reviewed trade. */
function DayList({ onOpen }: { onOpen: (date: string) => void }) {
  const zone = useZone();
  const accounts = useJournal((s) => s.accounts);
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const [days, setDays] = useState<Day[] | null>(null);
  const [all, setAll] = useState<Trade[]>([]);
  const trades = useFiltered(all);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([journalApi.listDays(), journalApi.trades({ accountId })]).then(
      ([d, tr]) => {
        if (!alive) return;
        setAll(tr);
        setDays(d);
      },
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [accountId, version]);

  const rows = useMemo(() => {
    const currency = new Map(accounts.map((a) => [a.id, a.currency]));
    const byDay = new Map<string, Trade[]>();
    for (const tr of trades) {
      const d = tradeDay(tr, zone);
      byDay.set(d, [...(byDay.get(d) ?? []), tr]);
    }
    const saved = new Map((days ?? []).map((d) => [d.date, d]));
    const dates = new Set([...saved.keys(), ...[...byDay].filter(([, l]) => l.some(reviewed)).map(([d]) => d)]);
    return [...dates]
      .sort()
      .reverse()
      .map((date) => {
        const list = byDay.get(date) ?? [];
        const pnl = new Map<string, number>();
        for (const tr of list) pnl.set(currency.get(tr.accountId) ?? "", (pnl.get(currency.get(tr.accountId) ?? "") ?? 0) + tr.netPnl);
        const day = saved.get(date);
        const text = [day?.review, day?.notes, day?.plan, ...list.map((x) => x.notes)].find((x) => x?.trim()) ?? "";
        return { date, mood: day?.mood ?? null, text: text.trim(), count: list.length, reviewed: list.filter(reviewed).length, pnl: [...pnl] };
      });
  }, [days, trades, accounts, zone]);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.days.title")}</h1>
          {days && <p className="text-sm text-muted-foreground">{t("journal.days.savedCount").replace("{n}", String(rows.length))}</p>}
        </div>
        <button type="button" className={btnPrimary} onClick={() => onOpen(todayIn(zone))}>
          <Plus className="size-4" aria-hidden />
          {t("journal.days.new")}
        </button>
      </div>
      <ErrorNote text={error} />
      {days && rows.length === 0 ? (
        <Empty title={t("journal.days.emptyTitle")} body={t("journal.days.emptyBody")} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.date}>
              <button type="button" onClick={() => onOpen(r.date)} className={cn("flex w-full items-start justify-between gap-4 rounded-xl border border-border px-4 py-3 text-left hover:bg-muted", focus)}>
                <span className="min-w-0">
                  <span className="font-semibold">
                    {longDate(r.date)} {r.mood && <span aria-label={t(`journal.days.moods.${r.mood}`)}>{MOOD_FACE[r.mood - 1]}</span>}
                  </span>
                  <span className="line-clamp-2 text-sm text-muted-foreground">{r.text || t("journal.days.noText")}</span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  {r.pnl.map(([cur, v]) => (
                    <span key={cur} className={cn("block font-semibold tabular-nums", pnlClass(v))}>
                      {cur ? formatMoney(v, cur, true) : v}
                    </span>
                  ))}
                  <span className="text-xs text-muted-foreground">{t("journal.days.reviewedOf").replace("{n}", String(r.reviewed)).replace("{total}", String(r.count))}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function DaysPage() {
  const [params, setParams] = useSearchParams();
  const date = params.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return <DayList onOpen={(d) => setParams({ date: d })} />;
  return <DayPage date={date} selected={params.get("trade")} go={(p, replace) => setParams(p, { replace })} />;
}

function DayPage({ date, selected, go }: { date: string; selected: string | null; go: (p: Record<string, string>, replace?: boolean) => void }) {
  const zone = useZone();
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const accounts = useJournal((s) => s.accounts);
  const navigate = useNavigate();
  const [day, setDay] = useState<Day | null>(null);
  const [dayTrades, setTrades] = useState<Trade[]>([]);
  const trades = useFiltered(dayTrades);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const dayRef = useRef<SaveHandle>(null);
  const tradeRef = useRef<SaveHandle>(null);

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

  /** One button saves the day and the trade being reviewed. */
  const save = async () => {
    setState("saving");
    const a = (await tradeRef.current?.save()) ?? true;
    const b = (await dayRef.current?.save()) ?? true;
    setState(a && b ? "saved" : "idle");
  };
  /** Runs `next` unless there are unsaved changes the user wants to keep working on. */
  const leave = async (next: () => void) => {
    const unsaved = dayRef.current?.dirty() || tradeRef.current?.dirty();
    if (unsaved && !(await askConfirm({ title: t("journal.days.unsavedTitle"), message: t("journal.days.unsaved"), confirmLabel: t("journal.days.leave") }))) return;
    setState("idle");
    next();
  };
  const toDate = (d: string) => void leave(() => go({ date: d }, true));
  /** Opening another trade saves the one being reviewed first, so nothing typed is lost. */
  const select = async (id: string | null) => {
    if (tradeRef.current && !(await tradeRef.current.save())) return;
    go(id ? { date, trade: id } : { date }, true);
  };

  const tr = dayTrades.find((x) => x.id === selected);
  const acc = tr && accounts.find((a) => a.id === tr.accountId);

  return (
    <div className="flex flex-col gap-6 p-6" onInput={() => setState("idle")} onClickCapture={() => state === "saved" && setState("idle")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" className={btn} onClick={() => void leave(() => go({}))}>
            <ArrowLeft className="size-4" aria-hidden />
            {t("journal.days.allJournals")}
          </button>
          <h1 className="text-xl font-semibold">{longDate(date)}</h1>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className={btn} onClick={() => toDate(addDays(date, -1))} aria-label={t("journal.days.prev")}>
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <input type="date" aria-label={t("journal.days.pickDate")} className={cn(input, "w-auto")} value={date} onChange={(e) => e.target.value && toDate(e.target.value)} />
          <button type="button" className={btn} onClick={() => toDate(addDays(date, 1))} aria-label={t("journal.days.next")}>
            <ChevronRight className="size-4" aria-hidden />
          </button>
          <button type="button" className={btn} onClick={() => toDate(todayIn(zone))}>
            {t("journal.days.today")}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      <DayTrades trades={trades} selected={selected} onSelect={(id) => void select(id)} />
      {tr && acc && (
        <section className="flex flex-col gap-3 rounded-xl border border-primary/40 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t("journal.days.reviewTrade")}</h2>
            <button type="button" className={btn} onClick={() => void select(null)}>
              {t("journal.common.close")}
            </button>
          </div>
          <p className="text-xs text-muted-foreground">{t("journal.days.reviewHint")}</p>
          <TradeDetail
            key={tr.id}
            trade={tr}
            account={acc}
            saveRef={tradeRef}
            onEditNumbers={() => void leave(() => navigate("/trades"))}
            onSaved={(saved) => setTrades((list) => list.map((x) => (x.id === saved.id ? saved : x)))}
          />
        </section>
      )}
      {day && day.date === date && <DayForm key={date} initial={day} onSaved={setDay} saveRef={dayRef} />}
      <MediaPanel key={`media-${date}`} ownerKind="day" ownerId={date} />
      <div className="sticky bottom-0 -mx-6 -mb-6 flex items-center justify-end gap-3 border-t border-border bg-background px-6 py-3">
        {state === "saved" && (
          <span role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            {t("journal.journalTab.saved")}
          </span>
        )}
        <button type="button" className={btnPrimary} disabled={state === "saving"} onClick={() => void save()}>
          {state === "saving" ? t("journal.journalTab.saving") : t("journal.journalTab.save")}
        </button>
      </div>
    </div>
  );
}
