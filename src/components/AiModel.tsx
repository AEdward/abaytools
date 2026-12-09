import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Lock } from "lucide-react";
import { api, inTauri, type ModelId } from "@/lib/tauri";
import { brand } from "@/config/brand";
import { t } from "@/i18n";
import { formatSize } from "@/lib/format";
import { friendlyError } from "@/lib/errors";

type Progress = { id: ModelId; done: number; total: number };

/** Whether a model is downloaded (undefined while checking), and a way to look again. */
export function useModel(id: ModelId) {
  const [status, setStatus] = useState<{ installed: boolean; bytes: number } | undefined>(undefined);
  const refresh = useCallback(() => {
    if (!inTauri()) return;
    api
      .modelStatus()
      .then((all) => setStatus(all.find((m) => m.id === id)))
      .catch(() => setStatus(undefined));
  }, [id]);
  useEffect(refresh, [refresh]);
  return { status, refresh };
}

/**
 * What an AI option needs before it can run: Pro (otherwise an upgrade link) and the model,
 * downloaded once with progress and a Cancel button. Renders nothing when all is ready.
 */
export function AiModelGate({ id, ai, onReady }: { id: ModelId; ai: boolean; onReady?: () => void }) {
  const { status, refresh } = useModel(id);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri()) return;
    const un = listen<Progress>("model://progress", (e) => e.payload.id === id && setProgress(e.payload));
    return () => {
      void un.then((f) => f());
    };
  }, [id]);

  if (!ai) {
    return (
      <p className="flex flex-wrap items-center gap-2 rounded-md bg-muted p-3 text-sm">
        <Lock className="size-4" aria-hidden />
        {t("ai.proOnly")}
        <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="font-medium text-primary hover:underline">
          {t("license.upgrade")}
        </button>
      </p>
    );
  }
  if (!status || status.installed) return null;

  const download = async () => {
    setError(null);
    setProgress({ id, done: 0, total: status.bytes });
    try {
      await api.downloadModel(id);
      refresh();
      onReady?.();
    } catch (e) {
      const msg = String(e);
      if (!/cancel/i.test(msg)) setError(friendlyError(msg));
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-md bg-muted p-3 text-sm">
      {progress ? (
        <div className="flex flex-wrap items-center gap-3" role="status">
          <div className="flex min-w-64 flex-1 flex-col gap-1.5">
            <span>{t("ai.downloading").replace("{done}", formatSize(progress.done)).replace("{total}", formatSize(progress.total))}</span>
            <div className="h-1.5 rounded-full bg-border">
              <div className="h-1.5 rounded-full bg-primary transition-[width]" style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
            </div>
          </div>
          <button type="button" onClick={() => api.cancelModelDownload()} className="text-primary hover:underline">
            {t("ai.cancel")}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={download} className="rounded-md bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:bg-primary-hover">
            {t("ai.download").replace("{size}", formatSize(status.bytes))}
          </button>
          <span className="text-xs text-muted-foreground">{t(id.startsWith("speech") ? "ai.whySpeech" : id === "assistant" ? "ai.whyText" : "ai.whyBackground")}</span>
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
