// The trade's chart panel (F-2.1, F-2.5) and trade replay (F-12): play / pause, speed, step,
// timeframe. Candles come from the local MT5 through the journal's candle cache.
import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, PlayCircle, RotateCcw } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { TIMEFRAMES, journalApi, type Account, type Chart, type Timeframe, type Trade } from "./api";
import { CandleChart } from "./CandleChart";
import { formatMoney } from "./format";
import { moneyPerPoint } from "./excursion";
import { useZone } from "./store";
import { Dialog, ErrorNote, btn, focus, input } from "./ui";

const TF_S: Record<Timeframe, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };

function useChart(tradeId: string, tf: Timeframe | null) {
  const [chart, setChart] = useState<Chart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    journalApi.tradeChart(tradeId, tf).then(
      (c) => {
        if (!alive) return;
        setChart(c);
        setError(null);
        setLoading(false);
      },
      (e) => {
        if (!alive) return;
        setError(friendlyError(e));
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [tradeId, tf]);
  return { chart, error, loading };
}

function TfPicker({ value, onChange, auto }: { value: Timeframe | null; onChange: (v: Timeframe | null) => void; auto: boolean }) {
  return (
    <select aria-label={t("journal.chart.timeframe")} className={cn(input, "w-auto py-1 text-xs")} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Timeframe | null)}>
      {auto && <option value="">{t("journal.chart.auto")}</option>}
      {TIMEFRAMES.map((tf) => (
        <option key={tf} value={tf}>
          {tf}
        </option>
      ))}
    </select>
  );
}

let labelCache: ReturnType<typeof makeLabels> | null = null;
const makeLabels = () => ({ entry: t("journal.trades.entry"), exit: t("journal.trades.exit"), stop: t("journal.trades.stop"), target: t("journal.trades.target"), pnl: t("journal.chart.pnl") });
// Same object every render, so the chart doesn't redraw its lines each time.
const LABELS = () => (labelCache ??= makeLabels());

function useLabels(account: Account, trade: Trade) {
  const perPoint = moneyPerPoint(trade);
  return {
    labels: LABELS(),
    formatPnl: (v: number) => (perPoint != null ? formatMoney(Math.round(v * perPoint), account.currency, true) : `${v > 0 ? "+" : ""}${+v.toFixed(5)}`),
  };
}

const SPEEDS = [1, 2, 5, 10, 20];

function Replay({ trade, account, startTf }: { trade: Trade; account: Account; startTf: Timeframe }) {
  const zone = useZone();
  const [tf, setTf] = useState<Timeframe>(startTf);
  const { chart, error, loading } = useChart(trade.id, tf);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  const { labels, formatPnl } = useLabels(account, trade);
  const n = chart?.candles.length ?? 0;

  // Start a few bars before the entry.
  const startIdx = useCallback(() => {
    if (!chart) return 0;
    const openS = Date.parse(trade.openTime) / 1000;
    const i = chart.candles.findIndex((c) => c.t + TF_S[tf] > openS);
    return Math.max(0, (i < 0 ? 0 : i) - 20);
  }, [chart, trade.openTime, tf]);
  const [loadedFor, setLoadedFor] = useState<Chart | null>(null);
  if (chart && chart !== loadedFor) {
    setLoadedFor(chart);
    setIdx(startIdx());
    setPlaying(false);
  }

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setIdx((i) => {
        if (i >= n - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 1000 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed, n]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") setIdx((i) => Math.min(n - 1, i + 1));
      else if (e.key === "ArrowLeft") setIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n]);

  return (
    <div className="flex flex-col gap-3">
      <ErrorNote text={error} />
      {loading && !chart && <p className="text-sm text-muted-foreground">{t("journal.chart.loading")}</p>}
      {chart && <CandleChart candles={chart.candles} trade={trade} tfS={TF_S[tf]} zone={zone} upto={idx} formatPnl={formatPnl} labels={labels} />}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} onClick={() => setIdx(startIdx())} aria-label={t("journal.chart.restart")}>
          <RotateCcw className="size-4" aria-hidden />
        </button>
        <button type="button" className={btn} onClick={() => setIdx((i) => Math.max(0, i - 1))} aria-label={t("journal.chart.back")}>
          <ChevronLeft className="size-4" aria-hidden />
        </button>
        <button type="button" className={cn(btn, "min-w-20 justify-center")} onClick={() => setPlaying((p) => !p)} disabled={!n}>
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          {playing ? t("journal.chart.pause") : t("journal.chart.play")}
        </button>
        <button type="button" className={btn} onClick={() => setIdx((i) => Math.min(n - 1, i + 1))} aria-label={t("journal.chart.forward")}>
          <ChevronRight className="size-4" aria-hidden />
        </button>
        <label className="flex items-center gap-1.5 text-sm">
          {t("journal.chart.speed")}
          <select className={cn(input, "w-auto py-1 text-xs")} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {t("journal.chart.barsPerSec").replace("{n}", String(s))}
              </option>
            ))}
          </select>
        </label>
        <TfPicker value={tf} onChange={(v) => v && setTf(v)} auto={false} />
        <input
          type="range"
          min={0}
          max={Math.max(0, n - 1)}
          value={idx}
          onChange={(e) => setIdx(Number(e.target.value))}
          aria-label={t("journal.chart.position")}
          className={cn("min-w-40 flex-1", focus)}
        />
        <span className="text-xs tabular-nums text-muted-foreground">
          {idx + 1} / {n}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">{t("journal.chart.keys")}</p>
    </div>
  );
}

