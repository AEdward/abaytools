// Reports (F-8) and Abay Score (F-10): breakdowns, winners vs losers, the score with tips, and
// export to CSV or PDF (the PDF uses the system print dialog: "Save as PDF").
import { useMemo, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Printer } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { formatDateTime, formatMoney, minorToInput } from "./format";
import { useJournal, useZone } from "./store";
import { useViewTrades } from "./useViewTrades";
import { DIMENSIONS, breakdown, toCsv, tradesCsv, winnersVsLosers, type Ctx, type Dimension, type SideSummary } from "./reports";
import { excursionReport } from "./excursion";
import { MIN_TRADES, abayScore, scoreTrend, tips } from "./score";
import { Empty, ErrorNote, btn, focus, input, pnlClass } from "./ui";

type Tab = "breakdown" | "compare" | "excursion" | "score";

function useCtx(): Ctx {
  const zone = useZone();
  const playbooks = useJournal((s) => s.playbooks);
  const tags = useJournal((s) => s.tags);
  return useMemo(
    () => ({
      zone,
      playbooks,
      tags,
      words: {
        weekdays: t("journal.calendar.weekdays").split(","),
        buy: t("journal.trades.buy"),
        sell: t("journal.trades.sell"),
        none: t("journal.reports.none"),
        open: t("journal.trades.open"),
        sessions: { asia: t("journal.filters.sessionNames.asia"), london: t("journal.filters.sessionNames.london"), newyork: t("journal.filters.sessionNames.newyork") },
      },
    }),
    [zone, playbooks, tags],
  );
}

