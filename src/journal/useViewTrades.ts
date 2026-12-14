import { useEffect, useMemo, useState } from "react";
import { friendlyError } from "@/lib/errors";
import { journalApi, type Trade } from "./api";
import { useFiltered, useJournal } from "./store";
import { currenciesOf } from "./stats";

/** All trades for the account picked in the top bar, reloaded after an MT5 sync, plus the
 *  currency to show (one at a time until conversion exists) and the matching start balance. */
export function useViewTrades() {
  const accounts = useJournal((s) => s.accounts);
  const accountId = useJournal((s) => s.accountId);
  const version = useJournal((s) => s.version);
  const [all, setAll] = useState<Trade[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    journalApi.trades({ accountId }).then(
      (list) => {
        if (!alive) return;
        setAll(list);
        setError(null);
      },
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [accountId, version]);

  const currencies = useMemo(() => currenciesOf(all, accounts), [all, accounts]);
  const currency = picked && currencies.includes(picked) ? picked : (currencies[0] ?? accounts[0]?.currency ?? "USD");
  const view = useMemo(() => {
    // A picked account shows on its own; "All accounts" leaves backtest accounts out.
    const ids = new Set(accountId ? [accountId] : accounts.filter((a) => a.currency === currency && a.kind !== "backtest").map((a) => a.id));
    const start = accounts.filter((a) => ids.has(a.id)).reduce((s, a) => s + a.startingBalance, 0);
    return { trades: all.filter((x) => ids.has(x.accountId)), start };
  }, [all, accounts, accountId, currency]);

  const trades = useFiltered(view.trades);
  return { trades, start: view.start, currency, currencies, setCurrency: setPicked, error };
}
