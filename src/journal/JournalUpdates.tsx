// Settings → "About and updates" for the journal: its version and a Check for updates button
// (the same updater as the other apps; it also checks by itself once a day at start).
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { t } from "@/i18n";
import { useUpdates } from "@/settings/updates";
import { JOURNAL_NAME } from "@/config/flavor";
import { btn, btnPrimary } from "./ui";

export function JournalUpdates() {
  const updates = useUpdates();
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion).catch(() => {});
  }, []);
  const busy = updates.state.at === "checking" || updates.state.at === "downloading";
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
      <h2 className="font-medium">{t("journal.settings.about")}</h2>
      <p className="text-sm">
        {JOURNAL_NAME} {version && <span className="text-muted-foreground">{t("settings.version").replace("{v}", version)}</span>}
      </p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={btn} disabled={busy} onClick={() => updates.checkNow(true)}>
          {updates.state.at === "checking" ? t("updates.checking") : t("updates.check")}
        </button>
        {updates.state.at === "none" && <span className="text-muted-foreground">{t("updates.none")}</span>}
        {updates.state.at === "available" && (
          <button type="button" className={btnPrimary} onClick={updates.install}>
            {t("updates.available").replace("{v}", updates.state.version)} {t("updates.install")}
          </button>
        )}
        {updates.state.at === "downloading" && <span className="text-muted-foreground">{t("updates.downloading").replace("{p}", updates.state.progress == null ? "" : `${Math.round(updates.state.progress * 100)}%`)}</span>}
        {updates.state.at === "error" && <span className="text-red-600">{t("updates.failed").replace("{e}", updates.state.message)}</span>}
      </div>
    </section>
  );
}
