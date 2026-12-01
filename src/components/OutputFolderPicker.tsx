import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { api, inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";
import { t } from "@/i18n";

/** Returns the effective output folder (user choice or backend default). */
export function useOutputDir(): string | null {
  const chosen = useSettings((s) => s.outputDir);
  const [fallback, setFallback] = useState<string | null>(null);
  useEffect(() => {
    if (!chosen && inTauri()) api.defaultOutputDir().then(setFallback).catch(() => {});
  }, [chosen]);
  return chosen ?? fallback;
}

export function OutputFolderPicker() {
  const dir = useOutputDir();
  const setOutputDir = useSettings((s) => s.setOutputDir);
  const change = async () => {
    const picked = await api.pickFolder();
    if (picked) setOutputDir(picked);
  };
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t("output.label")}</span>
      <span className="min-w-0 flex-1 truncate" title={dir ?? ""}>
        {dir ?? "…"}
      </span>
      <button
        type="button"
        onClick={change}
        className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
      >
        <FolderOpen className="size-4" aria-hidden />
        {t("output.change")}
      </button>
    </div>
  );
}
