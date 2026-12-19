import { useEffect, useMemo, useState } from "react";
import { open as pick } from "@tauri-apps/plugin-dialog";
import { MoreApps } from "@/components/MoreApps";
import { JournalUpdates } from "./JournalUpdates";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { useSettings } from "@/store/settings";
import type { Theme } from "@/theme";
import { journalApi, type CloudProvider, type CloudStatus, type JournalSettings } from "./api";
import { allZones, formatDateTime, systemZone } from "./format";
import { useJournal } from "./store";
import { ErrorNote, Field, btn, btnPrimary, input } from "./ui";

const PC = "";

export default function JournalSettingsPage({ onOpenLicense }: { onOpenLicense: () => void }) {
  const saved = useJournal((s) => s.settings);
  // Keyed so the form starts again from the saved values when they load or change.
  return saved ? <SettingsForm key={JSON.stringify(saved)} saved={saved} onOpenLicense={onOpenLicense} /> : null;
}

function SettingsForm({ saved, onOpenLicense }: { saved: JournalSettings; onOpenLicense: () => void }) {
  const save = useJournal((s) => s.saveSettings);
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const [s, setS] = useState<JournalSettings>(saved);
  const [dir, setDir] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zones = useMemo(() => allZones(), []);

  useEffect(() => {
    journalApi.dir().then(setDir, () => {});
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      await save({ ...s, displayCurrency: s.displayCurrency.trim().toUpperCase(), breakeven: s.breakeven.trim() || "0" });
      setMsg(t("journal.settings.saved"));
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  return (
    <div className="flex max-w-2xl flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">{t("journal.nav.settings")}</h1>
      <form onSubmit={submit} className="flex flex-col gap-4 rounded-xl border border-border p-4">
        <h2 className="font-medium">{t("journal.settings.journal")}</h2>
        <Field label={t("journal.settings.timezone")} hint={t("journal.settings.timezoneHint")}>
          <select className={input} value={s.timezone ?? PC} onChange={(e) => setS({ ...s, timezone: e.target.value || null })}>
            <option value={PC}>{t("journal.settings.pcZone").replace("{zone}", systemZone())}</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("journal.settings.displayCurrency")} hint={t("journal.settings.displayCurrencyHint")}>
          <input className={input} value={s.displayCurrency} maxLength={3} onChange={(e) => setS({ ...s, displayCurrency: e.target.value.toUpperCase() })} />
        </Field>
        <Field label={t("journal.settings.breakeven")} hint={t("journal.settings.breakevenHint")}>
          <input className={input} inputMode="decimal" value={s.breakeven} onChange={(e) => setS({ ...s, breakeven: e.target.value })} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={s.autoOpenMt5 ?? true} onChange={(e) => setS({ ...s, autoOpenMt5: e.target.checked })} />
          <span>
            <span className="font-medium">{t("journal.settings.autoOpenMt5")}</span>
            <span className="block text-xs text-muted-foreground">{t("journal.settings.autoOpenMt5Hint")}</span>
          </span>
        </label>
        <ErrorNote text={error} />
        {msg && (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">
            {msg}
          </p>
        )}
        <button type="submit" className={`${btnPrimary} w-fit`}>
          {t("journal.common.save")}
        </button>
      </form>

      <section className="flex flex-col gap-4 rounded-xl border border-border p-4">
        <h2 className="font-medium">{t("journal.settings.app")}</h2>
        <Field label={t("journal.settings.theme")}>
          <select className={input} value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            {(["system", "light", "dark"] as Theme[]).map((th) => (
              <option key={th} value={th}>
                {t(`journal.settings.themes.${th}`)}
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("journal.settings.dataFolder")}</span>
          <code className="break-all rounded-md bg-muted px-2 py-1 text-xs">{dir}</code>
          <span className="text-xs text-muted-foreground">{t("journal.settings.dataFolderHint")}</span>
        </div>
        <button type="button" className={`${btn} w-fit`} onClick={onOpenLicense}>
          {t("journal.settings.license")}
        </button>
      </section>

      <BackupSection />
      <CloudSection />
      <JournalUpdates />
      <MoreApps />
    </div>
  );
}

function BackupSection() {
  const load = useJournal((s) => s.load);
  const bump = useJournal((s) => s.bump);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoreFrom, setRestoreFrom] = useState<string | null>(null);

  const run = async (job: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      setMsg(await job());
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const backupNow = async () => {
    const folder = await pick({ directory: true, multiple: false, title: t("journal.backup.pickFolder") });
    if (typeof folder !== "string") return;
    await run(async () => t("journal.backup.done").replace("{file}", await journalApi.backup(folder)));
    void journalApi.setValue("ui.backup_done", "true").catch(() => {});
  };

  const chooseRestore = async () => {
    const defaultPath = await journalApi.backupsDir().catch(() => undefined);
    const file = await pick({ multiple: false, directory: false, defaultPath, filters: [{ name: t("journal.backup.filter"), extensions: ["zip"] }] });
    if (typeof file === "string") setRestoreFrom(file);
  };

  const restore = async (path: string) => {
    setRestoreFrom(null);
    await run(async () => {
      await journalApi.restore(path);
      await load();
      bump();
      return t("journal.backup.restored");
    });
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <h2 className="font-medium">{t("journal.backup.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("journal.backup.intro")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={busy} onClick={backupNow}>
          {t("journal.backup.now")}
        </button>
        <button type="button" className={btn} disabled={busy} onClick={chooseRestore}>
          {t("journal.backup.restore")}
        </button>
      </div>
      {restoreFrom && (
        <div role="alertdialog" className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950">
          <p>{t("journal.backup.confirm")}</p>
          <code className="break-all text-xs">{restoreFrom}</code>
          <div className="flex gap-2">
            <button type="button" className={btnPrimary} onClick={() => restore(restoreFrom)}>
              {t("journal.backup.confirmYes")}
            </button>
            <button type="button" className={btn} onClick={() => setRestoreFrom(null)}>
              {t("journal.common.cancel")}
            </button>
          </div>
        </div>
      )}
      {busy && <p className="text-sm text-muted-foreground">{t("journal.backup.working")}</p>}
      <ErrorNote text={error} />
      {msg && (
        <p role="status" className="break-all text-sm text-emerald-700 dark:text-emerald-400">
          {msg}
        </p>
      )}
    </section>
  );
}

function CloudSection() {
  const zone = useJournal((s) => s.settings?.timezone ?? undefined);
  const [list, setList] = useState<CloudStatus[]>([]);
  const [busy, setBusy] = useState<CloudProvider | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => journalApi.cloudStatus().then(setList, (e) => setError(friendlyError(e)));
  useEffect(() => {
    reload();
  }, []);
  const run = async (p: CloudProvider, job: () => Promise<string | void>) => {
    setBusy(p);
    setError(null);
    setMsg(null);
    try {
      const out = await job();
      if (out) setMsg(out);
      await reload();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <h2 className="font-medium">{t("journal.cloud.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("journal.cloud.intro")}</p>
      <ul className="flex flex-col gap-2">
        {list.map((c) => (
          <li key={c.provider} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
            <span className="mr-auto font-semibold">{t(`journal.cloud.names.${c.provider}`)}</span>
            {!c.available ? (
              <span className="text-xs text-muted-foreground">{t("journal.cloud.notSetUp")}</span>
            ) : c.connected ? (
              <>
                <span className="text-xs text-muted-foreground">{c.lastBackup ? t("journal.cloud.last").replace("{time}", formatDateTime(c.lastBackup, zone)) : t("journal.cloud.never")}</span>
                <button type="button" className={btnPrimary} disabled={!!busy} onClick={() => run(c.provider, async () => t("journal.cloud.done").replace("{file}", await journalApi.cloudBackup(c.provider)))}>
                  {busy === c.provider ? t("journal.backup.working") : t("journal.cloud.backupNow")}
                </button>
                <button type="button" className={btn} disabled={!!busy} onClick={() => run(c.provider, () => journalApi.cloudDisconnect(c.provider))}>
                  {t("journal.cloud.disconnect")}
                </button>
              </>
            ) : (
              <button type="button" className={btn} disabled={!!busy} onClick={() => run(c.provider, async () => (await journalApi.cloudConnect(c.provider), t("journal.cloud.connected")))}>
                {busy === c.provider ? t("journal.cloud.waiting") : t("journal.cloud.connect")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <ErrorNote text={error} />
      {msg && (
        <p role="status" className="break-all text-sm text-emerald-700 dark:text-emerald-400">
          {msg}
        </p>
      )}
    </section>
  );
}
