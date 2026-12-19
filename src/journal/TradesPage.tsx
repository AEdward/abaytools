import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type Side, type Trade, type TradeInput } from "./api";
import { formatDateTime, formatDuration, formatMoney, inputToUtc, minorToInput, utcToInput } from "./format";
import { useFiltered, useJournal, useZone } from "./store";
import { Dialog, Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, focus, input, pnlClass } from "./ui";
import { TradeDetail } from "./TradeDetail";
import { askConfirm } from "./confirm";
import { PERIODS, inPeriod, periodRange, type Period } from "./period";
import { todayIn } from "./DaysPage";

/** Form state: times as datetime-local strings in the user's zone. */
type Draft = Omit<TradeInput, "openTime" | "closeTime" | "exit" | "stop" | "target"> & {
  openTime: string;
  closeTime: string;
  exit: string;
  stop: string;
  target: string;
};

function draftFor(trade: Trade | null, account: Account, zone?: string): Draft {
  if (!trade) {
    const now = utcToInput(new Date().toISOString(), zone);
    return { accountId: account.id, symbol: "", side: "buy", openTime: now, closeTime: now, entry: "", exit: "", volume: "", stop: "", target: "", grossPnl: "", commission: "", swap: "", fees: "", notes: "" };
  }
  const cur = account.currency;
  return {
    id: trade.id,
    accountId: trade.accountId,
    symbol: trade.symbol,
    side: trade.side,
    openTime: utcToInput(trade.openTime, zone),
    closeTime: trade.closeTime ? utcToInput(trade.closeTime, zone) : "",
    entry: trade.entry,
    exit: trade.exit ?? "",
    volume: trade.volume,
    stop: trade.stop ?? "",
    target: trade.target ?? "",
    grossPnl: minorToInput(trade.grossPnl, cur),
    commission: minorToInput(trade.commission, cur),
    swap: minorToInput(trade.swap, cur),
    fees: minorToInput(trade.fees, cur),
    notes: trade.notes,
  };
}

