import { useEffect, useState, type ReactNode } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Lock } from "lucide-react";
import { api, inTauri, type AppPrefs } from "@/lib/tauri";
import { OutputFolderPicker } from "@/components/OutputFolderPicker";
import { CaptureSettingsPanel } from "@/capture/CaptureSettingsPanel";
import { LibreofficeStatus, useLibreoffice } from "@/tools/docs/Libreoffice";
import { useLicense } from "@/license/store";
import { ENABLED_TOOLS, FLAVOR, appNameForFlavor } from "@/config/flavor";
import { useSettings } from "@/store/settings";
import { brand } from "@/config/brand";
import type { Theme } from "@/theme";
import { useUpdates } from "./updates";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { MoreApps } from "@/components/MoreApps";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const button = "w-fit rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 rounded-xl border border-border p-4 text-sm">
      <h2 className="font-medium">{title}</h2>
      {children}
    </section>
  );
}

/** Highest parallel-jobs value the license allows (any tool). */
const licenseMaxParallel = (limits: Record<string, { maxParallel: number }> | undefined) => Math.max(1, ...Object.values(limits ?? {}).map((l) => l.maxParallel));

/** Every app-wide setting in one place. Tool-specific options stay on each tool's page. */
export default function SettingsPage({ onOpenLicense }: { onOpenLicense: () => void }) {
  const theme = useSettings((s) => s.theme);
  const setTheme = useSettings((s) => s.setTheme);
  const loPath = useSettings((s) => s.libreofficePath);
  const crash = useSettings((s) => s.crashReports);
  const setCrash = useSettings((s) => s.setCrashReports);
  const [lo, recheckLo] = useLibreoffice(loPath);
  const info = useLicense((s) => s.info);
  const [prefs, setPrefs] = useState<AppPrefs | null>(null);
  const [version, setVersion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const updates = useUpdates();
  const hasDocs = ENABLED_TOOLS.some((x) => x.id === "docs");
  const hasCapture = ENABLED_TOOLS.some((x) => x.id === "screenshot");

  useEffect(() => {
    if (!inTauri()) return;
    api.appPrefs().then(setPrefs).catch((e) => setError(friendlyError(e)));
    getVersion().then(setVersion).catch(() => {});
  }, []);

  const save = (p: AppPrefs) =>
    api
      .setAppPrefs(p)
      .then((saved) => {
        setPrefs(saved);
        setError(null);
      })
      .catch((e) => setError(friendlyError(e)));

  const maxParallel = licenseMaxParallel(info?.limits);
  const hwAllowed = Object.values(info?.limits ?? {}).some((l) => l.hardwareEncoding);

  return (
    <div className="flex max-w-3xl flex-col gap-5 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("settings.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("settings.intro")}</p>
      </header>

      <Section title={t("settings.general")}>
        <OutputFolderPicker />
        <fieldset className="flex flex-wrap items-center gap-4">
          <legend className="sr-only">{t("settings.theme")}</legend>
          <span className="text-muted-foreground">{t("settings.theme")}</span>
          {(["system", "light", "dark"] as Theme[]).map((v) => (
            <label key={v} className="flex items-center gap-2">
              <input type="radio" name="theme" checked={theme === v} onChange={() => setTheme(v)} className="accent-primary" />
              {t(`settings.themes.${v}`)}
            </label>
          ))}
        </fieldset>
      </Section>

      {prefs && (
        <Section title={t("settings.performance")}>
          <label className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{t("settings.parallel")}</span>
            <select
              value={prefs.parallelJobs ?? 0}
              disabled={maxParallel <= 1}
              onChange={(e) => save({ ...prefs, parallelJobs: Number(e.target.value) || null })}
              className={field}
            >
              <option value={0}>{t("settings.parallelAuto").replace("{n}", String(maxParallel))}</option>
              {Array.from({ length: maxParallel }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            {maxParallel <= 1 && <span className="text-xs text-muted-foreground">{t("settings.parallelFree")}</span>}
          </label>
          <label className={cn("flex items-center gap-2", !hwAllowed && "opacity-70")}>
            <input type="checkbox" checked={hwAllowed && prefs.hardwareEncoding} disabled={!hwAllowed} onChange={(e) => save({ ...prefs, hardwareEncoding: e.target.checked })} className="accent-primary" />
            {t("settings.hardware")}
            {!hwAllowed && <Lock className="size-3.5" aria-label={t("license.locked")} />}
          </label>
          <p className="text-xs text-muted-foreground">{t("settings.hardwareHelp")}</p>
        </Section>
      )}

      {hasCapture && (
        <div className="flex flex-col gap-3">
          <CaptureSettingsPanel />
        </div>
      )}

      {hasDocs && (
        <Section title={t("settings.documents")}>
          <p className="text-muted-foreground">{t("settings.libreofficeHelp")}</p>
          <LibreofficeStatus found={lo} onInstalled={recheckLo} pdf />
        </Section>
      )}

      <Section title={t("license.title")}>
        <p>
          {info?.active
            ? t("settings.licenseActive").replace("{plan}", info.plan ?? "").replace("{date}", info.expiresAt ? new Date(info.expiresAt).toLocaleDateString() : "—")
            : info?.ended
              ? t("settings.licenseEnded")
              : t("settings.licenseFree")}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onOpenLicense} className={button}>
            {t("settings.manageLicense")}
          </button>
          <button type="button" onClick={() => openUrl(brand.devicesUrl)} className={button}>
            {t("settings.manageDevices")}
          </button>
        </div>
      </Section>

      <Section title={t("settings.about")}>
        <p>
          {appNameForFlavor(FLAVOR)} {version && <span className="text-muted-foreground">{t("settings.version").replace("{v}", version)}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => updates.checkNow(true)} disabled={updates.state.at === "checking" || updates.state.at === "downloading"} className={button}>
            {updates.state.at === "checking" ? t("updates.checking") : t("updates.check")}
          </button>
          {updates.state.at === "none" && <span className="text-muted-foreground">{t("updates.none")}</span>}
          {updates.state.at === "available" && (
            <button type="button" onClick={updates.install} className="rounded-md bg-primary hover:bg-primary-hover px-3 py-1.5 text-primary-foreground">
              {t("updates.available").replace("{v}", updates.state.version)} {t("updates.install")}
            </button>
          )}
          {updates.state.at === "error" && <span className="text-red-600">{t("updates.failed").replace("{e}", updates.state.message)}</span>}
        </div>
        <p className="text-muted-foreground">{t("capture.privacy")}</p>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked={crash} onChange={(e) => setCrash(e.target.checked)} className="mt-0.5 accent-primary" />
          <span>
            {t("settings.crashReports")}
            <span className="block text-xs text-muted-foreground">{t("settings.crashReportsHelp")}</span>
          </span>
        </label>
        <button type="button" onClick={() => openUrl(brand.productUrl)} className="w-fit text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
          {brand.productUrl.replace(/^https?:\/\//, "")}
        </button>
      </Section>

      <MoreApps />

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
