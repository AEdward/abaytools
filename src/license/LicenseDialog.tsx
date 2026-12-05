import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { RefreshCw, X } from "lucide-react";
import { api } from "@/lib/tauri";
import { brand } from "@/config/brand";
import { licensedToolNames } from "@/config/flavor";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { useLicense } from "./store";
import { daysLeft, planName } from "./limits";
import { friendlyError } from "@/lib/errors";

const btn = "rounded-md px-4 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50";
const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";
const input = "rounded-md border border-border-strong bg-background px-3 py-2 focus-visible:outline-2 focus-visible:outline-primary";
const notice = "rounded-md bg-amber-100 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200";
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "—");

type Tab = "signin" | "key";

/**
 * Activate (sign in with the Abay account, or enter a license key), view, refresh and
 * deactivate the subscription. A native <dialog> gives focus trapping and Esc for free.
 */
export function LicenseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const info = useLicense((s) => s.info);
  const setInfo = useLicense((s) => s.set);
  const [tab, setTab] = useState<Tab>("signin");
  const [key, setKey] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<string | null>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setChecked(null);
    try {
      await action();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };
  const activate = () =>
    run(async () => {
      setInfo(await api.activateLicense(key));
      setKey("");
    });
  const signIn = () =>
    run(async () => {
      setInfo(await api.signIn(email, password));
      setPassword(""); // never kept
    });
  const check = () =>
    run(async () => {
      const i = await api.refreshLicense();
      setInfo(i);
      setChecked(i.active ? t("license.checkedActive").replace("{date}", date(i.expiresAt)) : t("license.checkedNotRenewed"));
    });
  const deactivate = () => run(async () => setInfo(await api.deactivateLicense()));

  const deviceLimit = error?.includes("maximum number of computers");
  const left = daysLeft(info?.expiresAt ?? null);
  const ended = !info?.active ? info?.ended : null;

  const checkButton = (
    <button type="button" disabled={busy} onClick={check} className={cn(btn, "inline-flex items-center gap-1.5 border border-border hover:bg-muted")}>
      <RefreshCw className={cn("size-4", busy && "animate-spin")} /> {t("license.check")}
    </button>
  );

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
          <p role="status" className={notice}>
            {info.problem}
          </p>
        )}

        {info?.active ? (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              {t("license.activeFor").replace("{plan}", planName(info.plan))}{" "}
              {licensedToolNames(info.products) === null
                ? t("license.unlocksAll")
                : t("license.unlocksSome").replace("{tools}", licensedToolNames(info.products) ?? "")}
            </p>
            {left !== null && left <= 7 && (
              <p role="status" className={notice}>
                {t("license.expiresSoon").replace("{n}", String(left))}{" "}
                <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={link}>
                  {t("license.renew")}
                </button>
              </p>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
              <dt>{t("license.key")}</dt>
              <dd className="font-mono">{info.keyHint}</dd>
              <dt>{t("license.expires")}</dt>
              <dd>{date(info.expiresAt)}</dd>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              {checkButton}
              <button type="button" disabled={busy} onClick={deactivate} className={cn(btn, "border border-border hover:bg-muted")}>
                {t("license.deactivate")}
              </button>
            </div>
            <p className="text-xs text-muted-foreground">{t("license.deactivateHint")}</p>
          </div>
        ) : ended ? (
          <div className="flex flex-col gap-3 text-sm">
            <p role="status" className={notice}>
              {t("license.endedOn").replace("{plan}", planName(ended.plan)).replace("{date}", date(ended.endedAt))}
            </p>
            <p className="text-muted-foreground">{t("license.endedHelp")}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={cn(btn, "bg-gold font-semibold text-gold-foreground hover:brightness-95")}>
                {t("license.renew")}
              </button>
              {checkButton}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-muted-foreground">
              <dt>{t("license.key")}</dt>
              <dd className="font-mono">{ended.keyHint}</dd>
            </dl>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{t("license.freeIntro")}</p>
            <div role="tablist" aria-label={t("license.title")} className="flex gap-1 rounded-lg bg-muted p-1 text-sm">
              {(["signin", "key"] as Tab[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => {
                    setTab(id);
                    setError(null);
                  }}
                  className={cn("flex-1 rounded-md px-3 py-1.5 focus-visible:outline-2 focus-visible:outline-primary", tab === id ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {t(`license.tabs.${id}`)}
                </button>
              ))}
            </div>

            {tab === "signin" ? (
              <form
                role="tabpanel"
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (email.trim() && password) signIn();
                }}
              >
                <label className="flex flex-col gap-1 text-sm">
                  {t("license.email")}
                  <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className={input} />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  {t("license.password")}
                  <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className={input} />
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="submit" disabled={busy || !email.trim() || !password} className={cn(btn, "bg-primary hover:bg-primary-hover text-primary-foreground")}>
                    {busy ? t("license.activating") : t("license.signIn")}
                  </button>
                  <button type="button" onClick={() => openUrl(brand.forgotPasswordUrl)} className={link}>
                    {t("license.forgot")}
                  </button>
                  <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={cn(link, "ml-auto")}>
                    {t("license.buy")}
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">{t("license.passwordNote")}</p>
              </form>
            ) : (
              <form
                role="tabpanel"
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (key.trim()) activate();
                }}
              >
                <label className="flex flex-col gap-1 text-sm">
                  {t("license.enterKey")}
                  <input
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="ABAY-XXXX-XXXX-XXXX"
                    autoComplete="off"
                    spellCheck={false}
                    className={cn(input, "font-mono uppercase")}
                  />
                </label>
                <div className="flex items-center gap-3">
                  <button type="submit" disabled={busy || !key.trim()} className={cn(btn, "bg-primary hover:bg-primary-hover text-primary-foreground")}>
                    {busy ? t("license.activating") : t("license.activate")}
                  </button>
                  <button type="button" onClick={() => openUrl(brand.pricingUrl)} className={cn(link, "ml-auto")}>
                    {t("license.buy")}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {checked && (
          <p role="status" className="text-sm text-muted-foreground">
            {checked}
          </p>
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
