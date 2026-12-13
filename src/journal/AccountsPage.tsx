import { useState } from "react";
import { Archive, ArchiveRestore, Pencil, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type AccountInput, type AccountKind, type Platform } from "./api";
import { formatMoney, minorToInput } from "./format";
import { useJournal } from "./store";
import { Dialog, Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, input } from "./ui";

const KINDS: AccountKind[] = ["live", "demo", "prop", "backtest"];
const PLATFORMS: Platform[] = ["mt5", "mt4", "csv", "manual"];
const COMMON_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD", "ZAR", "AED", "INR", "ETB"];

const blank = (): AccountInput => ({ name: "", kind: "live", broker: "", platform: "manual", login: "", currency: "USD", startingBalance: "" });

export function AccountForm({ initial, onDone }: { initial: AccountInput; onDone: () => void }) {
  const reload = useJournal((s) => s.reloadAccounts);
  const [a, setA] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = <K extends keyof AccountInput>(k: K, v: AccountInput[K]) => setA((x) => ({ ...x, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await journalApi.saveAccount({ ...a, currency: a.currency.trim().toUpperCase() });
      await reload();
      onDone();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4">
      <Field label={t("journal.accounts.name")} className="col-span-2">
        <input className={input} value={a.name} onChange={(e) => up("name", e.target.value)} placeholder={t("journal.accounts.namePlaceholder")} required maxLength={60} autoFocus />
      </Field>
      <Field label={t("journal.accounts.kind")}>
        <select className={input} value={a.kind} onChange={(e) => up("kind", e.target.value as AccountKind)}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`journal.accounts.kinds.${k}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("journal.accounts.platform")}>
        <select className={input} value={a.platform} onChange={(e) => up("platform", e.target.value as Platform)}>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {t(`journal.accounts.platforms.${p}`)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("journal.accounts.broker")}>
        <input className={input} value={a.broker} onChange={(e) => up("broker", e.target.value)} maxLength={60} />
      </Field>
      <Field label={t("journal.accounts.login")} hint={t("journal.accounts.loginHint")}>
        <input className={input} value={a.login} onChange={(e) => up("login", e.target.value)} maxLength={40} />
      </Field>
      <Field label={t("journal.accounts.currency")}>
        <input className={input} list="journal-currencies" value={a.currency} onChange={(e) => up("currency", e.target.value.toUpperCase())} maxLength={3} required />
        <datalist id="journal-currencies">
          {COMMON_CURRENCIES.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      <Field label={t("journal.accounts.startingBalance")}>
        <input className={input} inputMode="decimal" value={a.startingBalance} onChange={(e) => up("startingBalance", e.target.value)} placeholder="10000" />
      </Field>
      <div className="col-span-2">
        <ErrorNote text={error} />
      </div>
      <div className="col-span-2 flex justify-end gap-2">
        <button type="button" className={btn} onClick={onDone}>
          {t("journal.common.cancel")}
        </button>
        <button type="submit" className={btnPrimary} disabled={busy}>
          {t("journal.common.save")}
        </button>
      </div>
    </form>
  );
}

function AccountCard({ a, onEdit }: { a: Account; onEdit: () => void }) {
  const reload = useJournal((s) => s.reloadAccounts);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => {
    try {
      await f();
      await reload();
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const remove = () => {
    if (window.confirm(t("journal.accounts.confirmDelete").replace("{name}", a.name))) run(() => journalApi.deleteAccount(a.id));
  };
  return (
    <li className={cn("flex flex-col gap-3 rounded-xl border border-border p-4", a.archived && "opacity-60")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{a.name}</h3>
          <p className="text-xs text-muted-foreground">
            {[t(`journal.accounts.kinds.${a.kind}`), t(`journal.accounts.platforms.${a.platform}`), a.broker, a.login].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{a.currency}</span>
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">{t("journal.accounts.startingBalance")}: </span>
        <span className="font-medium tabular-nums">{formatMoney(a.startingBalance, a.currency)}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={onEdit}>
          <Pencil className="size-3.5" aria-hidden />
          {t("journal.common.edit")}
        </button>
        <button type="button" className={btn} onClick={() => run(() => journalApi.archiveAccount(a.id, !a.archived))}>
          {a.archived ? <ArchiveRestore className="size-3.5" aria-hidden /> : <Archive className="size-3.5" aria-hidden />}
          {a.archived ? t("journal.accounts.unarchive") : t("journal.accounts.archive")}
        </button>
        <button type="button" className={btnDanger} onClick={remove}>
          <Trash2 className="size-3.5" aria-hidden />
          {t("journal.common.delete")}
        </button>
      </div>
      <ErrorNote text={error} />
    </li>
  );
}

export default function AccountsPage() {
  const accounts = useJournal((s) => s.accounts);
  const [editing, setEditing] = useState<AccountInput | null>(null);
  const toInput = (a: Account): AccountInput => ({ ...a, startingBalance: minorToInput(a.startingBalance, a.currency) });

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t("journal.nav.accounts")}</h1>
        <button type="button" className={btnPrimary} onClick={() => setEditing(blank())}>
          <Plus className="size-4" aria-hidden />
          {t("journal.accounts.add")}
        </button>
      </div>
      {accounts.length === 0 ? (
        <Empty
          title={t("journal.accounts.emptyTitle")}
          body={t("journal.accounts.emptyBody")}
          action={
            <button type="button" className={btnPrimary} onClick={() => setEditing(blank())}>
              {t("journal.accounts.add")}
            </button>
          }
        />
      ) : (
        <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(18rem,1fr))]">
          {accounts.map((a) => (
            <AccountCard key={a.id} a={a} onEdit={() => setEditing(toInput(a))} />
          ))}
        </ul>
      )}
      <Dialog open={!!editing} title={editing?.id ? t("journal.accounts.edit") : t("journal.accounts.add")} onClose={() => setEditing(null)}>
        {editing && <AccountForm initial={editing} onDone={() => setEditing(null)} />}
      </Dialog>
    </div>
  );
}
