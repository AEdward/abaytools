import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { api, inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { t } from "@/i18n";
import { DOC_FORMATS, DOC_INPUT_EXTS, docsBlocker, isSofficePath, type DocFormat } from "./options";

const field = "rounded-md border border-border bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";

/** Where LibreOffice is (custom path first), re-checked when the custom path changes. */
function useLibreoffice(custom: string | null): string | null | undefined {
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

function LibreofficeStatus({ found }: { found: string | null | undefined }) {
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

export default function DocsTool() {
  const [format, setFormat] = useState<DocFormat>("pdf");
  const [files, setFiles] = useState<string[]>([]);
  const custom = useSettings((s) => s.libreofficePath);
  const found = useLibreoffice(custom);
  const blocker = docsBlocker(files, format, !!found);

  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.docs.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.docs.summary")}</p>
      </header>
      <ToolWorkspace
        tool="docs"
        options={{ format, libreofficePath: custom ?? undefined }}
        accept={DOC_INPUT_EXTS}
        canStart={found !== undefined && blocker === null}
        onFilesChange={setFiles}
      >
        <section aria-label={t("docs.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t("docs.format")}</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as DocFormat)} className={field}>
              {DOC_FORMATS.map((f) => (
                <option key={f} value={f}>
                  {t(`docs.formatNames.${f}`)}
                </option>
              ))}
            </select>
          </label>
          <LibreofficeStatus found={found} />
          {blocker && blocker !== "docs.loMissing" && (
            <p role="alert" className="text-sm text-red-600">
              {t(blocker)}
            </p>
          )}
        </section>
      </ToolWorkspace>
    </div>
  );
}
