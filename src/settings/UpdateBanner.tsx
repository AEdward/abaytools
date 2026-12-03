import { useEffect } from "react";
import { Download, X } from "lucide-react";
import { useUpdates } from "./updates";
import { t } from "@/i18n";

/** Thin bar under the header when a new version is ready. */
export function UpdateBanner() {
  const { state, dismissed, checkNow, install, dismiss } = useUpdates();
  useEffect(() => {
    checkNow(false);
  }, [checkNow]);
  if (dismissed || (state.at !== "available" && state.at !== "downloading")) return null;
  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-primary/10 px-4 py-1.5 text-sm">
      <Download className="size-4 text-primary" aria-hidden />
      {state.at === "available" ? (
        <>
          <span>{t("updates.available").replace("{v}", state.version)}</span>
          <button type="button" onClick={install} className="rounded-md bg-primary hover:bg-primary-hover px-2.5 py-0.5 text-primary-foreground focus-visible:outline-2 focus-visible:outline-primary">
            {t("updates.install")}
          </button>
          <button type="button" onClick={dismiss} aria-label={t("updates.later")} className="ml-auto rounded p-1 hover:bg-muted">
            <X className="size-4" />
          </button>
        </>
      ) : (
        <span>{t("updates.downloading").replace("{p}", state.progress === null ? "…" : `${Math.round(state.progress * 100)}%`)}</span>
      )}
    </div>
  );
}
