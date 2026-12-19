// Dashboard (F-4): headline numbers, balance + drawdown line, and daily P&L bars.
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatMoney } from "./format";
import { useJournal, useZone } from "./store";
import { computeStats, dailyTotals, equityCurve } from "./stats";
import { useViewTrades } from "./useViewTrades";
import { DailyBars, EquityChart } from "./charts";
import { Empty, ErrorNote, focus, pnlClass } from "./ui";
import { InsightList } from "./InsightList";
import { StartChecklist } from "./StartChecklist";

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl border border-border p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={cn("text-xl font-semibold tabular-nums", tone)}>{value}</span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
}

/** All / one tab per account; picks the same account as the top bar. */
function AccountTabs() {
  const accounts = useJournal((s) => s.accounts).filter((a) => !a.archived);
  const accountId = useJournal((s) => s.accountId);
  const setAccountId = useJournal((s) => s.setAccountId);
  if (accounts.length < 2) return null;
  const tab = (id: string | null, label: string) => (
    <button key={id ?? "all"} type="button" role="tab" aria-selected={accountId === id} onClick={() => setAccountId(id)} className={cn("whitespace-nowrap rounded-md px-3 py-1.5 text-sm", accountId === id ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
      {label}
    </button>
  );
  return (
    <div role="tablist" aria-label={t("journal.common.account")} className="flex gap-1 overflow-x-auto rounded-lg border border-border p-1">
      {tab(null, t("journal.common.allAccounts"))}
      {accounts.map((a) => tab(a.id, a.name))}
    </div>
  );
}

export default function DashboardPage() {
  const zone = useZone();
  const navigate = useNavigate();
  const { trades, start, currency, currencies, setCurrency, error } = useViewTrades();
  const s = useMemo(() => computeStats(trades, start, zone), [trades, start, zone]);
  const curve = useMemo(() => equityCurve(trades, start), [trades, start]);
  const days = useMemo(() => dailyTotals(trades, zone), [trades, zone]);
  const money = (v: number, signed = false) => formatMoney(v, currency, signed);
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

  const streakNow =
    s.currentStreak > 0
      ? t("journal.dashboard.winsInRow").replace("{n}", String(s.currentStreak))
      : s.currentStreak < 0
        ? t("journal.dashboard.lossesInRow").replace("{n}", String(-s.currentStreak))
        : t("journal.dashboard.noStreak");

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t("journal.dashboard.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("journal.dashboard.backtestNote")}</p>
        </div>
        {currencies.length > 1 && (
          <label className="flex items-center gap-2 text-sm" title={t("journal.dashboard.currencyHint")}>
            <span className="text-muted-foreground">{t("journal.dashboard.currency")}</span>
            <select className={cn("rounded-md border border-border-strong bg-background px-2 py-1", focus)} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <AccountTabs />
      <StartChecklist />
      <ErrorNote text={error} />
      {s.total === 0 ? (
        <Empty title={t("journal.dashboard.emptyTitle")} body={t("journal.dashboard.emptyBody")} />
      ) : (
        <>
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{t("journal.insights.dashboardTitle")}</h2>
              <button type="button" className={cn("text-sm text-primary hover:underline", focus)} onClick={() => navigate("/reports")}>
                {t("journal.insights.more")}
              </button>
            </div>
            <InsightList trades={trades} currency={currency} max={1} compact />
          </section>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile
              label={t("journal.dashboard.net")}
              value={money(s.net, true)}
              tone={pnlClass(s.net)}
              sub={t("journal.dashboard.counts").replace("{total}", String(s.total)).replace("{won}", String(s.won)).replace("{lost}", String(s.lost))}
            />
            <Tile label={t("journal.dashboard.winRate")} value={pct(s.winRate)} />
            <Tile label={t("journal.dashboard.profitFactor")} value={s.profitFactor == null ? "—" : String(s.profitFactor)} />
            <Tile label={t("journal.dashboard.expectancy")} value={money(s.expectancy, true)} tone={pnlClass(s.expectancy)} />
            <Tile label={t("journal.dashboard.avgWin")} value={money(s.avgWin)} tone={pnlClass(s.avgWin)} />
            <Tile label={t("journal.dashboard.avgLoss")} value={money(s.avgLoss)} tone={pnlClass(s.avgLoss)} />
            <Tile label={t("journal.dashboard.largestWin")} value={money(s.largestWin)} tone={pnlClass(s.largestWin)} />
            <Tile label={t("journal.dashboard.largestLoss")} value={money(s.largestLoss)} tone={pnlClass(s.largestLoss)} />
            <Tile label={t("journal.dashboard.winningDays")} value={pct(s.winningDays)} sub={t("journal.dashboard.daysOf").replace("{n}", String(s.tradingDays))} />
            <Tile
              label={t("journal.dashboard.streaks")}
              value={t("journal.dashboard.streakValue").replace("{w}", String(s.bestWinStreak)).replace("{l}", String(s.bestLossStreak))}
              sub={t("journal.dashboard.current").replace("{s}", streakNow)}
            />
            <Tile label={t("journal.dashboard.drawdown")} value={money(-s.maxDrawdown)} tone={pnlClass(-s.maxDrawdown)} sub={s.maxDrawdownPct != null ? `${s.maxDrawdownPct}%` : undefined} />
          </div>
          <section className="flex flex-col gap-2 rounded-xl border border-border p-4">
            <h2 className="text-sm font-semibold">{t("journal.dashboard.equity")}</h2>
            <EquityChart points={curve} format={(v) => money(v)} label={t("journal.dashboard.equity")} />
          </section>
          <section className="flex flex-col gap-2 rounded-xl border border-border p-4">
            <h2 className="text-sm font-semibold">{t("journal.dashboard.daily")}</h2>
            <DailyBars days={days} format={(v) => money(v, true)} label={t("journal.dashboard.daily")} onPick={(d) => navigate(`/days?date=${d}`)} />
          </section>
        </>
      )}
    </div>
  );
}
