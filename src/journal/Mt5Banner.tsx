// Nudges the user to install MetaTrader 5 (charts, backtesting and automatic import need it),
// or to link an account once MT5 is there. "Later" hides it until the next start.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, X } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { useJournal } from "./store";
import { focus } from "./ui";

export const MT5_DOWNLOAD = "https://www.metatrader5.com/en/download";

export function DownloadMt5Button({ className }: { className?: string }) {
  return (
    <button type="button" onClick={() => openUrl(MT5_DOWNLOAD)} className={cn("inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90", focus, className)}>
      <Download className="size-3.5" aria-hidden />
      {t("journal.mt5banner.download")}
    </button>
  );
}

export function Mt5Banner() {
  const accounts = useJournal((s) => s.accounts);
  const navigate = useNavigate();
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [hidden, setHidden] = useState(false);
  const linked = accounts.some((a) => a.terminalPath && !a.archived);

  useEffect(() => {
    if (linked) return;
    journalApi.mt5Terminals().then(
      (list) => setInstalled(list.length > 0),
      () => setInstalled(false),
    );
  }, [linked]);

  if (linked || hidden || installed == null) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 print:hidden dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span className="mr-auto">{installed ? t("journal.mt5banner.link") : t("journal.mt5banner.install")}</span>
      {installed ? (
        <button type="button" className={cn("rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90", focus)} onClick={() => navigate("/accounts")}>
          {t("journal.mt5banner.linkButton")}
        </button>
      ) : (
        <DownloadMt5Button />
      )}
      <button type="button" onClick={() => setHidden(true)} className={cn("inline-flex items-center gap-1 rounded px-2 py-1 hover:bg-amber-100 dark:hover:bg-amber-900", focus)}>
        <X className="size-3.5" aria-hidden />
        {t("journal.mt5banner.later")}
      </button>
    </div>
  );
}
