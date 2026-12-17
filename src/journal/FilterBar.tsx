// The "Filters" button in the top bar: edits the active filter, and saves / loads named filters.
import { useEffect, useState, type ReactNode } from "react";
import { Filter, Save, Trash2, X } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type AccountKind, type Result, type SavedFilter, type Side, type Trade } from "./api";
import { EMPTY_FILTER, SESSIONS, activeCount, normalizeFilter, type Session, type TradeFilterSpec } from "./filters";
import { useJournal } from "./store";
import { Dialog, ErrorNote, btn, btnDanger, btnPrimary, focus, input } from "./ui";
import { askConfirm, askText } from "./confirm";

type F = TradeFilterSpec;

function Chips<T extends string | number>({ options, value, onChange, label }: { options: { v: T; label: string; color?: string }[]; value: T[]; onChange: (v: T[]) => void; label: string }) {
  return (
    <fieldset className="flex flex-col gap-1 text-sm">
      <legend className="mb-1 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.v);
          return (
            <button
              key={String(o.v)}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? value.filter((x) => x !== o.v) : [...value, o.v])}
              className={cn("flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs", on ? "border-primary bg-primary-tint font-medium text-primary" : "border-border hover:bg-muted", focus)}
            >
              {o.color && <span className="size-2 rounded-full" style={{ background: o.color }} aria-hidden />}
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

const num = (s: string) => (s.trim() === "" || Number.isNaN(Number(s)) ? null : Number(s));

function Range({ label, lo, hi, onChange, step = "any" }: { label: string; lo: number | null; hi: number | null; onChange: (lo: number | null, hi: number | null) => void; step?: string }) {
  return (
    <fieldset className="flex flex-col gap-1 text-sm">
      <legend className="mb-1 font-medium">{label}</legend>
      <div className="flex items-center gap-1.5">
        <input type="number" step={step} aria-label={`${label} ${t("journal.filters.min")}`} placeholder={t("journal.filters.min")} className={input} value={lo ?? ""} onChange={(e) => onChange(num(e.target.value), hi)} />
        <span className="text-muted-foreground">–</span>
        <input type="number" step={step} aria-label={`${label} ${t("journal.filters.max")}`} placeholder={t("journal.filters.max")} className={input} value={hi ?? ""} onChange={(e) => onChange(lo, num(e.target.value))} />
      </div>
    </fieldset>
  );
}

function YesNo({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean | null) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <select className={input} value={value == null ? "" : value ? "yes" : "no"} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value === "yes")}>
        <option value="">{t("journal.filters.any")}</option>
        <option value="yes">{t("journal.filters.yes")}</option>
        <option value="no">{t("journal.filters.no")}</option>
      </select>
    </label>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h3 className="border-b border-border pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
    <div className="grid gap-3 sm:grid-cols-2">{children}</div>
  </section>
);

