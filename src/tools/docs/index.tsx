import { useState } from "react";
import { ToolWorkspace } from "@/components/ToolWorkspace";

import { useSettings } from "@/store/settings";
import { t } from "@/i18n";
import { DOC_FORMATS, DOC_INPUT_EXTS, docsBlocker, type DocFormat } from "./options";
import { LibreofficeStatus, useLibreoffice } from "./Libreoffice";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";

export default function DocsTool() {
  const [format, setFormat] = useState<DocFormat>("pdf");
  const [files, setFiles] = useState<string[]>([]);
  const custom = useSettings((s) => s.libreofficePath);
  const [found, recheck] = useLibreoffice(custom);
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
          <LibreofficeStatus found={found} onInstalled={recheck} pdf={format === "pdf"} />
          {blocker && (
            <p role="alert" className="text-sm text-red-600">
              {t(blocker)}
            </p>
          )}
        </section>
      </ToolWorkspace>
    </div>
  );
}
