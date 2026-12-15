// Deposits and withdrawals for one account: list, add, edit, delete. MT5 ones arrive on sync.
import { useEffect, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type CashFlow } from "./api";
import { formatDateTime, formatMoney, inputToUtc, minorToInput, utcToInput } from "./format";
import { useJournal, useZone } from "./store";
import { ErrorNote, Field, btn, btnPrimary, focus, input, pnlClass } from "./ui";

interface Draft {
  id?: string;
  time: string;
  amount: string;
  note: string;
}

export function CashPanel({ account }: { account: Account }) {
  const zone = useZone();
  const bump = useJournal((s) => s.bump);
  const version = useJournal((s) => s.version);
  const [list, setList] = useState<CashFlow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(() => ({ time: utcToInput(new Date().toISOString(), zone), amount: "", note: "" }));

  useEffect(() => {
    let alive = true;
    journalApi.cash(account.id).then(
      (l) => alive && setList(l),
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [account.id, version]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await journalApi.saveCash({ id: draft.id, accountId: account.id, time: inputToUtc(draft.time, zone), amount: draft.amount, note: draft.note });
      setDraft({ time: utcToInput(new Date().toISOString(), zone), amount: "", note: "" });
      bump();
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  const remove = async (c: CashFlow) => {
    try {
      await journalApi.deleteCash(c.id);
      bump();
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  const total = list.reduce((s, c) => s + c.amount, 0);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">{t("journal.cash.intro")}</p>
      <form onSubmit={save} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label={t("journal.cash.date")}>
          <input type="datetime-local" className={input} value={draft.time} onChange={(e) => setDraft({ ...draft, time: e.target.value })} />
        </Field>
        <Field label={t("journal.cash.amount").replace("{currency}", account.currency)} hint={t("journal.cash.amountHint")}>
          <input className={input} inputMode="decimal" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
        </Field>
        <Field label={t("journal.cash.note")}>
          <input className={input} value={draft.note} maxLength={200} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
        </Field>
        <div className="flex gap-2 sm:col-span-3">
          <button type="submit" className={btnPrimary}>
            {draft.id ? t("journal.common.save") : t("journal.cash.add")}
          </button>
          {draft.id && (
            <button type="button" className={btn} onClick={() => setDraft({ time: utcToInput(new Date().toISOString(), zone), amount: "", note: "" })}>
              {t("journal.common.cancel")}
            </button>
          )}
        </div>
      </form>
      <ErrorNote text={error} />
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("journal.cash.none")}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">{t("journal.cash.date")}</th>
              <th className="py-1 text-right font-medium">{t("journal.cash.amountShort")}</th>
              <th className="py-1 font-medium">{t("journal.cash.note")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id} className="border-t border-border">
                <td className="py-1.5 tabular-nums">{formatDateTime(c.time, zone)}</td>
                <td className={cn("py-1.5 text-right font-medium tabular-nums", pnlClass(c.amount))}>{formatMoney(c.amount, account.currency, true)}</td>
                <td className="py-1.5">
                  {c.note}
                  {c.fromMt5 && <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">MT5</span>}
                </td>
                <td className="py-1.5 text-right">
                  <button
                    type="button"
                    aria-label={t("journal.common.edit")}
                    className={cn("rounded p-1 hover:bg-muted", focus)}
                    onClick={() => setDraft({ id: c.id, time: utcToInput(c.time, zone), amount: minorToInput(c.amount, account.currency), note: c.note })}
                  >
                    <Pencil className="size-3.5" />
                  </button>
                  <button type="button" aria-label={t("journal.common.delete")} className={cn("rounded p-1 hover:bg-muted", focus)} onClick={() => remove(c)}>
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <td className="py-1.5">{t("journal.cash.total")}</td>
              <td className={cn("py-1.5 text-right tabular-nums", pnlClass(total))}>{formatMoney(total, account.currency, true)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      )}
    </div>
  );
}
