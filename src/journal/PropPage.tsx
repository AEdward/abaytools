// Prop firm rules (F-9): a rule set per account (from a preset or by hand) and live meters with
// warnings at 70% and 90% and a "rule broken" marker.
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type PropRules, type Trade } from "./api";
import { formatMoney } from "./format";
import { PRESETS, presetRules, propMeters, type Level, type Meter } from "./prop";
import { useJournal, useZone } from "./store";
import { todayIn } from "./DaysPage";
import { Dialog, Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, input } from "./ui";
import { askConfirm } from "./confirm";

const EMPTY: PropRules = { preset: "custom", dailyLoss: null, maxDrawdown: null, drawdownMode: "fixed", profitTarget: null, minDays: null, consistencyPct: null };

const LEVEL_BAR: Record<Level, string> = { ok: "bg-emerald-500", warn: "bg-amber-500", danger: "bg-orange-600", broken: "bg-red-600", done: "bg-emerald-600" };

function MeterRow({ m, currency }: { m: Meter; currency: string }) {
  const money = (v: number) => formatMoney(v, currency);
  const value =
    m.rule === "minDays"
      ? t("journal.prop.daysOf").replace("{n}", String(m.used)).replace("{of}", String(m.limit))
      : m.rule === "consistency"
        ? t("journal.prop.consistencyOf").replace("{n}", String(m.used)).replace("{of}", String(m.limit))
        : `${money(m.used)} / ${money(m.limit)}`;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 font-medium">
          {t(`journal.prop.rules.${m.rule}`)}
          {m.level === "broken" && (
            <span className="flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950 dark:text-red-300">
              <ShieldAlert className="size-3" aria-hidden />
              {t("journal.prop.broken")}
            </span>
          )}
          {(m.level === "warn" || m.level === "danger") && <AlertTriangle className={cn("size-3.5", m.level === "warn" ? "text-amber-600" : "text-orange-600")} aria-label={t(`journal.prop.levels.${m.level}`)} />}
          {m.level === "done" && <CheckCircle2 className="size-3.5 text-emerald-600" aria-label={t("journal.prop.levels.done")} />}
        </span>
        <span className="tabular-nums text-muted-foreground">
          {value} · {Math.round(m.pct)}%
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(m.pct))} aria-label={t(`journal.prop.rules.${m.rule}`)}>
        <div className={cn("h-full rounded-full", LEVEL_BAR[m.level])} style={{ width: `${Math.min(100, m.pct)}%` }} />
      </div>
      {m.everBroken && m.pct < 100 && <span className="text-xs text-red-700 dark:text-red-400">{t("journal.prop.brokenBefore")}</span>}
    </div>
  );
}

