import { useEffect, useMemo, useState } from "react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { useSettings } from "@/store/settings";
import type { Theme } from "@/theme";
import { journalApi, type JournalSettings } from "./api";
import { allZones, systemZone } from "./format";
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
    </div>
  );
}
