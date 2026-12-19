import { useEffect, useState } from "react";
import { HashRouter, NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { BarChart3, CalendarClock, CircleHelp, Trophy, CandlestickChart, FlaskConical, BookOpen, BookMarked, CalendarDays, ShieldCheck, LayoutDashboard, ListOrdered, Settings, Wallet, type LucideIcon } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { JOURNAL_NAME, licenseCovers } from "@/config/flavor";
import { useLicense, useLicenseBridge } from "@/license/store";
import { LicenseDialog } from "@/license/LicenseDialog";
import { UpdateBanner } from "@/settings/UpdateBanner";
import { CrashReporter } from "@/settings/CrashReporter";
import { AppIcon } from "@/components/AppIcon";
import { autoSync, useJournal } from "./store";
import { journalApi } from "./api";
import { ErrorNote, focus } from "./ui";
import TradesPage from "./TradesPage";
import AccountsPage from "./AccountsPage";
import JournalSettingsPage from "./JournalSettingsPage";
import DaysPage from "./DaysPage";
import DashboardPage from "./DashboardPage";
import CalendarPage from "./CalendarPage";
import PlaybooksPage from "./PlaybooksPage";
import ReportsPage from "./ReportsPage";
import PropPage from "./PropPage";
import BacktestPage from "./BacktestPage";
import ChartPage from "./ChartPage";
import EconomicPage from "./EconomicPage";
import ChallengePage from "./ChallengePage";
import HelpPage, { HelpButton } from "./HelpPage";
import { FilterBar } from "./FilterBar";
import { BalanceBadge, OnlineBadge } from "./StatusBar";
import { Mt5Banner } from "./Mt5Banner";
import { ConfirmHost } from "./confirm";
import { FreeBanner } from "./FreeBanner";

const NAV: { to: string; icon: LucideIcon; key: string }[] = [
  { to: "/dashboard", icon: LayoutDashboard, key: "dashboard" },
  { to: "/calendar", icon: CalendarDays, key: "calendar" },
  { to: "/trades", icon: ListOrdered, key: "trades" },
  { to: "/chart", icon: CandlestickChart, key: "chart" },
  { to: "/economic", icon: CalendarClock, key: "economic" },
  { to: "/days", icon: BookOpen, key: "days" },
  { to: "/playbooks", icon: BookMarked, key: "playbooks" },
  { to: "/reports", icon: BarChart3, key: "reports" },
  { to: "/prop", icon: ShieldCheck, key: "prop" },
  { to: "/challenge", icon: Trophy, key: "challenge" },
  { to: "/backtest", icon: FlaskConical, key: "backtest" },
  { to: "/accounts", icon: Wallet, key: "accounts" },
  { to: "/settings", icon: Settings, key: "settings" },
  { to: "/help", icon: CircleHelp, key: "help" },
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
    load().then(() => {
      // Daily safety copy in Documents/Abay Trading Journal/backups (newest 7 kept).
      journalApi.autoBackup().catch(() => {});
      return tick();
    });
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, [load]);

  return (
    <div className="flex h-screen flex-col print:h-auto bg-background text-foreground">
      <header className="flex h-12 print:hidden shrink-0 items-center justify-between gap-4 border-b border-border px-4">
        <span className="flex items-center gap-2 font-bold">
          <AppIcon className="size-6" />
          {JOURNAL_NAME}
        </span>
        <div className="flex items-center gap-3">
          <BalanceBadge />
          <OnlineBadge />
          <FilterBar />
          <AccountPicker />
          <HelpButton />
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
      <Mt5Banner />
      <FreeBanner onUpgrade={() => setLicenseOpen(true)} />
      <ConfirmHost />
      <CrashReporter />
      <div className="flex min-h-0 flex-1">
        <nav aria-label={t("journal.nav.label")} className="w-52 print:hidden shrink-0 border-r border-border bg-muted p-2">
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
        <main className="min-w-0 flex-1 overflow-auto print:overflow-visible">
          {loadError && (
            <div className="p-6">
              <ErrorNote text={t("journal.common.loadError")} />
            </div>
          )}
          <Routes>
            <Route path="/trades" element={<TradesPage onAddAccount={() => navigate("/accounts")} />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/prop" element={<PropPage />} />
            <Route path="/backtest" element={<BacktestPage />} />
            <Route path="/chart" element={<ChartPage />} />
            <Route path="/economic" element={<EconomicPage />} />
            <Route path="/challenge" element={<ChallengePage />} />
            <Route path="/playbooks" element={<PlaybooksPage />} />
            <Route path="/days" element={<DaysPage />} />
            <Route path="/accounts" element={<AccountsPage />} />
            <Route path="/settings" element={<JournalSettingsPage onOpenLicense={() => setLicenseOpen(true)} />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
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
