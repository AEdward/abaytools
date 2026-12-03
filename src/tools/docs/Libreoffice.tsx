import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api, inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { t } from "@/i18n";
import { isSofficePath } from "./options";

const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";

/** Where LibreOffice is (custom path first), re-checked when the custom path changes. */
export function useLibreoffice(custom: string | null): string | null | undefined {
  const [found, setFound] = useState<string | null | undefined>(undefined);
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
  }, [custom]);
  return found;
}

export function LibreofficeStatus({ found }: { found: string | null | undefined }) {
  const custom = useSettings((s) => s.libreofficePath);
  const setCustom = useSettings((s) => s.setLibreofficePath);
  const [invalid, setInvalid] = useState(false);
  if (found === undefined) return null;
  const choose = async () => {
    const p = await api.pickSoffice();
    if (!p) return;
    setInvalid(!isSofficePath(p));
    if (isSofficePath(p)) setCustom(p);
  };
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className={found ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"} title={found ?? undefined}>
        {found ? t("docs.loFound") : t("docs.loMissing")}
      </span>
      {!found && (
        <button type="button" onClick={() => openUrl("https://www.libreoffice.org/download/download/")} className={link}>
          {t("docs.loGet")}
        </button>
      )}
      <button type="button" onClick={choose} className={link}>
        {t("docs.loChoose")}
      </button>
      {custom && (
        <button type="button" onClick={() => setCustom(null)} className={link}>
          {t("docs.loReset")}
        </button>
      )}
      {invalid && (
        <span role="alert" className="text-red-600">
          {t("docs.loInvalid")}
        </span>
      )}
    </div>
  );
}
