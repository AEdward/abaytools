import { useState } from "react";
import { Archive, ArchiveRestore, Banknote, FileUp, Pencil, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type AccountInput, type AccountKind, type Mt5Terminal, type Platform } from "./api";
import { OFFSETS, formatDateTime, formatMoney, minorToInput, offsetLabel } from "./format";
import { ImportPanel } from "./ImportDialog";
import { CashPanel } from "./CashPanel";
import { useFreeAccount } from "./FreeBanner";
import { useJournal, useZone } from "./store";
import { Dialog, Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, input } from "./ui";
import { askConfirm } from "./confirm";

const KINDS: AccountKind[] = ["live", "demo", "prop", "backtest"];
const PLATFORMS: Platform[] = ["mt5", "mt4", "csv", "manual"];
const COMMON_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "AUD", "CAD", "CHF", "NZD", "ZAR", "AED", "INR", "ETB"];

const blank = (): AccountInput => ({ name: "", kind: "live", broker: "", platform: "mt5", login: "", currency: "USD", startingBalance: "", terminalPath: "", serverOffsetMin: null });

/** MT5 part of the account form: pick the terminal, read the logged-in account, server time. */
function Mt5Link({ a, set }: { a: AccountInput; set: (patch: Partial<AccountInput>) => void }) {
  const [terminals, setTerminals] = useState<Mt5Terminal[] | null>(null);
  const [busy, setBusy] = useState<"find" | "read" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [read, setRead] = useState<string | null>(null);

  const find = async () => {
    setBusy("find");
    setError(null);
    try {
      const list = await journalApi.mt5Terminals();
      setTerminals(list);
      if (list.length && !a.terminalPath) set({ terminalPath: list[0].path });
      if (!list.length) setError(t("journal.mt5.noneFound"));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  };

  const readAccount = async () => {
    if (!a.terminalPath) return;
    setBusy("read");
    setError(null);
    try {
      const m = await journalApi.mt5Account(a.terminalPath);
      set({
        login: m.login,
        currency: m.currency,
        broker: a.broker || m.company,
        name: a.name || `${m.company} ${m.login}`,
        kind: a.id ? a.kind : m.tradeMode === "live" ? "live" : "demo",
        startingBalance: a.id || a.startingBalance ? a.startingBalance : String(m.balance),
        serverOffsetMin: a.serverOffsetMin ?? m.serverOffsetMin,
      });
      setRead(t("journal.mt5.readOk").replace("{login}", m.login).replace("{server}", m.server));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  };

  const options = terminals ?? (a.terminalPath ? [{ path: a.terminalPath, name: a.terminalPath }] : []);

  return (
    <div className="col-span-2 flex flex-col gap-3 rounded-lg border border-border bg-muted/50 p-3">
      <p className="text-sm text-muted-foreground">{t("journal.mt5.intro")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t("journal.mt5.terminal")} className="min-w-64 flex-1">
          <select className={input} value={a.terminalPath} onChange={(e) => set({ terminalPath: e.target.value })}>
            {!options.length && <option value="">{t("journal.mt5.clickFind")}</option>}
            {options.map((o) => (
              <option key={o.path} value={o.path}>
                {o.path}
              </option>
            ))}
          </select>
        </Field>
        <button type="button" className={btn} onClick={find} disabled={!!busy}>
          <Search className="size-3.5" aria-hidden />
          {busy === "find" ? t("journal.mt5.finding") : t("journal.mt5.find")}
        </button>
        <button type="button" className={btn} onClick={readAccount} disabled={!!busy || !a.terminalPath}>
          <RefreshCw className={cn("size-3.5", busy === "read" && "animate-spin")} aria-hidden />
          {t("journal.mt5.read")}
        </button>
      </div>
      {read && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {read}
        </p>
      )}
      <ErrorNote text={error} />
      <Field label={t("journal.mt5.offset")} hint={t("journal.mt5.offsetHint")}>
        <select className={input} value={a.serverOffsetMin ?? ""} onChange={(e) => set({ serverOffsetMin: e.target.value === "" ? null : Number(e.target.value) })}>
          <option value="">{t("journal.mt5.offsetAuto")}</option>
          {OFFSETS.map((m) => (
            <option key={m} value={m}>
              {offsetLabel(m)}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

export function AccountForm({ initial, onDone }: { initial: AccountInput; onDone: () => void }) {
  const reload = useJournal((s) => s.reloadAccounts);
  const [a, setA] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = <K extends keyof AccountInput>(k: K, v: AccountInput[K]) => setA((x) => ({ ...x, [k]: v }));
  const patch = (p: Partial<AccountInput>) => setA((x) => ({ ...x, ...p }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await journalApi.saveAccount({ ...a, currency: a.currency.trim().toUpperCase(), terminalPath: a.platform === "mt5" ? a.terminalPath : "" });
      await reload();
      onDone();
      // First sync straight away for a newly linked MT5 account.
      if (!a.id && saved.terminalPath) journalApi.mt5Sync(saved.id).then(() => useJournal.getState().bump(), () => {});
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-4">
      <Field label={t("journal.accounts.platform")} className="col-span-2">
        <select className={input} value={a.platform} onChange={(e) => up("platform", e.target.value as Platform)}>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {t(`journal.accounts.platforms.${p}`)}
            </option>
          ))}
        </select>
      </Field>
      {a.platform === "mt5" && <Mt5Link a={a} set={patch} />}
      <Field label={t("journal.accounts.name")} className="col-span-2">
        <input className={input} value={a.name} onChange={(e) => up("name", e.target.value)} placeholder={t("journal.accounts.namePlaceholder")} required maxLength={60} />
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
      <Field label={t("journal.accounts.startingBalance")} className="col-span-2">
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

function AccountCard({ a, onEdit, onImport, onCash, locked, onActivate }: { a: Account; onEdit: () => void; onImport: () => void; onCash: () => void; locked: boolean; onActivate?: () => void }) {
  const reload = useJournal((s) => s.reloadAccounts);
  const bump = useJournal((s) => s.bump);
  const zone = useZone();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const run = async (f: () => Promise<void>) => {
    try {
      await f();
      await reload();
    } catch (e) {
      setError(friendlyError(e));
    }
  };
  const remove = () => {
    void askConfirm({ message: t("journal.accounts.confirmDelete").replace("{name}", a.name) }).then((ok) => {
      if (ok) void run(() => journalApi.deleteAccount(a.id));
    });
  };
  const sync = async () => {
    setSyncing(true);
    setError(null);
    setNote(null);
    try {
      const r = await journalApi.mt5Sync(a.id);
      setNote(r.newDeals ? t("journal.mt5.synced").replace("{n}", String(r.tradesUpdated)) : t("journal.mt5.upToDate"));
      await reload();
      bump();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setSyncing(false);
    }
  };
  const linked = a.platform === "mt5" && !!a.terminalPath;
  return (
    <li className={cn("flex flex-col gap-3 rounded-xl border border-border p-4", a.archived && "opacity-60")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{a.name}</h3>
          <p className="text-xs text-muted-foreground">
            {[t(`journal.accounts.kinds.${a.kind}`), t(`journal.accounts.platforms.${a.platform}`), a.broker, a.login].filter(Boolean).join(" · ")}
          </p>
        </div>
        <span className="flex gap-1">
          {locked && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">{t("journal.free.readOnly")}</span>}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{a.currency}</span>
        </span>
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">{t("journal.accounts.startingBalance")}: </span>
        <span className="font-medium tabular-nums">{formatMoney(a.startingBalance, a.currency)}</span>
      </p>
      {linked && (
        <p className="text-xs text-muted-foreground">
          {a.lastSyncAt ? t("journal.mt5.lastSync").replace("{time}", formatDateTime(a.lastSyncAt, zone)) : t("journal.mt5.neverSynced")}
          {" · "}
          {a.serverOffsetMin == null ? t("journal.mt5.offsetUnknown") : t("journal.mt5.serverTime").replace("{offset}", offsetLabel(a.serverOffsetMin))}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {locked && onActivate && (
          <button type="button" className={btnPrimary} onClick={onActivate}>
            {t("journal.free.activate")}
          </button>
        )}
        {linked && !a.archived && !locked && (
          <button type="button" className={btnPrimary} onClick={sync} disabled={syncing}>
            <RefreshCw className={cn("size-3.5", syncing && "animate-spin")} aria-hidden />
            {syncing ? t("journal.mt5.syncing") : t("journal.mt5.sync")}
          </button>
        )}
        {!a.archived && !locked && (
          <button type="button" className={btn} onClick={onImport}>
            <FileUp className="size-3.5" aria-hidden />
            {t("journal.import.button")}
          </button>
        )}
        <button type="button" className={btn} onClick={onCash}>
          <Banknote className="size-3.5" aria-hidden />
          {t("journal.cash.button")}
        </button>
        {!locked && (
          <button type="button" className={btn} onClick={onEdit}>
            <Pencil className="size-3.5" aria-hidden />
            {t("journal.common.edit")}
          </button>
        )}
        <button type="button" className={btn} onClick={() => run(() => journalApi.archiveAccount(a.id, !a.archived))}>
          {a.archived ? <ArchiveRestore className="size-3.5" aria-hidden /> : <Archive className="size-3.5" aria-hidden />}
          {a.archived ? t("journal.accounts.unarchive") : t("journal.accounts.archive")}
        </button>
        <button type="button" className={btnDanger} onClick={remove}>
          <Trash2 className="size-3.5" aria-hidden />
          {t("journal.common.delete")}
        </button>
      </div>
      {note && (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
          {note}
        </p>
      )}
      <ErrorNote text={error} />
    </li>
  );
}

export default function AccountsPage() {
  const accounts = useJournal((s) => s.accounts);
  const [editing, setEditing] = useState<AccountInput | null>(null);
  const [importing, setImporting] = useState<Account | null>(null);
  const [cashFor, setCashFor] = useState<Account | null>(null);
  const [free, refreshFree] = useFreeAccount();
  const [freeError, setFreeError] = useState<string | null>(null);
  const activate = async (a: Account) => {
    if (!(await askConfirm({ title: t("journal.free.activate"), message: t("journal.free.confirm").replace("{name}", a.name), confirmLabel: t("journal.free.activate"), danger: false }))) return;
    try {
      await journalApi.chooseFreeAccount(a.id);
      refreshFree();
    } catch (e) {
      setFreeError(friendlyError(e));
    }
  };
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
      <ErrorNote text={freeError} />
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
            <AccountCard key={a.id} a={a} onEdit={() => setEditing(toInput(a))} onImport={() => setImporting(a)} onCash={() => setCashFor(a)} locked={!!free?.locked.includes(a.id)} onActivate={free && !free.changeAfter ? () => void activate(a) : undefined} />
          ))}
        </ul>
      )}
      <Dialog open={!!editing} wide title={editing?.id ? t("journal.accounts.edit") : t("journal.accounts.add")} onClose={() => setEditing(null)}>
        {editing && <AccountForm initial={editing} onDone={() => setEditing(null)} />}
      </Dialog>
      <Dialog open={!!importing} wide title={t("journal.import.title").replace("{name}", importing?.name ?? "")} onClose={() => setImporting(null)}>
        {importing && <ImportPanel account={importing} onDone={() => setImporting(null)} />}
      </Dialog>
      <Dialog open={!!cashFor} wide title={t("journal.cash.title").replace("{name}", cashFor?.name ?? "")} onClose={() => setCashFor(null)}>
        {cashFor && <CashPanel account={cashFor} />}
      </Dialog>
    </div>
  );
}
