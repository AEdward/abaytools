import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { X } from "lucide-react";
import { api } from "@/lib/tauri";
import { brand } from "@/config/brand";
import { t } from "@/i18n";
import { useLicense } from "./store";
import { daysLeft, planName } from "./limits";

const btn = "rounded-md px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50";
const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";

/** Activate / view / deactivate the license. A native <dialog> gives focus trapping and Esc for free. */
export function LicenseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const info = useLicense((s) => s.info);
  const setInfo = useLicense((s) => s.set);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const activate = () => run(async () => {
    setInfo(await api.activateLicense(key));
    setKey("");
  });
  const deactivate = () => run(async () => setInfo(await api.deactivateLicense()));

  const deviceLimit = error?.includes("maximum number of computers");
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby="license-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <div className="flex flex-col gap-4 p-6">
        <header className="flex items-start justify-between">
          <h2 id="license-title" className="text-lg font-semibold">
            {t("license.title")}
          </h2>
          <button type="button" aria-label={t("license.close")} onClick={onClose} className="rounded p-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
            <X className="size-4" />
          </button>
        </header>

        {info?.problem && (
          <p role="status" className="rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {info.problem}
          </p>
        )}

        {info?.active ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>{t("license.activeFor").replace("{plan}", planName(info.plan))}</p>
            {daysLeft(info.expiresAt) !== null && daysLeft(info.expiresAt)! <= 7 && (
              <p role="status" className="rounded-md bg-amber-100 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                {t("license.expiresSoon").replace("{n}", String(daysLeft(info.expiresAt)))}{" "}
                <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={link}>
                  {t("license.renew")}
                </button>
              </p>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
              <dt>{t("license.key")}</dt>
              <dd className="font-mono">{info.keyHint}</dd>
              <dt>{t("license.expires")}</dt>
              <dd>{info.expiresAt ? new Date(info.expiresAt).toLocaleDateString() : "—"}</dd>
            </dl>
            <div>
              <button type="button" disabled={busy} onClick={deactivate} className={`${btn} border border-border hover:bg-muted`}>
                {t("license.deactivate")}
              </button>
              <p className="mt-1 text-xs text-muted-foreground">{t("license.deactivateHint")}</p>
            </div>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (key.trim()) activate();
            }}
          >
            <p className="text-sm text-muted-foreground">{t("license.freeIntro")}</p>
            <label className="flex flex-col gap-1 text-sm">
              {t("license.enterKey")}
              <input
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="ABAY-XXXX-XXXX-XXXX"
                autoComplete="off"
                spellCheck={false}
                className="rounded-md border border-border bg-background px-3 py-2 font-mono uppercase focus-visible:outline-2 focus-visible:outline-primary"
              />
            </label>
            <div className="flex items-center gap-3">
              <button type="submit" disabled={busy || !key.trim()} className={`${btn} bg-primary text-primary-foreground`}>
                {busy ? t("license.activating") : t("license.activate")}
              </button>
              <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={link}>
                {t("license.buy")}
              </button>
            </div>
          </form>
        )}

        {error && (
          <div role="alert" className="text-sm text-red-600">
            {error}
            {deviceLimit && (
              <button type="button" onClick={() => openUrl(brand.devicesUrl)} className={`${link} ml-1`}>
                {t("license.manageDevices")}
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
