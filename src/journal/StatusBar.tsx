// Top bar status: the account balance and whether the PC is online.
// Balance: a picked account linked to MT5 shows MT5's live balance and equity (when the logged-in
// MT5 account is that account); otherwise starting balance + deposits/withdrawals + net P&L of its trades. "All accounts"
// adds up trading accounts (not backtest), one total per currency.
import { useEffect, useState } from "react";
import { Wifi, WifiOff } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type CashFlow, type Mt5Account, type Trade } from "./api";
import { currencyDecimals, formatMoney } from "./format";
import { useJournal } from "./store";

export function OnlineBadge() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  const Icon = online ? Wifi : WifiOff;
  return (
    <span
      role="status"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium",
        online ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-300",
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {online ? t("journal.status.online") : t("journal.status.offline")}
    </span>
  );
}

/** Journal balance per currency, in minor units: start + deposits/withdrawals + net P&L. */
export function journalBalances(accounts: Account[], trades: Trade[], cash: CashFlow[] = []): Map<string, number> {
  const out = new Map<string, number>();
  const byId = new Map(accounts.map((a) => [a.id, a]));
  // An account whose deposits came from MT5 already has its first deposit there.
  const fromMt5 = new Set(cash.filter((c) => c.fromMt5).map((c) => c.accountId));
  for (const a of accounts) out.set(a.currency, (out.get(a.currency) ?? 0) + (fromMt5.has(a.id) ? 0 : a.startingBalance));
  for (const tr of trades) {
    const a = byId.get(tr.accountId);
    if (a) out.set(a.currency, (out.get(a.currency) ?? 0) + tr.netPnl);
  }
  for (const c of cash) {
    const a = byId.get(c.accountId);
    if (a) out.set(a.currency, (out.get(a.currency) ?? 0) + c.amount);
  }
  return out;
}

export function BalanceBadge() {
  const all = useJournal((s) => s.accounts);
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const picked = all.find((a) => a.id === accountId) ?? null;
  const accounts = picked ? [picked] : all.filter((a) => a.kind !== "backtest" && !a.archived);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [cash, setCash] = useState<CashFlow[]>([]);
  const [live, setLive] = useState<Mt5Account | null>(null);

  useEffect(() => {
    let alive = true;
    journalApi.trades({ accountId }).then((list) => alive && setTrades(list), () => {});
    journalApi.cash(accountId).then((list) => alive && setCash(list), () => {});
    return () => {
      alive = false;
    };
  }, [accountId, version]);

  // Live MT5 numbers for a linked account, refreshed every 15 s.
  const path = picked?.terminalPath ?? "";
  const login = picked?.login ?? "";
  useEffect(() => {
    if (!path) return;
    let alive = true;
    const read = () =>
      journalApi.mt5Account(path).then(
        (a) => alive && setLive(a.login === login ? a : null),
        () => alive && setLive(null),
      );
    read();
    const id = window.setInterval(read, 15_000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [path, login]);

  const shownLive = path && live ? live : null;
  if (shownLive) {
    const m = (v: number) => formatMoney(Math.round(v * 10 ** currencyDecimals(shownLive.currency)), shownLive.currency);
    return (
      <span className="flex items-center gap-3 text-sm tabular-nums" title={t("journal.status.fromMt5")}>
        <span>
          <span className="text-muted-foreground">{t("journal.status.balance")} </span>
          <span className="font-semibold">{m(shownLive.balance)}</span>
        </span>
        {shownLive.equity != null && (
          <span>
            <span className="text-muted-foreground">{t("journal.status.equity")} </span>
            <span className="font-semibold">{m(shownLive.equity)}</span>
          </span>
        )}
      </span>
    );
  }

  const ids = new Set(accounts.map((a) => a.id));
  const totals = [...journalBalances(accounts, trades.filter((x) => ids.has(x.accountId)), cash.filter((x) => ids.has(x.accountId))).entries()];
  if (!totals.length) return null;
  return (
    <span className="text-sm tabular-nums" title={t("journal.status.fromJournal")}>
      <span className="text-muted-foreground">{t("journal.status.balance")} </span>
      <span className="font-semibold">{totals.map(([cur, v]) => formatMoney(v, cur)).join(" · ")}</span>
    </span>
  );
}