function RulesForm({ account, initial, onDone }: { account: Account; initial: PropRules; onDone: (changed: boolean) => void }) {
  const [r, setR] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const up = (patch: Partial<PropRules>) => setR((x) => ({ ...x, ...patch, preset: patch.preset ?? "custom" }));
  const str = (v: string) => (v.trim() ? v.trim() : null);
  const int = (v: string) => (v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

  const applyPreset = (id: string) => {
    const p = presetRules(id, account);
    if (p) setR(p);
    else setError(t("journal.prop.needBalance"));
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await journalApi.savePropRules(account.id, r);
      onDone(true);
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const remove = async () => {
    if (!(await askConfirm({ message: t("journal.prop.confirmRemove") }))) return;
    await journalApi.deletePropRules(account.id).catch(() => {});
    onDone(true);
  };

  return (
    <form onSubmit={save} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium">{t("journal.prop.presets")}</span>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" className={btn} onClick={() => applyPreset(p.id)}>
            {t(`journal.prop.presetNames.${p.id}`)}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t("journal.prop.presetHint")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={`${t("journal.prop.rules.dailyLoss")} (${account.currency})`}>
          <input className={input} inputMode="decimal" value={r.dailyLoss ?? ""} onChange={(e) => up({ dailyLoss: str(e.target.value) })} />
        </Field>
        <Field label={`${t("journal.prop.rules.maxDrawdown")} (${account.currency})`}>
          <input className={input} inputMode="decimal" value={r.maxDrawdown ?? ""} onChange={(e) => up({ maxDrawdown: str(e.target.value) })} />
        </Field>
        <Field label={t("journal.prop.mode")} hint={t(`journal.prop.modeHint.${r.drawdownMode}`)}>
          <select className={input} value={r.drawdownMode} onChange={(e) => up({ drawdownMode: e.target.value as PropRules["drawdownMode"] })}>
            <option value="fixed">{t("journal.prop.modes.fixed")}</option>
            <option value="trailing">{t("journal.prop.modes.trailing")}</option>
          </select>
        </Field>
        <Field label={`${t("journal.prop.rules.profitTarget")} (${account.currency})`}>
          <input className={input} inputMode="decimal" value={r.profitTarget ?? ""} onChange={(e) => up({ profitTarget: str(e.target.value) })} />
        </Field>
        <Field label={t("journal.prop.rules.minDays")}>
          <input className={input} type="number" min={1} max={365} value={r.minDays ?? ""} onChange={(e) => up({ minDays: int(e.target.value) })} />
        </Field>
        <Field label={t("journal.prop.consistencyLabel")} hint={t("journal.prop.consistencyHint")}>
          <input className={input} type="number" min={1} max={100} value={r.consistencyPct ?? ""} onChange={(e) => up({ consistencyPct: int(e.target.value) })} />
        </Field>
      </div>
      <ErrorNote text={error} />
      <div className="flex items-center justify-between gap-2">
        {initial !== EMPTY ? (
          <button type="button" className={btnDanger} onClick={remove}>
            {t("journal.prop.remove")}
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" className={btn} onClick={() => onDone(false)}>
            {t("journal.common.cancel")}
          </button>
          <button type="submit" className={btnPrimary}>
            {t("journal.common.save")}
          </button>
        </div>
      </div>
    </form>
  );
}

function AccountCard({ account, trades }: { account: Account; trades: Trade[] }) {
  const zone = useZone();
  const [rules, setRules] = useState<PropRules | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => {
    journalApi.propRules(account.id).then(
      (r) => {
        setRules(r);
        setLoaded(true);
      },
      () => setLoaded(true),
    );
  }, [account.id]);
  useEffect(load, [load]);
  const meters = useMemo(() => (rules ? propMeters(rules, account, trades, todayIn(zone), zone) : []), [rules, account, trades, zone]);
  const worst = meters.find((m) => m.level === "broken") ? "broken" : meters.find((m) => m.level === "danger") ? "danger" : meters.find((m) => m.level === "warn") ? "warn" : null;

  return (
    <section className={cn("flex flex-col gap-4 rounded-xl border p-4", worst === "broken" ? "border-red-400 dark:border-red-800" : worst ? "border-amber-400 dark:border-amber-800" : "border-border")}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">{account.name}</h2>
          <p className="text-xs text-muted-foreground">
            {t(`journal.accounts.kinds.${account.kind}`)} · {formatMoney(account.startingBalance, account.currency)}
            {rules?.preset && rules.preset !== "custom" && ` · ${t(`journal.prop.presetNames.${rules.preset}`)}`}
          </p>
        </div>
        <button type="button" className={btn} onClick={() => setEditing(true)}>
          {rules ? t("journal.prop.editRules") : t("journal.prop.setRules")}
        </button>
      </div>
      {loaded && !rules && <p className="text-sm text-muted-foreground">{t("journal.prop.noRules")}</p>}
      {meters.map((m) => (
        <MeterRow key={m.rule} m={m} currency={account.currency} />
      ))}
      <Dialog open={editing} title={`${t("journal.prop.title")}: ${account.name}`} onClose={() => setEditing(false)}>
        {editing && (
          <RulesForm
            account={account}
            initial={rules ?? EMPTY}
            onDone={(changed) => {
              setEditing(false);
              if (changed) load();
            }}
          />
        )}
      </Dialog>
    </section>
  );
}

export default function PropPage() {
  const accounts = useJournal((s) => s.accounts);
  const version = useJournal((s) => s.version);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    journalApi.trades({}).then(
      (list) => alive && setTrades(list),
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [version]);
  // Prop accounts first; any other open account can have rules too.
  const list = [...accounts.filter((a) => !a.archived)].sort((a, b) => Number(b.kind === "prop") - Number(a.kind === "prop"));

  return (
    <div className="flex flex-col gap-4 p-6">
      <div>
        <h1 className="text-xl font-semibold">{t("journal.prop.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("journal.prop.subtitle")}</p>
      </div>
      <ErrorNote text={error} />
      {list.length === 0 ? (
        <Empty title={t("journal.trades.noAccountTitle")} body={t("journal.trades.noAccountBody")} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {list.map((a) => (
            <AccountCard key={a.id} account={a} trades={trades} />
          ))}
        </div>
      )}
    </div>
  );
}