function TradeForm({ initial, accounts, onDone }: { initial: Draft; accounts: Account[]; onDone: (changed: boolean) => void }) {
  const zone = useZone();
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const currency = accounts.find((a) => a.id === d.accountId)?.currency ?? "";
  const orNull = (s: string) => (s.trim() ? s.trim() : null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await journalApi.saveTrade({
        ...d,
        openTime: inputToUtc(d.openTime, zone),
        closeTime: d.closeTime ? inputToUtc(d.closeTime, zone) : null,
        exit: orNull(d.exit),
        stop: orNull(d.stop),
        target: orNull(d.target),
      });
      onDone(true);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!d.id || !(await askConfirm({ message: t("journal.trades.confirmDelete") }))) return;
    try {
      await journalApi.deleteTrade(d.id);
      onDone(true);
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  const num = (k: keyof Draft, label: string, hint?: string, required = false) => (
    <Field label={label} hint={hint}>
      <input className={cn(input, "tabular-nums")} inputMode="decimal" value={d[k] as string} onChange={(e) => up(k, e.target.value)} required={required} />
    </Field>
  );

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Field label={t("journal.trades.account")} className="col-span-2">
        <select className={input} value={d.accountId} onChange={(e) => up("accountId", e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.currency})
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("journal.trades.symbol")}>
        <input className={input} value={d.symbol} onChange={(e) => up("symbol", e.target.value.toUpperCase())} placeholder="XAUUSD" required maxLength={32} autoFocus />
      </Field>
      <fieldset className="flex flex-col gap-1 text-sm">
        <legend className="mb-1 font-medium">{t("journal.trades.side")}</legend>
        <div className="flex overflow-hidden rounded-md border border-border-strong">
          {(["buy", "sell"] as Side[]).map((s) => (
            <label key={s} className={cn("flex-1 cursor-pointer px-3 py-1.5 text-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary", d.side === s && (s === "buy" ? "bg-emerald-600 text-white" : "bg-red-600 text-white"))}>
              <input type="radio" name="side" value={s} checked={d.side === s} onChange={() => up("side", s)} className="sr-only" />
              {t(`journal.trades.${s}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <Field label={t("journal.trades.openTime")} className="col-span-2">
        <input type="datetime-local" className={input} value={d.openTime} onChange={(e) => up("openTime", e.target.value)} required />
      </Field>
      <Field label={t("journal.trades.closeTime")} className="col-span-2">
        <input type="datetime-local" className={input} value={d.closeTime} onChange={(e) => up("closeTime", e.target.value)} />
      </Field>
      {num("entry", t("journal.trades.entry"), undefined, true)}
      {num("exit", t("journal.trades.exit"))}
      {num("stop", t("journal.trades.stop"))}
      {num("target", t("journal.trades.target"))}
      {num("volume", t("journal.trades.volume"), t("journal.trades.volumeHint"), true)}
      {num("grossPnl", `${t("journal.trades.gross")} (${currency})`, t("journal.trades.grossHint"), true)}
      {num("commission", t("journal.trades.commission"), t("journal.trades.costHint"))}
      {num("swap", t("journal.trades.swap"), t("journal.trades.swapHint"))}
      {num("fees", t("journal.trades.fees"), t("journal.trades.costHint"))}
      {!d.id && (
        <Field label={t("journal.trades.notes")} className="col-span-2 sm:col-span-4">
          <textarea className={cn(input, "min-h-24")} value={d.notes} onChange={(e) => up("notes", e.target.value)} />
        </Field>
      )}
      <div className="col-span-2 sm:col-span-4">
        <ErrorNote text={error} />
      </div>
      <div className="col-span-2 flex items-center justify-between gap-2 sm:col-span-4">
        {d.id ? (
          <button type="button" className={btnDanger} onClick={remove}>
            <Trash2 className="size-3.5" aria-hidden />
            {t("journal.common.delete")}
          </button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <button type="button" className={btn} onClick={() => onDone(false)}>
            {t("journal.common.cancel")}
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {t("journal.common.save")}
          </button>
        </div>
      </div>
    </form>
  );
}

const RESULT_STYLE = {
  win: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  loss: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  be: "bg-muted text-muted-foreground",
} as const;

export default function TradesPage({ onAddAccount }: { onAddAccount: () => void }) {
  const accounts = useJournal((s) => s.accounts);
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const zone = useZone();
  const [allTrades, setTrades] = useState<Trade[]>([]);
  const filtered = useFiltered(allTrades);
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState({ from: "", to: "" });
  const today = todayIn(zone);
  const trades = useMemo(() => inPeriod(filtered, periodRange(period, today, custom), zone), [filtered, period, today, custom, zone]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [detail, setDetail] = useState<Trade | null>(null);
  const byId = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const open = accounts.filter((a) => !a.archived);

  const load = useCallback(() => {
    journalApi.trades({ accountId }).then(setTrades, (e) => setError(friendlyError(e)));
    // version: reload after an MT5 sync
  }, [accountId, version]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  const counts = useMemo(() => ({ total: trades.length, won: trades.filter((x) => x.result === "win").length, lost: trades.filter((x) => x.result === "loss").length }), [trades]);

  // Profit of the trades shown, per currency.
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const tr of trades) {
      const cur = byId.get(tr.accountId)?.currency;
      if (cur) m.set(cur, (m.get(cur) ?? 0) + tr.netPnl);
    }
    return [...m.entries()];
  }, [trades, byId]);

  if (accounts.length === 0) {
    return (
      <Empty
        title={t("journal.trades.noAccountTitle")}
        body={t("journal.trades.noAccountBody")}
        action={
          <button type="button" className={btnPrimary} onClick={onAddAccount}>
            {t("journal.accounts.add")}
          </button>
        }
      />
    );
  }

  const newTrade = () => {
    const acc = byId.get(accountId ?? "") ?? open[0] ?? accounts[0];
    setDraft(draftFor(null, acc, zone));
  };

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.nav.trades")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("journal.trades.counts").replace("{total}", String(counts.total)).replace("{won}", String(counts.won)).replace("{lost}", String(counts.lost))}
            {totals.map(([cur, v]) => (
              <span key={cur} className={cn("ml-3 font-semibold tabular-nums", pnlClass(v))}>
                {formatMoney(v, cur, true)}
              </span>
            ))}
          </p>
        </div>
        <button type="button" className={btnPrimary} onClick={newTrade}>
          <Plus className="size-4" aria-hidden />
          {t("journal.trades.add")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("journal.trades.period")} className="flex flex-wrap rounded-md border border-border p-0.5">
          {PERIODS.map((p) => (
            <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)} className={cn("rounded px-3 py-1 text-sm", period === p ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {t(`journal.trades.periods.${p}`)}
            </button>
          ))}
        </div>
        {period === "custom" && (
          <div className="flex items-center gap-2 text-sm">
            <input type="date" aria-label={t("journal.trades.from")} className={cn(input, "w-auto")} value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
            <span className="text-muted-foreground">{t("journal.trades.to")}</span>
            <input type="date" aria-label={t("journal.trades.to")} className={cn(input, "w-auto")} value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
          </div>
        )}
      </div>
      <ErrorNote text={error} />
      {trades.length === 0 && filtered.length > 0 ? (
        <Empty
          title={t("journal.trades.periodEmptyTitle")}
          body={t("journal.trades.periodEmptyBody")}
          action={
            <button type="button" className={btn} onClick={() => setPeriod("all")}>
              {t("journal.trades.showAll")}
            </button>
          }
        />
      ) : trades.length === 0 ? (
        <Empty title={t("journal.trades.emptyTitle")} body={t("journal.trades.emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                {["opened", "symbol", "side", "volume", "entry", "exit", "duration", "net", "r", "result"].map((h) => (
                  <th key={h} scope="col" className={cn("px-3 py-2 font-medium", ["net", "r", "volume", "entry", "exit"].includes(h) && "text-right")}>
                    {t(`journal.trades.cols.${h}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trades.map((tr) => {
                const acc = byId.get(tr.accountId);
                return (
                  <tr
                    key={tr.id}
                    tabIndex={0}
                    onClick={() => setDetail(tr)}
                    onKeyDown={(e) => e.key === "Enter" && setDetail(tr)}
                    className="cursor-pointer border-t border-border hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  >
                    <td className="whitespace-nowrap px-3 py-2">{formatDateTime(tr.openTime, zone)}</td>
                    <td className="px-3 py-2 font-medium">
                      {tr.symbol}
                      {tr.source !== "manual" && <span className="ml-1.5 rounded bg-primary-tint px-1 py-px text-[10px] font-semibold uppercase text-primary">{tr.source}</span>}
                      {tr.setup && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{tr.setup}</span>}
                    </td>
                    <td className={cn("px-3 py-2", tr.side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")}>{t(`journal.trades.${tr.side}`)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tr.volume}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tr.entry}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tr.exit ?? "—"}</td>
                    <td className="whitespace-nowrap px-3 py-2">{tr.closeTime ? formatDuration(tr.openTime, tr.closeTime) : t("journal.trades.open")}</td>
                    <td className={cn("px-3 py-2 text-right font-medium tabular-nums", pnlClass(tr.netPnl))}>{acc ? formatMoney(tr.netPnl, acc.currency, true) : tr.netPnl}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{tr.rMultiple != null ? `${tr.rMultiple > 0 ? "+" : ""}${tr.rMultiple}R` : "—"}</td>
                    <td className="px-3 py-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", RESULT_STYLE[tr.result])}>{t(`journal.trades.results.${tr.result}`)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Dialog open={!!detail && !draft} wide title={t("journal.trades.details")} onClose={() => setDetail(null)}>
        {detail && byId.get(detail.accountId) && (
          <TradeDetail
            key={detail.id}
            trade={detail}
            account={byId.get(detail.accountId)!}
            onEditNumbers={() => setDraft(draftFor(detail, byId.get(detail.accountId)!, zone))}
            onSaved={(tr) => {
              setDetail(tr);
              setTrades((all) => all.map((x) => (x.id === tr.id ? tr : x)));
            }}
          />
        )}
      </Dialog>
      <Dialog open={!!draft} wide title={draft?.id ? t("journal.trades.edit") : t("journal.trades.add")} onClose={() => setDraft(null)}>
        {draft && (
          <TradeForm
            initial={draft}
            accounts={draft.id ? accounts : open.length ? open : accounts}
            onDone={(changed) => {
              setDraft(null);
              if (changed) {
                setDetail(null);
                load();
              }
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
