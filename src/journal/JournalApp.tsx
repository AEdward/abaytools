import { useEffect, useState } from "react";
import { HashRouter, NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { ListOrdered, Settings, Wallet, type LucideIcon } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { JOURNAL_NAME, licenseCovers } from "@/config/flavor";
import { useLicense, useLicenseBridge } from "@/license/store";
import { LicenseDialog } from "@/license/LicenseDialog";
import { UpdateBanner } from "@/settings/UpdateBanner";
import { CrashReporter } from "@/settings/CrashReporter";
import { AppIcon } from "@/components/AppIcon";
import { autoSync, useJournal } from "./store";
import { ErrorNote, focus } from "./ui";
import TradesPage from "./TradesPage";
import AccountsPage from "./AccountsPage";
import JournalSettingsPage from "./JournalSettingsPage";

const NAV: { to: string; icon: LucideIcon; key: string }[] = [
  { to: "/trades", icon: ListOrdered, key: "trades" },
  { to: "/accounts", icon: Wallet, key: "accounts" },
  { to: "/settings", icon: Settings, key: "settings" },
];

function AccountPicker() {
  const accounts = useJournal((s) => s.accounts);
  const accountId = useJournal((s) => s.accountId);
  const setAccountId = useJournal((s) => s.setAccountId);
  if (accounts.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">{t("journal.common.account")}</span>
      <select className={cn("rounded-md border border-border-strong bg-background px-2 py-1", focus)} value={accountId ?? ""} onChange={(e) => setAccountId(e.target.value || null)}>
        <option value="">{t("journal.common.allAccounts")}</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Shell() {
  const navigate = useNavigate();
  const load = useJournal((s) => s.load);
  const loadError = useJournal((s) => s.error);
  const info = useLicense((s) => s.info);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const active = !!info?.active && licenseCovers(info.products, "journal");

  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      await autoSync();
      busy = false;
    };
    load().then(tick);
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border px-4">
        <span className="flex items-center gap-2 font-bold">
          <AppIcon className="size-6" />
          {JOURNAL_NAME}
        </span>
        <div className="flex items-center gap-3">
          <AccountPicker />
          <button
            type="button"
            onClick={() => setLicenseOpen(true)}
            className={cn("rounded-full px-2.5 py-0.5 text-xs", active ? "bg-gold-tint font-semibold text-gold-ink" : "bg-muted hover:bg-primary-tint", focus)}
          >
            {active ? t("journal.common.pro") : t("app.free")}
          </button>
        </div>
      </header>
      <UpdateBanner />
      <CrashReporter />
      <div className="flex min-h-0 flex-1">
        <nav aria-label={t("journal.nav.label")} className="w-52 shrink-0 border-r border-border bg-muted p-2">
          {NAV.map(({ to, icon: Icon, key }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn("flex items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-background", focus, isActive && "bg-primary-tint font-semibold text-primary hover:bg-primary-tint")
              }
            >
              <Icon className="size-4" aria-hidden />
              {t(`journal.nav.${key}`)}
            </NavLink>
          ))}
        </nav>
        <main className="min-w-0 flex-1 overflow-auto">
          {loadError && (
            <div className="p-6">
              <ErrorNote text={t("journal.common.loadError")} />
            </div>
          )}
          <Routes>
            <Route path="/trades" element={<TradesPage onAddAccount={() => navigate("/accounts")} />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/settings" element={<JournalSettingsPage onOpenLicense={() => setLicenseOpen(true)} />} />
            <Route path="*" element={<Navigate to="/trades" replace />} />
          </Routes>
        </main>
      </div>
      <LicenseDialog open={licenseOpen} onClose={() => setLicenseOpen(false)} />
    </div>
  );
}

/** The Abay Trading Journal app (flavor "journal"). */
export default function JournalApp() {
  useLicenseBridge();
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  );
}
