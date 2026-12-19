// The trade page (F-2.1, F-2.2–2.4): numbers, the trade journal (rating, setup, grade, notes)
// and media. The chart with entry/exit and the running P&L line come with candles (phase 7).
import { useImperativeHandle, useState, type RefObject } from "react";
import { Pencil } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type Trade } from "./api";
import { formatDateTime, formatDuration, formatMoney } from "./format";
import { useJournal, useZone } from "./store";
import { ErrorNote, Field, btn, btnPrimary, focus, input, pnlClass } from "./ui";
import { TradeChart } from "./TradeChart";
import { tradeExcursion } from "./excursion";
import { MediaPanel, StarRating, TemplatePicker, appendText, useTemplates } from "./notes";

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex flex-col rounded-lg bg-muted px-3 py-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("font-semibold tabular-nums", className)}>{value}</span>
    </div>
  );
}

/** Lets a page save this form with its own button (the daily journal has one Save for all). */
export interface SaveHandle {
  /** Something was changed since the last save. */
  dirty: () => boolean;
  /** Saves if needed; false when it failed (the form shows why). */
  save: () => Promise<boolean>;
}

export function TradeDetail({ trade, account, onEditNumbers, onSaved, saveRef }: { trade: Trade; account: Account; onEditNumbers: () => void; onSaved: (t: Trade) => void; saveRef?: RefObject<SaveHandle | null> }) {
  const zone = useZone();
  const { templates } = useTemplates();
  const [notes, setNotes] = useState(trade.notes);
  const [rating, setRating] = useState(trade.rating);
  const [setup, setSetup] = useState(trade.setup);
  const [grade, setGrade] = useState(trade.grade);
  const [playbookId, setPlaybookId] = useState(trade.playbookId);
  const [rulesChecked, setRulesChecked] = useState(trade.rulesChecked);
  const [tagIds, setTagIds] = useState(trade.tagIds);
  const playbooks = useJournal((s) => s.playbooks);
  const tags = useJournal((s) => s.tags);
  const pb = playbooks.find((p) => p.id === playbookId);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const cur = account.currency;
  const ex = tradeExcursion(trade);
  const excursionText = (v: number, r: number | null) => `${+v.toFixed(5)}${r != null ? ` (${r}R)` : ""}`;
  const costs = Math.abs(trade.commission) + Math.abs(trade.fees) - trade.swap;

  const dirty =
    notes !== trade.notes ||
    rating !== trade.rating ||
    setup !== trade.setup ||
    grade !== trade.grade ||
    playbookId !== trade.playbookId ||
    rulesChecked.join() !== trade.rulesChecked.join() ||
    [...tagIds].sort().join() !== [...trade.tagIds].sort().join();

  const saveNow = async (): Promise<boolean> => {
    setState("saving");
    setError(null);
    try {
      onSaved(await journalApi.saveTradeJournal({ id: trade.id, notes, rating, setup, grade, playbookId, rulesChecked, tagIds }));
      setState("saved");
      return true;
    } catch (err) {
      setError(friendlyError(err));
      setState("idle");
      return false;
    }
  };
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    void saveNow();
  };
  useImperativeHandle(saveRef, () => ({ dirty: () => dirty, save: () => (dirty ? saveNow() : Promise.resolve(true)) }));
  const touch = () => state === "saved" && setState("idle");

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {trade.symbol} · <span className={trade.side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{t(`journal.trades.${trade.side}`)}</span> · {account.name}
          </h3>
          <button type="button" className={btn} onClick={onEditNumbers}>
            <Pencil className="size-3.5" aria-hidden />
            {t("journal.trades.editNumbers")}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label={t("journal.journalTab.netPnl")} value={formatMoney(trade.netPnl, cur, true)} className={pnlClass(trade.netPnl)} />
          <Stat label={t("journal.journalTab.rr")} value={trade.rMultiple != null ? `${trade.rMultiple > 0 ? "+" : ""}${trade.rMultiple}R` : "—"} />
          <Stat label={t("journal.journalTab.costs")} value={formatMoney(costs, cur)} />
          <Stat label={t("journal.journalTab.duration")} value={trade.closeTime ? formatDuration(trade.openTime, trade.closeTime) : t("journal.trades.open")} />
          <Stat label={t("journal.trades.cols.opened")} value={formatDateTime(trade.openTime, zone)} />
          <Stat label={t("journal.trades.closeTime")} value={trade.closeTime ? formatDateTime(trade.closeTime, zone) : "—"} />
          <Stat label={`${t("journal.trades.entry")} → ${t("journal.trades.exit")}`} value={`${trade.entry} → ${trade.exit ?? "—"}`} />
          <Stat label={`${t("journal.trades.stop")} / ${t("journal.trades.target")}`} value={`${trade.stop ?? "—"} / ${trade.target ?? "—"}`} />
          {trade.mae != null && trade.mfe != null && (
            <>
              <Stat label={t("journal.excursion.mae")} value={excursionText(trade.mae, ex.maeR)} className="text-red-700 dark:text-red-400" />
              <Stat label={t("journal.excursion.mfe")} value={excursionText(trade.mfe, ex.mfeR)} className="text-emerald-700 dark:text-emerald-400" />
              <Stat label={t("journal.excursion.kept")} value={ex.keptPct == null ? "—" : `${ex.keptPct}%`} />
            </>
          )}
        </div>
      </section>
      <TradeChart trade={trade} account={account} onTrade={onSaved} />

      <form onSubmit={save} onChange={touch} className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">{t("journal.journalTab.title")}</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <StarRating
            label={t("journal.journalTab.rating")}
            value={rating}
            onChange={(v) => {
              setRating(v);
              touch();
            }}
          />
          <Field label={t("journal.journalTab.setup")} hint={pb ? undefined : t("journal.journalTab.setupHint")}>
            {playbooks.length > 0 && (
              <select
                className={input}
                value={playbookId ?? ""}
                aria-label={t("journal.filters.playbook")}
                onChange={(e) => {
                  const id = e.target.value || null;
                  setPlaybookId(id);
                  setRulesChecked([]);
                  const p = playbooks.find((x) => x.id === id);
                  setSetup(p ? p.name : "");
                }}
              >
                <option value="">{t("journal.journalTab.ownSetup")}</option>
                {playbooks
                  .filter((p) => !p.archived || p.id === playbookId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
            )}
            {!pb && <input className={input} value={setup} maxLength={100} onChange={(e) => setSetup(e.target.value)} aria-label={t("journal.journalTab.setup")} />}
          </Field>
          <Field label={t("journal.journalTab.grade")} hint={pb?.grades.length ? undefined : t("journal.journalTab.gradeHint")}>
            {pb?.grades.length ? (
              <select className={input} value={grade} onChange={(e) => setGrade(e.target.value)}>
                <option value="">—</option>
                {[...new Set([...pb.grades, ...(grade ? [grade] : [])])].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            ) : (
              <input className={input} value={grade} maxLength={20} onChange={(e) => setGrade(e.target.value)} />
            )}
          </Field>
        </div>
        {pb && pb.rules.length > 0 && (
          <fieldset className="flex flex-col gap-1.5 rounded-lg border border-border p-3 text-sm">
            <legend className="px-1 font-medium">
              {t("journal.playbooks.rules")} · {Math.round((rulesChecked.length / pb.rules.length) * 100)}%
            </legend>
            {pb.rules.map((r, i) => (
              <label key={i} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={rulesChecked.includes(i)}
                  onChange={(e) => {
                    setRulesChecked((x) => (e.target.checked ? [...x, i].sort((a, b) => a - b) : x.filter((y) => y !== i)));
                    touch();
                  }}
                />
                {r}
              </label>
            ))}
          </fieldset>
        )}
        {tags.length > 0 && (
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">{t("journal.tags.title")}</legend>
            <div className="flex flex-wrap gap-1.5">
              {tags.map((g) => {
                const on = !!g.id && tagIds.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      if (!g.id) return;
                      setTagIds((x) => (on ? x.filter((y) => y !== g.id) : [...x, g.id!]));
                      touch();
                    }}
                    className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs", on ? "font-medium" : "border-border text-muted-foreground hover:bg-muted", focus)}
                    style={on ? { borderColor: g.color, background: `${g.color}22` } : undefined}
                  >
                    <span className="size-2 rounded-full" style={{ background: g.color }} aria-hidden />
                    {g.name}
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="trade-notes" className="font-medium">
              {t("journal.journalTab.notes")}
            </label>
            <TemplatePicker
              templates={templates}
              kind="trade"
              onPick={(body) => {
                setNotes((n) => appendText(n, body));
                touch();
              }}
            />
          </div>
          <textarea id="trade-notes" className={cn(input, "min-h-40")} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <ErrorNote text={error} />
        {!saveRef && <div className="flex items-center justify-end gap-3">
          {state === "saved" && <span className="text-sm text-emerald-700 dark:text-emerald-400">{t("journal.journalTab.saved")}</span>}
          <button type="submit" className={btnPrimary} disabled={state === "saving"}>
            {state === "saving" ? t("journal.journalTab.saving") : t("journal.journalTab.save")}
          </button>
        </div>}
      </form>

      <MediaPanel ownerKind="trade" ownerId={trade.id} />
    </div>
  );
}