function FilterForm({ initial, symbols, onApply }: { initial: F; symbols: string[]; onApply: (f: F) => void }) {
  const playbooks = useJournal((s) => s.playbooks);
  const tags = useJournal((s) => s.tags);
  const [f, setF] = useState(initial);
  const up = (patch: Partial<F>) => setF((x) => ({ ...x, ...patch }));
  const tagOpts = tags.filter((x) => x.id).map((x) => ({ v: x.id!, label: x.name, color: x.color }));
  const grades = [...new Set(playbooks.flatMap((p) => p.grades))];

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(f);
      }}
    >
      <Group title={t("journal.filters.groups.trade")}>
        <Chips label={t("journal.filters.symbols")} options={symbols.map((s) => ({ v: s, label: s }))} value={f.symbols} onChange={(v) => up({ symbols: v })} />
        <Chips<Side> label={t("journal.trades.side")} options={(["buy", "sell"] as Side[]).map((v) => ({ v, label: t(`journal.trades.${v}`) }))} value={f.side ? [f.side] : []} onChange={(v) => up({ side: v.length ? v[v.length - 1] : null })} />
        <Chips<Result> label={t("journal.filters.result")} options={(["win", "loss", "be"] as Result[]).map((v) => ({ v, label: t(`journal.trades.results.${v}`) }))} value={f.results} onChange={(v) => up({ results: v })} />
        <Chips<Trade["source"]> label={t("journal.filters.source")} options={(["manual", "mt5", "mt4", "csv"] as const).map((v) => ({ v, label: v.toUpperCase() }))} value={f.sources} onChange={(v) => up({ sources: v })} />
        <Chips<AccountKind> label={t("journal.filters.accountKind")} options={(["live", "demo", "prop", "backtest"] as AccountKind[]).map((v) => ({ v, label: t(`journal.accounts.kinds.${v}`) }))} value={f.accountKinds} onChange={(v) => up({ accountKinds: v })} />
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" checked={f.includeOpen} onChange={(e) => up({ includeOpen: e.target.checked })} />
          {t("journal.filters.includeOpen")}
        </label>
      </Group>

      <Group title={t("journal.filters.groups.time")}>
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">{t("journal.filters.dates")}</legend>
          <div className="flex items-center gap-1.5">
            <input type="date" aria-label={t("journal.filters.dateFrom")} className={input} value={f.dateFrom ?? ""} onChange={(e) => up({ dateFrom: e.target.value || null })} />
            <span className="text-muted-foreground">–</span>
            <input type="date" aria-label={t("journal.filters.dateTo")} className={input} value={f.dateTo ?? ""} onChange={(e) => up({ dateTo: e.target.value || null })} />
          </div>
        </fieldset>
        <Chips<Session> label={t("journal.filters.sessions")} options={(Object.keys(SESSIONS) as Session[]).map((v) => ({ v, label: t(`journal.filters.sessionNames.${v}`) }))} value={f.sessions} onChange={(v) => up({ sessions: v })} />
        <Chips<number> label={t("journal.filters.weekdays")} options={t("journal.calendar.weekdays").split(",").map((label, i) => ({ v: i + 1, label }))} value={f.weekdays} onChange={(v) => up({ weekdays: v })} />
        <Range label={t("journal.filters.hour")} lo={f.hourFrom} hi={f.hourTo} step="1" onChange={(a, b) => up({ hourFrom: a, hourTo: b })} />
        <Range label={t("journal.filters.duration")} lo={f.durationMin} hi={f.durationMax} onChange={(a, b) => up({ durationMin: a, durationMax: b })} />
      </Group>

      <Group title={t("journal.filters.groups.numbers")}>
        <Range label={t("journal.filters.pnl")} lo={f.pnlMin} hi={f.pnlMax} onChange={(a, b) => up({ pnlMin: a, pnlMax: b })} />
        <Range label={t("journal.filters.r")} lo={f.rMin} hi={f.rMax} onChange={(a, b) => up({ rMin: a, rMax: b })} />
        <Range label={t("journal.trades.volume")} lo={f.volumeMin} hi={f.volumeMax} onChange={(a, b) => up({ volumeMin: a, volumeMax: b })} />
        <YesNo label={t("journal.filters.hasStop")} value={f.hasStop} onChange={(v) => up({ hasStop: v })} />
      </Group>

      <Group title={t("journal.filters.groups.journal")}>
        <Chips label={t("journal.filters.playbook")} options={[{ v: "none", label: t("journal.filters.noPlaybook") }, ...playbooks.filter((p) => p.id).map((p) => ({ v: p.id!, label: p.name }))]} value={f.playbooks} onChange={(v) => up({ playbooks: v })} />
        {grades.length > 0 && <Chips label={t("journal.journalTab.grade")} options={grades.map((g) => ({ v: g, label: g }))} value={f.grades} onChange={(v) => up({ grades: v })} />}
        <Chips label={t("journal.filters.tagsAny")} options={tagOpts} value={f.tagsAny} onChange={(v) => up({ tagsAny: v })} />
        <Chips label={t("journal.filters.tagsNone")} options={tagOpts} value={f.tagsNone} onChange={(v) => up({ tagsNone: v })} />
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("journal.filters.ratingMin")}</span>
          <select className={input} value={f.ratingMin ?? ""} onChange={(e) => up({ ratingMin: e.target.value ? Number(e.target.value) : null })}>
            <option value="">{t("journal.filters.any")}</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {"★".repeat(n)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("journal.filters.rulesMin")}</span>
          <input type="number" min={0} max={100} className={input} value={f.rulesMin ?? ""} onChange={(e) => up({ rulesMin: num(e.target.value) })} />
        </label>
        <YesNo label={t("journal.filters.hasNotes")} value={f.hasNotes} onChange={(v) => up({ hasNotes: v })} />
      </Group>

      <div className="sticky bottom-0 flex justify-between gap-2 border-t border-border bg-background pt-3">
        <button type="button" className={btn} onClick={() => setF(EMPTY_FILTER)}>
          {t("journal.filters.clearAll")}
        </button>
        <button type="submit" className={btnPrimary}>
          {t("journal.filters.apply")}
        </button>
      </div>
    </form>
  );
}

