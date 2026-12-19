// Create or change a challenge: which account and pairs it follows, the money, and its rules.
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { MAX_POSITIONS, newChallenge, targets, withPositions, type Challenge } from "./challenge";
import { NO_RULES, baseSymbol, type ChallengeRules } from "./challengeLink";
import { num } from "./challengeCells";
import { askConfirm } from "./confirm";
import { todayIn } from "./DaysPage";
import { SESSIONS, type Session } from "./filters";
import { useJournal, useZone } from "./store";
import { ErrorNote, Field, btn, btnPrimary, focus, input } from "./ui";

const EPOCH = "1970-01-01T00:00:00Z";
const text = (v: number | null | undefined) => (v == null ? "" : String(v));
const positive = (s: string) => {
  const v = num(s);
  return v != null && v > 0 ? v : null;
};
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={cn("rounded-full border px-3 py-1 text-sm", on ? "border-primary bg-primary-tint font-semibold text-primary" : "border-border hover:bg-muted", focus)}>
      {children}
    </button>
  );
}

/** `initial` null = a new challenge. `hasTrades`: the table already holds trades of the account. */
export function ChallengeSetup({ initial, name, hasTrades, onSave, onCancel }: { initial: Challenge | null; name: string; hasTrades: boolean; onSave: (c: Challenge) => void; onCancel: () => void }) {
  const zone = useZone();
  const allAccounts = useJournal((s) => s.accounts);
  const playbooks = useJournal((s) => s.playbooks);
  const accounts = allAccounts.filter((a) => !a.archived || a.id === initial?.link?.accountId);
  const [base] = useState<Challenge>(() => initial ?? { ...newChallenge(), name });
  const [old] = useState<ChallengeRules>(() => base.rules?.[base.rules.length - 1]?.rules ?? NO_RULES);
  const [title, setTitle] = useState(base.name);
  const [accountId, setAccountId] = useState(base.link?.accountId ?? "");
  const [symbols, setSymbols] = useState<string[]>(base.link?.symbols ?? []);
  const [from, setFrom] = useState(base.link?.from ?? todayIn(zone));
  const [start, setStart] = useState(text(base.start));
  const [riskPct, setRiskPct] = useState(text(base.riskPct));
  const [target, setTarget] = useState(text(base.target));
  const [positions, setPositions] = useState(base.positions);
  const [tps, setTps] = useState<string[]>(() => base.tpPips.map(String));
  const [sl, setSl] = useState(text(base.sl));
  const [pip, setPip] = useState(text(base.pipValue));
  const [rules, setRules] = useState(old);
  const [maxRisk, setMaxRisk] = useState(text(old.maxRiskPct));
  const [perDay, setPerDay] = useState(text(old.maxPerDay));
  const [loss, setLoss] = useState(text(old.dailyLoss?.value));
  const [lossUnit, setLossUnit] = useState<"money" | "pct">(old.dailyLoss?.unit ?? "pct");
  const [traded, setTraded] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [error, setError] = useState<string | null>(null);
  const currency = accounts.find((a) => a.id === accountId)?.currency ?? base.currency;

  // Offer the pairs this account has traded.
  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    journalApi.trades({ accountId }).then(
      (list) => alive && setTraded([...new Set(list.map((x) => baseSymbol(x.symbol)))].sort()),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [accountId]);

  const pairs = [...new Set([...traded, ...symbols])];
  const grades = useMemo(() => {
    const own = playbooks.flatMap((p) => p.grades);
    return [...new Set([...(own.length ? own : ["A+", "A", "B", "C"]), ...old.grades])];
  }, [playbooks, old]);
  const addPair = () => {
    const s = baseSymbol(extra);
    if (s && !symbols.includes(s)) setSymbols([...symbols, s]);
    setExtra("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const typed = baseSymbol(extra); // typed but not added yet
    const chosen = typed && !symbols.includes(typed) ? [...symbols, typed] : symbols;
    const money = positive(start);
    if (money == null) return setError(t("journal.challenge.setup.needStart"));
    if (accountId && !chosen.length) return setError(t("journal.challenge.setup.needPair"));
    if (accountId && !from) return setError(t("journal.challenge.setup.needDate"));
    if ([maxRisk, perDay, loss].some((v) => v.trim() && positive(v) == null)) return setError(t("journal.challenge.setup.badNumber"));
    const shown = tps.slice(0, positions);
    if (positive(sl) == null || positive(pip) == null || shown.some((v) => positive(v) == null)) return setError(t("journal.challenge.setup.badPips"));
    const limit = positive(loss);
    const day = positive(perDay);
    const next: ChallengeRules = {
      ...rules,
      maxRiskPct: positive(maxRisk),
      maxPerDay: day == null ? null : Math.max(1, Math.round(day)),
      dailyLoss: limit == null ? null : { value: limit, unit: lossUnit },
    };
    const link = accountId ? { accountId, symbols: chosen, from } : null;
    const rulesChanged = JSON.stringify(next) !== JSON.stringify(old);
    const linkChanged = JSON.stringify(link) !== JSON.stringify(base.link ?? null);
    const ask = (what: "link" | "rules") =>
      askConfirm({ title: t(`journal.challenge.setup.${what}Title`), message: t(`journal.challenge.setup.${what}Confirm`), confirmLabel: t("journal.challenge.setup.change"), danger: false });
    if (hasTrades && linkChanged && !(await ask("link"))) return;
    if (hasTrades && rulesChanged && !(await ask("rules"))) return;

    const versions = base.rules?.length ? base.rules : [{ since: EPOCH, rules: NO_RULES }];
    onSave({
      // Targets of positions not in use are kept, in case they are switched on again.
      ...withPositions(base, positions, [...shown.map((v) => positive(v)!), ...base.tpPips.slice(positions)]),
      sl: positive(sl)!,
      pipValue: positive(pip)!,
      name: title.trim() || name,
      currency,
      start: money,
      riskPct: positive(riskPct) ?? base.riskPct,
      target: positive(target),
      link,
      // Trades already in the table keep the rules they were taken under.
      rules: !rulesChanged ? versions : hasTrades ? [...versions, { since: new Date().toISOString(), rules: next }] : [{ since: EPOCH, rules: next }],
    });
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("journal.challenge.name")}>
          <input className={input} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label={t("journal.challenge.setup.account")} hint={t("journal.challenge.setup.accountHint")}>
          <select
            className={input}
            value={accountId}
            onChange={(e) => {
              setAccountId(e.target.value);
              setTraded([]);
            }}
          >
            <option value="">{t("journal.challenge.setup.noAccount")}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.currency})
              </option>
            ))}
          </select>
        </Field>
      </div>

      {accountId && (
        <>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="mb-1 font-medium">{t("journal.challenge.setup.pairs")}</legend>
            <div className="flex flex-wrap items-center gap-2">
              {pairs.map((s) => (
                <Chip key={s} on={symbols.includes(s)} onClick={() => setSymbols(toggle(symbols, s))}>
                  {s}
                </Chip>
              ))}
              <input
                className={cn(input, "w-32")}
                value={extra}
                maxLength={20}
                placeholder="XAUUSD"
                aria-label={t("journal.challenge.setup.addPair")}
                onChange={(e) => setExtra(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  addPair();
                }}
              />
              <button type="button" className={btn} onClick={addPair} disabled={!extra.trim()}>
                <Plus className="size-3.5" aria-hidden />
                {t("journal.challenge.setup.addPair")}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{t("journal.challenge.setup.pairsHint")}</p>
          </fieldset>
          <Field label={t("journal.challenge.setup.from")} hint={t("journal.challenge.setup.fromHint")} className="sm:w-1/2">
            <input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
        </>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={`${t("journal.challenge.start")} (${currency})`}>
          <input className={input} inputMode="decimal" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t("journal.challenge.riskPct")}>
          <input className={input} inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
        </Field>
        <Field label={t("journal.challenge.target")}>
          <input className={input} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-3 text-sm">
        <legend className="mb-1 font-medium">{t("journal.challenge.setup.positions")}</legend>
        <div className="flex gap-2">
          {Array.from({ length: MAX_POSITIONS }, (_, i) => i + 1).map((n) => (
            <Chip
              key={n}
              on={positions === n}
              onClick={() => {
                setPositions(n);
                // New positions get the next target (15, 30 -> 45), ready to change.
                setTps((old) => targets({ positions: n, tpPips: old.map((v) => positive(v) ?? undefined) as number[] }).map((v, i) => old[i] ?? String(v)).concat(old.slice(n)));
              }}
            >
              {n}
            </Chip>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("journal.challenge.setup.positionsHint")}</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Field label={t("journal.challenge.sl")}>
            <input className={input} inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} />
          </Field>
          {Array.from({ length: positions }, (_, i) => (
            <Field key={i} label={t("journal.challenge.tpPips").replace("{n}", positions === 1 ? "" : String(i + 1))}>
              <input className={input} inputMode="decimal" value={tps[i] ?? ""} onChange={(e) => setTps((old) => Array.from({ length: Math.max(old.length, i + 1) }, (_, j) => (j === i ? e.target.value : (old[j] ?? ""))))} />
            </Field>
          ))}
          <Field label={t("journal.challenge.pipValue")} hint={t("journal.challenge.pipValueHint")}>
            <input className={input} inputMode="decimal" value={pip} onChange={(e) => setPip(e.target.value)} />
          </Field>
        </div>
      </fieldset>

      {accountId && (
        <fieldset className="flex flex-col gap-4 rounded-xl border border-border p-4 text-sm">
          <legend className="px-1 font-semibold">{t("journal.challenge.setup.rules")}</legend>
          <p className="text-xs text-muted-foreground">{t("journal.challenge.setup.rulesHint")}</p>
          <div role="group" aria-label={t("journal.challenge.setup.grades")} className="flex flex-wrap items-center gap-2">
            <span className="w-40 font-medium">{t("journal.challenge.setup.grades")}</span>
            {grades.map((g) => (
              <Chip key={g} on={rules.grades.includes(g)} onClick={() => setRules({ ...rules, grades: toggle(rules.grades, g) })}>
                {g}
              </Chip>
            ))}
          </div>
          <div role="group" aria-label={t("journal.challenge.setup.sessions")} className="flex flex-wrap items-center gap-2">
            <span className="w-40 font-medium">{t("journal.challenge.setup.sessions")}</span>
            {(Object.keys(SESSIONS) as Session[]).map((s) => (
              <Chip key={s} on={rules.sessions.includes(s)} onClick={() => setRules({ ...rules, sessions: toggle(rules.sessions, s) })}>
                {t(`journal.filters.sessionNames.${s}`)}
              </Chip>
            ))}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("journal.challenge.setup.maxRisk")} hint={t("journal.challenge.setup.maxRiskHint")}>
              <input className={input} inputMode="decimal" value={maxRisk} onChange={(e) => setMaxRisk(e.target.value)} />
            </Field>
            <Field label={t("journal.challenge.setup.perDay")}>
              <input className={input} inputMode="numeric" value={perDay} onChange={(e) => setPerDay(e.target.value)} />
            </Field>
            <Field label={t("journal.challenge.setup.dailyLoss")} hint={t("journal.challenge.setup.dailyLossHint")}>
              <span className="flex gap-1">
                <input className={input} inputMode="decimal" value={loss} onChange={(e) => setLoss(e.target.value)} />
                <select className={cn(input, "w-20")} value={lossUnit} aria-label={t("journal.challenge.setup.unit")} onChange={(e) => setLossUnit(e.target.value as "money" | "pct")}>
                  <option value="pct">%</option>
                  <option value="money">{currency}</option>
                </select>
              </span>
            </Field>
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={rules.needStop} onChange={(e) => setRules({ ...rules, needStop: e.target.checked })} />
            <span className="font-medium">{t("journal.challenge.setup.needStop")}</span>
          </label>
        </fieldset>
      )}

      <ErrorNote text={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={btn} onClick={onCancel}>
          {t("journal.common.cancel")}
        </button>
        <button type="submit" className={btnPrimary}>
          {initial ? t("journal.common.save") : t("journal.challenge.setup.create")}
        </button>
      </div>
    </form>
  );
}