export function TradeChart({ trade, account, onTrade }: { trade: Trade; account: Account; onTrade: (t: Trade) => void }) {
  const zone = useZone();
  const [tf, setTf] = useState<Timeframe | null>(null);
  const [show, setShow] = useState(false);
  const [replay, setReplay] = useState(false);
  const { labels, formatPnl } = useLabels(account, trade);

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("journal.chart.title")}</h3>
        <div className="flex items-center gap-2">
          {show && <TfPicker value={tf} onChange={setTf} auto />}
          {!show && (
            <button type="button" className={btn} onClick={() => setShow(true)}>
              {t("journal.chart.show")}
            </button>
          )}
          <button type="button" className={btn} onClick={() => setReplay(true)}>
            <PlayCircle className="size-3.5" aria-hidden />
            {t("journal.chart.replay")}
          </button>
        </div>
      </div>
      {show && <ChartBody trade={trade} tf={tf} zone={zone} labels={labels} formatPnl={formatPnl} onTrade={onTrade} />}
      <Dialog open={replay} wide title={`${t("journal.chart.replay")}: ${trade.symbol}`} onClose={() => setReplay(false)}>
        {replay && <Replay trade={trade} account={account} startTf={tf ?? "M1"} />}
      </Dialog>
    </section>
  );
}

function ChartBody({
  trade,
  tf,
  zone,
  labels,
  formatPnl,
  onTrade,
}: {
  trade: Trade;
  tf: Timeframe | null;
  zone?: string;
  labels: ReturnType<typeof useLabels>["labels"];
  formatPnl: (v: number) => string;
  onTrade: (t: Trade) => void;
}) {
  const { chart, error, loading } = useChart(trade.id, tf);
  // The chart may have worked out MAE / MFE: pass the updated trade up once.
  useEffect(() => {
    if (chart && chart.trade.mae != null && trade.mae == null) onTrade(chart.trade);
  }, [chart, trade.mae, onTrade]);
  if (error) return <ErrorNote text={error} />;
  if (loading || !chart) return <p className="text-sm text-muted-foreground">{t("journal.chart.loading")}</p>;
  if (!chart.candles.length) return <p className="text-sm text-muted-foreground">{t("journal.chart.none")}</p>;
  return <CandleChart candles={chart.candles} trade={trade} tfS={TF_S[chart.tf]} zone={zone} formatPnl={formatPnl} labels={labels} />;
}