export function FilterBar() {
  const filter = useJournal((s) => s.filter);
  const setFilter = useJournal((s) => s.setFilter);
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<SavedFilter<F>[]>([]);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const n = activeCount(filter);

  const reloadSaved = () => journalApi.filters<F>().then(setSaved, () => {});
  useEffect(() => {
    reloadSaved();
  }, []);
  useEffect(() => {
    if (!open) return;
    journalApi.trades({ accountId }).then((list) => setSymbols([...new Set(list.map((x) => x.symbol))].sort()), () => {});
  }, [open, accountId, version]);

  const saveCurrent = async () => {
    const name = await askText({ title: t("journal.filters.saveTitle"), label: t("journal.filters.saveName") });
    if (!name?.trim()) return;
    try {
      await journalApi.saveFilter<F>({ name, filter });
      reloadSaved();
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const removeSaved = async (id: string) => {
    if (!(await askConfirm({ message: t("journal.filters.confirmDelete") }))) return;
    await journalApi.deleteFilter(id).catch(() => {});
    reloadSaved();
  };

  return (
    <div className="flex items-center gap-1.5">
      <button type="button" className={cn(btn, n > 0 && "border-primary text-primary")} onClick={() => setOpen(true)}>
        <Filter className="size-3.5" aria-hidden />
        {n > 0 ? t("journal.filters.buttonCount").replace("{n}", String(n)) : t("journal.filters.button")}
      </button>
      {n > 0 && (
        <button type="button" className={cn("rounded-md p-1 hover:bg-muted", focus)} onClick={() => setFilter(EMPTY_FILTER)} aria-label={t("journal.filters.clearAll")}>
          <X className="size-4" aria-hidden />
        </button>
      )}
      {saved.length > 0 && (
        <select
          aria-label={t("journal.filters.saved")}
          className={cn("rounded-md border border-border-strong bg-background px-2 py-1 text-sm", focus)}
          value=""
          onChange={(e) => {
            const s = saved.find((x) => x.id === e.target.value);
            if (s) setFilter(normalizeFilter(s.filter));
          }}
        >
          <option value="">{t("journal.filters.saved")}</option>
          {saved.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      )}
      <Dialog open={open} wide title={t("journal.filters.title")} onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-4">
          <ErrorNote text={error} />
          {(saved.length > 0 || n > 0) && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {n > 0 && (
                <button type="button" className={btn} onClick={saveCurrent}>
                  <Save className="size-3.5" aria-hidden />
                  {t("journal.filters.saveCurrent")}
                </button>
              )}
              {saved.map((s) => (
                <span key={s.id} className="flex items-center gap-1 rounded-full border border-border py-0.5 pl-2.5 pr-1 text-xs">
                  {s.name}
                  <button type="button" className={cn(btnDanger, "border-0 p-0.5")} onClick={() => s.id && removeSaved(s.id)} aria-label={`${t("journal.common.delete")} ${s.name}`}>
                    <Trash2 className="size-3" aria-hidden />
                  </button>
                </span>
              ))}
            </div>
          )}
          {open && (
            <FilterForm
              initial={filter}
              symbols={symbols}
              onApply={(f) => {
                setFilter(f);
                setOpen(false);
              }}
            />
          )}
        </div>
      </Dialog>
    </div>
  );
}
