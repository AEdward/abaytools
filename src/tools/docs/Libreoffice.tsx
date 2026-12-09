import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { t } from "@/i18n";
import { formatSize } from "@/lib/format";
import { friendlyError } from "@/lib/errors";
import { isSofficePath } from "./options";

/** Linux has no one-click LibreOffice install: people use their own software store. */
const isLinux = () => typeof navigator !== "undefined" && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);

const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";

/** Where LibreOffice is (custom path first), and a function to look again (after installing). */
export function useLibreoffice(custom: string | null): [string | null | undefined, () => void] {
  const [found, setFound] = useState<string | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!inTauri()) return;
    let live = true;
    api
      .detectLibreoffice(custom)
      .then((p) => live && setFound(p))
      .catch(() => live && setFound(null));
    return () => {
      live = false;
    };
  }, [custom, tick]);
  return [found, useCallback(() => setTick((n) => n + 1), [])];
}

type Progress = { phase: "download" | "verify" | "install"; done: number; total: number };

/** Status line, plus a one-click install (download + checks + installer) when LibreOffice is missing. */
export function LibreofficeStatus({ found, onInstalled, pdf }: { found: string | null | undefined; onInstalled: () => void; pdf: boolean }) {
  const custom = useSettings((s) => s.libreofficePath);
  const setCustom = useSettings((s) => s.setLibreofficePath);
  const [invalid, setInvalid] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    if (!inTauri()) return;
    const un = listen<Progress>("libreoffice://progress", (e) => setProgress(e.payload));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  if (found === undefined) return null;
  const choose = async () => {
    const p = await api.pickSoffice();
    if (!p) return;
    setInvalid(!isSofficePath(p));
    if (isSofficePath(p)) setCustom(p);
  };
  const install = async () => {
    setError(null);
    setProgress({ phase: "download", done: 0, total: 0 });
    try {
      await api.installLibreoffice();
      setInstalled(true);
      onInstalled();
    } catch (e) {
      const msg = String(e);
      if (!/cancel/i.test(msg)) setError(friendlyError(msg));
    } finally {
      setProgress(null);
    }
  };
  const busy = progress !== null;
  const phaseText =
    progress?.phase === "download"
      ? t("docs.loDownloading").replace("{done}", formatSize(progress.done)).replace("{total}", progress.total ? formatSize(progress.total) : "…")
      : progress?.phase === "verify"
        ? t("docs.loVerifying")
        : t("docs.loInstalling");

  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className={found ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"} title={found ?? undefined}>
          {found ? (installed ? t("docs.loInstalled") : t("docs.loFound")) : t("docs.loMissing")}
        </span>
        <button type="button" onClick={choose} className={link}>
          {t("docs.loChoose")}
        </button>
        {custom && (
          <button type="button" onClick={() => setCustom(null)} className={link}>
            {t("docs.loReset")}
          </button>
        )}
      </div>
      {!found && pdf && (
        <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted p-3">
          {isLinux() ? (
            <>
              <span className="flex-1">{t("docs.loLinux")}</span>
              <button type="button" onClick={onInstalled} className={link}>
                {t("docs.loCheck")}
              </button>
            </>
          ) : busy ? (
            <div className="flex min-w-64 flex-1 flex-col gap-1.5" role="status">
              <span>{phaseText}</span>
              <div className="h-1.5 rounded-full bg-border">
                <div
                  className="h-1.5 rounded-full bg-primary transition-[width]"
                  style={{ width: progress.phase === "download" && progress.total ? `${Math.round((progress.done / progress.total) * 100)}%` : "100%" }}
                />
              </div>
            </div>
          ) : (
            <>
              <button type="button" onClick={install} className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:bg-primary-hover">
                {t("docs.loInstall")}
              </button>
              <span className="text-xs text-muted-foreground">{t("docs.loInstallWhy")}</span>
            </>
          )}
        </div>
      )}
      {error && (
        <span role="alert" className="text-red-600">
          {error}
        </span>
      )}
      {invalid && (
        <span role="alert" className="text-red-600">
          {t("docs.loInvalid")}
        </span>
      )}
    </div>
  );
}
