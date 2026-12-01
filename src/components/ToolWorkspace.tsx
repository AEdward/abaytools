import { useState } from "react";
import { api } from "@/lib/tauri";
import { useJobs, isFinished } from "@/store/jobs";
import { useSettings } from "@/store/settings";
import type { ToolId } from "@/tools/registry";
import { DropZone } from "./DropZone";
import { FileList } from "./FileList";
import { OutputFolderPicker, useOutputDir } from "./OutputFolderPicker";
import { JobRow } from "./JobRow";
import { t } from "@/i18n";

/**
 * Shared shell every tool uses: drop files -> list -> options -> start -> live job rows.
 * Tools pass their own options panel and option values; phase 1 runs a demo job.
 */
export function ToolWorkspace({ tool, options = {}, children }: { tool: ToolId; options?: unknown; children?: React.ReactNode }) {
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const recursive = useSettings((s) => s.recursiveFolders);
  const outputDir = useOutputDir();
  const allJobs = useJobs((s) => s.jobs);
  const jobs = Object.values(allJobs).filter((j) => j.tool === tool);
  const active = jobs.some((j) => !isFinished(j.status));

  const addPaths = async (paths: string[]) => {
    const expanded = await api.expandInputs(paths, recursive);
    setFiles((prev) => [...new Set([...prev, ...expanded])]);
  };

  const start = async () => {
    if (!outputDir || files.length === 0) return;
    setError(null);
    try {
      await api.enqueueJobs(tool, files, options, outputDir);
      useJobs.getState().sync(await api.listJobs());
      setFiles([]);
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <DropZone onPaths={addPaths} compact={files.length > 0} />
      <FileList files={files} onRemove={(f) => setFiles((p) => p.filter((x) => x !== f))} onClear={() => setFiles([])} />
      {children}
      <OutputFolderPicker />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={files.length === 0 || !outputDir}
          onClick={start}
          className="rounded-md bg-primary px-5 py-2 font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t("actions.start")}
        </button>
        {active && (
          <button type="button" onClick={() => api.cancelAll()} className="rounded-md border border-border px-4 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
            {t("jobs.cancelAll")}
          </button>
        )}
      </div>
      {jobs.length > 0 && (
        <section aria-label={t("jobs.title")} className="rounded-xl border border-border">
          <header className="flex items-center justify-between border-b border-border px-3 py-2 text-sm">
            <span>{t("jobs.title")}</span>
            <button type="button" onClick={() => useJobs.getState().clearFinished()} className="text-muted-foreground hover:text-foreground">
              {t("jobs.clearFinished")}
            </button>
          </header>
          <ul className="divide-y divide-border">
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