async function exportCsv(name: string, content: string, onError: (m: string) => void) {
  try {
    const path = await saveDialog({ defaultPath: `${name}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (path) await journalApi.saveCsv(path, content);
  } catch (e) {
    onError(friendlyError(e));
  }
}

function Breakdown({ currency, onError }: { currency: string; onError: (m: string) => void }) {
  const { trades } = useViewTrades();
  const ctx = useCtx();
  const [dim, setDim] = useState<Dimension>("symbol");
  const rows = useMemo(() => breakdown(trades, dim, ctx), [trades, dim, ctx]);
  const maxAbs = Math.max(1, ...rows.map((r) => Math.abs(r.stats.net)));
  const label = t(`journal.reports.dims.${dim}`);

  const csv = () =>
    exportCsv(
      `abay-report-${dim}`,
      toCsv([
        [label, t("journal.reports.cols.total"), t("journal.reports.cols.won"), t("journal.reports.cols.lost"), t("journal.dashboard.winRate"), t("journal.dashboard.profitFactor"), `${t("journal.dashboard.net")} (${currency})`],
        ...rows.map((r) => [r.label, r.stats.total, r.stats.won, r.stats.lost, r.stats.winRate, r.stats.profitFactor, minorToInput(r.stats.net, currency)]),
      ]),
      onError,
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium">{t("journal.reports.groupBy")}</span>
          <select className={cn(input, "w-auto")} value={dim} onChange={(e) => setDim(e.target.value as Dimension)}>
            {DIMENSIONS.map((d) => (
              <option key={d} value={d}>
                {t(`journal.reports.dims.${d}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={btn} onClick={csv} disabled={!rows.length}>
          <Download className="size-3.5" aria-hidden />
          {t("journal.reports.exportTable")}
        </button>
      </div>
      {rows.length === 0 ? (
        <Empty title={t("journal.dashboard.emptyTitle")} body={t("journal.dashboard.emptyBody")} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">{label}</th>
                {(["total", "won", "lost"] as const).map((k) => (
                  <th key={k} scope="col" className="px-3 py-2 text-right font-medium">{t(`journal.reports.cols.${k}`)}</th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.winRate")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.profitFactor")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.net")}</th>
                <th scope="col" className="w-1/4 px-3 py-2"><span className="sr-only">{t("journal.dashboard.net")}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-medium">{r.label}</th>
                  <td className="px-3 py-2 text-right tabular-nums">{r.stats.total}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.stats.won}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.stats.lost}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.stats.winRate == null ? "—" : `${r.stats.winRate}%`}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.stats.profitFactor ?? "—"}</td>
                  <td className={cn("px-3 py-2 text-right font-medium tabular-nums", pnlClass(r.stats.net))}>{formatMoney(r.stats.net, currency, true)}</td>
                  <td className="px-3 py-2">
                    <div className="flex h-3 items-center">
                      <div className="flex w-1/2 justify-end">{r.stats.net < 0 && <div className="h-3 rounded-l bg-red-500" style={{ width: `${(Math.abs(r.stats.net) / maxAbs) * 100}%` }} />}</div>
                      <div className="flex w-1/2">{r.stats.net > 0 && <div className="h-3 rounded-r bg-emerald-500" style={{ width: `${(r.stats.net / maxAbs) * 100}%` }} />}</div>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Compare({ currency }: { currency: string }) {
  const { trades } = useViewTrades();
  const playbooks = useJournal((s) => s.playbooks);
  const { winners, losers } = useMemo(() => winnersVsLosers(trades, playbooks), [trades, playbooks]);
  const lines: { key: keyof SideSummary; fmt: (v: SideSummary[keyof SideSummary]) => string }[] = [
    { key: "count", fmt: (v) => String(v ?? 0) },
    { key: "avgNet", fmt: (v) => formatMoney(Number(v ?? 0), currency, true) },
    { key: "avgR", fmt: (v) => (v == null ? "—" : `${v}R`) },
    { key: "avgDuration", fmt: (v) => (v == null ? "—" : `${v} min`) },
    { key: "avgVolume", fmt: (v) => (v == null ? "—" : String(v)) },
    { key: "withStopPct", fmt: (v) => (v == null ? "—" : `${v}%`) },
    { key: "avgRating", fmt: (v) => (v == null ? "—" : `${v} ★`) },
    { key: "avgRules", fmt: (v) => (v == null ? "—" : `${v}%`) },
    { key: "topSymbol", fmt: (v) => (v == null ? "—" : String(v)) },
  ];
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-medium"><span className="sr-only">{t("journal.reports.measure")}</span></th>
            <th scope="col" className="px-3 py-2 text-right font-medium text-emerald-700 dark:text-emerald-400">{t("journal.reports.winners")}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium text-red-700 dark:text-red-400">{t("journal.reports.losers")}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key} className="border-t border-border">
              <th scope="row" className="px-3 py-2 text-left font-medium">{t(`journal.reports.compare.${l.key}`)}</th>
              <td className="px-3 py-2 text-right tabular-nums">{l.fmt(winners[l.key])}</td>
              <td className="px-3 py-2 text-right tabular-nums">{l.fmt(losers[l.key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Excursions() {
  const { trades } = useViewTrades();
  const accountId = useJournal((s) => s.accountId);
  const bump = useJournal((s) => s.bump);
  const zone = useZone();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const rep = useMemo(() => excursionReport(trades), [trades]);
  const closed = trades.filter((x) => x.closeTime).length;
  const missing = closed - rep.measured;

  const work = async () => {
    setBusy(true);
    setNote(null);
    try {
      let total = 0;
      // A batch is up to 100 trades; keep going while batches make progress.
      for (;;) {
        const r = await journalApi.computeExcursions(accountId);
        total += r.done;
        if (r.done === 0 || r.left === 0) {
          setNote(t("journal.excursion.ran").replace("{n}", String(total)) + (r.failed ? ` ${t("journal.excursion.failed").replace("{n}", String(r.failed))} ${r.lastError ?? ""}` : ""));
          break;
        }
      }
    } catch (e) {
      setNote(friendlyError(e));
    } finally {
      setBusy(false);
      bump();
    }
  };

  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  const tile = (label: string, value: string, sub?: string) => (
    <div className="flex flex-col gap-0.5 rounded-xl border border-border p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  );
  const r = (v: number | null) => (v == null ? "—" : `${v}R`);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm print:hidden">
        <span>{t("journal.excursion.status").replace("{n}", String(rep.measured)).replace("{of}", String(closed))}</span>
        {missing > 0 && (
          <button type="button" className={btn} onClick={work} disabled={busy}>
            {busy ? t("journal.excursion.working") : t("journal.excursion.work").replace("{n}", String(missing))}
          </button>
        )}
      </div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {rep.measured === 0 ? (
        <Empty title={t("journal.excursion.emptyTitle")} body={t("journal.excursion.emptyBody")} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {tile(t("journal.excursion.avgMae"), r(rep.avgMaeR))}
            {tile(t("journal.excursion.avgMfe"), r(rep.avgMfeR))}
            {tile(t("journal.excursion.avgExit"), r(rep.avgExitR))}
            {tile(t("journal.excursion.winnersKept"), rep.winnersKeptPct == null ? "—" : `${rep.winnersKeptPct}%`, t("journal.excursion.winnersKeptHint"))}
            {tile(t("journal.excursion.tightStop"), pct(rep.tightStopWinners, rep.winnersWithStop), t("journal.excursion.tightStopHint").replace("{n}", String(rep.tightStopWinners)).replace("{of}", String(rep.winnersWithStop)))}
            {tile(t("journal.excursion.losersUp"), pct(rep.losersOnceUp1R, rep.losersWithStop), t("journal.excursion.losersUpHint").replace("{n}", String(rep.losersOnceUp1R)).replace("{of}", String(rep.losersWithStop)))}
          </div>
          {rep.mostLeft.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold">{t("journal.excursion.mostLeft")}</h2>
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-medium">{t("journal.trades.cols.opened")}</th>
                      <th scope="col" className="px-3 py-2 text-left font-medium">{t("journal.trades.symbol")}</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.excursion.mfe")}</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.trades.cols.r")}</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.excursion.kept")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rep.mostLeft.map(({ trade, keptPct, mfeR }) => (
                      <tr key={trade.id} className="border-t border-border">
                        <td className="px-3 py-2">{formatDateTime(trade.openTime, zone)}</td>
                        <td className="px-3 py-2 font-medium">{trade.symbol}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r(mfeR)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r(trade.rMultiple)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{keptPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

const scoreTone = (v: number) => (v >= 70 ? "text-emerald-700 dark:text-emerald-400" : v >= 45 ? "text-amber-700 dark:text-amber-400" : "text-red-700 dark:text-red-400");
const barTone = (v: number) => (v >= 70 ? "bg-emerald-500" : v >= 45 ? "bg-amber-500" : "bg-red-500");

function ScoreView() {
  const { trades, start } = useViewTrades();
  const zone = useZone();
  const playbooks = useJournal((s) => s.playbooks);
  const score = useMemo(() => abayScore(trades, start, playbooks, zone), [trades, start, playbooks, zone]);
  const trend = useMemo(() => scoreTrend(trades, playbooks, zone), [trades, playbooks, zone]);
  if (!score) return <Empty title={t("journal.score.notYetTitle")} body={t("journal.score.notYetBody").replace("{n}", String(MIN_TRADES))} />;
  const advice = tips(score);

  return (
    <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
      <div className="flex flex-col items-center gap-2 rounded-xl border border-border p-6">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">{t("journal.score.title")}</span>
        <span className={cn("text-6xl font-bold tabular-nums", scoreTone(score.total))}>{score.total}</span>
        <span className="text-sm text-muted-foreground">{t("journal.score.outOf")}</span>
      </div>
      <div className="flex flex-col gap-3">
        {score.parts.map((p) => (
          <div key={p.part} className="flex flex-col gap-1">
            <div className="flex justify-between text-sm">
              <span className="font-medium">{t(`journal.score.parts.${p.part}`)}</span>
              <span className="tabular-nums text-muted-foreground">
                {t(`journal.score.values.${p.part}`).replace("{v}", String(p.value))} · <span className={cn("font-semibold", scoreTone(p.score))}>{p.score}</span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.score} aria-label={t(`journal.score.parts.${p.part}`)}>
              <div className={cn("h-full rounded-full", barTone(p.score))} style={{ width: `${p.score}%` }} />
            </div>
          </div>
        ))}
      </div>
      <section className="flex flex-col gap-2 lg:col-span-2">
        <h2 className="text-sm font-semibold">{t("journal.score.improve")}</h2>
        {advice.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("journal.score.allGood")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {advice.map((p) => (
              <li key={p.part} className="rounded-lg border border-border p-3 text-sm">
                <span className="font-medium">{t(`journal.score.parts.${p.part}`)}: </span>
                {t(`journal.score.tips.${p.part}`)}
              </li>
            ))}
          </ul>
        )}
      </section>
      {trend.length > 1 && (
        <section className="flex flex-col gap-2 lg:col-span-2">
          <h2 className="text-sm font-semibold">{t("journal.score.trend")}</h2>
          <div className="flex h-32 items-end gap-2">
            {trend.map((m) => (
              <div key={m.month} className="flex flex-1 flex-col items-center gap-1">
                <span className="text-xs tabular-nums">{m.score}</span>
                <div className={cn("w-full max-w-10 rounded-t", barTone(m.score))} style={{ height: `${Math.max(4, m.score)}%` }} />
                <span className="text-[10px] text-muted-foreground">{m.month}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export default function ReportsPage() {
  const [tab, setTab] = useState<Tab>("breakdown");
  const { trades, currency } = useViewTrades();
  const accounts = useJournal((s) => s.accounts);
  const ctx = useCtx();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("journal.reports.title")}</h1>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div role="tablist" className="flex rounded-md border border-border p-0.5">
            {(["breakdown", "compare", "excursion", "score"] as Tab[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded px-3 py-1 text-sm", tab === k ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
                {t(`journal.reports.tabs.${k}`)}
              </button>
            ))}
          </div>
          <button type="button" className={btn} onClick={() => exportCsv("abay-trades", tradesCsv(trades, accounts, ctx), setError)} disabled={!trades.length}>
            <Download className="size-3.5" aria-hidden />
            {t("journal.reports.exportTrades")}
          </button>
          <button type="button" className={btn} onClick={() => window.print()}>
            <Printer className="size-3.5" aria-hidden />
            {t("journal.reports.pdf")}
          </button>
        </div>
      </div>
      <ErrorNote text={error} />
      {tab === "breakdown" && <Breakdown currency={currency} onError={setError} />}
      {tab === "compare" && <Compare currency={currency} />}
      {tab === "excursion" && <Excursions />}
      {tab === "score" && <ScoreView />}
    </div>
  );
}
