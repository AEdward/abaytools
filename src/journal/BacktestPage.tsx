// Backtesting (F-13): pick a backtest account, symbol and start time; candles after the
// cursor stay hidden. Step or play bar by bar, switch timeframe at the same moment, open buys
// and sells with a stop and target. Closed trades are saved to the backtest account, so every
// report works on them.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Pause, Play, Square } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { TIMEFRAMES, journalApi, type Candle, type Side, type Timeframe } from "./api";
import { checkBar, checkLevels, closeAt, nextBar, summary, visibleBars, type Closed, type Position } from "./backtest";
import { currencyDecimals, formatDateTime, formatMoney, inputToUtc } from "./format";
import { useJournal, useZone } from "./store";
import { Empty, ErrorNote, Field, btn, btnPrimary, focus, input, pnlClass } from "./ui";

const TF_S: Record<Timeframe, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const BEFORE = 150; // bars of history shown at the start
const AHEAD = 1500; // bars loaded ahead of the cursor
const SHOW = 120; // bars on screen
const SPEEDS = [1, 2, 5, 10, 20];
const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");

interface Session {
  accountId: string;
  symbol: string;
  startS: number;
}

interface Data {
  tf: Timeframe;
  from: number;
  to: number;
  candles: Candle[];
}

export default function BacktestPage() {
  const accounts = useJournal((s) => s.accounts).filter((a) => a.kind === "backtest" && !a.archived);
  const [session, setSession] = useState<Session | null>(null);
  if (!accounts.length) return <Empty title={t("journal.backtest.noAccountTitle")} body={t("journal.backtest.noAccountBody")} />;
  if (!session) return <Setup accounts={accounts} onStart={setSession} />;
  return <Run key={`${session.accountId}${session.symbol}${session.startS}`} session={session} onEnd={() => setSession(null)} />;
}

function Setup({ accounts, onStart }: { accounts: { id: string; name: string }[]; onStart: (s: Session) => void }) {
  const zone = useZone();
  const [accountId, setAccountId] = useState(accounts[0].id);
  const [symbol, setSymbol] = useState(() => localStorage.getItem("abay.backtest.symbol") ?? "XAUUSD");
  const [start, setStart] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!symbol.trim() || !start) return setError(t("journal.backtest.fillAll"));
    const startS = Date.parse(inputToUtc(start, zone)) / 1000;
    if (startS >= Date.now() / 1000) return setError(t("journal.backtest.past"));
    localStorage.setItem("abay.backtest.symbol", symbol.trim());
    onStart({ accountId, symbol: symbol.trim(), startS });
  }
  return (
    <form onSubmit={submit} className="flex max-w-md flex-col gap-3">
      <h2 className="text-lg font-semibold">{t("journal.backtest.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("journal.backtest.intro")}</p>
      <Field label={t("journal.backtest.account")}>
        <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("journal.backtest.symbol")} hint={t("journal.backtest.symbolHint")}>
        <input className={input} value={symbol} onChange={(e) => setSymbol(e.target.value)} />
      </Field>
      <Field label={t("journal.backtest.start")}>
        <input type="datetime-local" className={input} value={start} onChange={(e) => setStart(e.target.value)} />
      </Field>
      <ErrorNote text={error} />
      <div>
        <button type="submit" className={btnPrimary}>
          {t("journal.backtest.begin")}
        </button>
      </div>
    </form>
  );
}

function Run({ session, onEnd }: { session: Session; onEnd: () => void }) {
  const zone = useZone();
  const account = useJournal((s) => s.accounts.find((a) => a.id === session.accountId))!;
  const bump = useJournal((s) => s.bump);
  const [tf, setTf] = useState<Timeframe>("H1");
  const [cursor, setCursor] = useState(session.startS);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [closed, setClosed] = useState<Closed[]>([]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [riskPct, setRiskPct] = useState("1");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const nextId = useRef(1);
  const tfS = TF_S[tf];

  // Load candles around the cursor when the timeframe changes or the cursor nears the end.
  const [now] = useState(() => Math.floor(Date.now() / 1000));
  const ready = !!data && data.tf === tf && data.from <= cursor - 20 * tfS && (data.to >= Math.min(now, cursor + 5 * tfS));
  const loadKey = ready ? null : `${tf}:${cursor}`;
  useEffect(() => {
    if (!loadKey) return;
    let alive = true;
    const from = cursor - BEFORE * tfS;
    const to = Math.min(now, cursor + AHEAD * tfS);
    journalApi.candles(session.accountId, session.symbol, tf, from, to).then(
      (r) => {
        if (!alive) return;
        setData({ tf, from, to, candles: r.candles });
        setError(null);
      },
      (e) => {
        if (!alive) return;
        setError(friendlyError(e));
        setPlaying(false);
      },
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadKey carries tf and cursor
  }, [loadKey]);

  const candles = useMemo(() => (data && data.tf === tf ? data.candles : []), [data, tf]);
  const shown = useMemo(() => visibleBars(candles, cursor, tfS), [candles, cursor, tfS]);
  const last = shown[shown.length - 1];
  const balance = account.startingBalance / 10 ** currencyDecimals(account.currency) + summary(closed).pnl;
  const digits = useMemo(() => Math.min(5, Math.max(0, ...shown.slice(-50).map((c) => (String(c.c).split(".")[1] ?? "").length))), [shown]);

  async function save(list: Closed[]) {
    for (const c of list) {
      try {
        await journalApi.saveTrade({
          accountId: account.id,
          symbol: session.symbol,
          side: c.side,
          openTime: iso(c.openS),
          closeTime: iso(c.closeS),
          entry: String(c.entry),
          exit: String(c.exit),
          volume: "1",
          stop: String(c.stop),
          target: c.target == null ? null : String(c.target),
          grossPnl: c.pnl.toFixed(currencyDecimals(account.currency)),
          commission: "0",
          swap: "0",
          fees: "0",
          notes: t("journal.backtest.note"),
        });
      } catch (e) {
        setError(friendlyError(e));
      }
    }
    if (list.length) bump();
  }

  function finish(list: Closed[]) {
    if (!list.length) return;
    setClosed((all) => [...all, ...list]);
    void save(list);
  }

  function step() {
    if (!ready) return;
    const bar = nextBar(candles, cursor, tfS);
    if (!bar) {
      setPlaying(false);
      return;
    }
    const done: Closed[] = [];
    const open: Position[] = [];
    for (const p of positions) {
      const c = checkBar(p, bar, tfS);
      if (c) done.push(c);
      else open.push(p);
    }
    setPositions(open);
    finish(done);
    setCursor(bar.t + tfS);
  }

  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => stepRef.current(), 1000 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") stepRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function open(side: Side) {
    if (!last) return;
    const s = Number(stop);
    const tg = target.trim() ? Number(target) : null;
    const bad = checkLevels(side, last.c, s, tg);
    if (bad) return setError(t(`journal.backtest.errors.${bad}`));
    const risk = Math.round(balance * (Number(riskPct) || 0)) / 100;
    if (!(risk > 0)) return setError(t("journal.backtest.errors.risk"));
    setPositions((ps) => [...ps, { id: nextId.current++, side, entry: last.c, stop: s, target: tg, openS: cursor, risk }]);
    setError(null);
  }

  function closeNow(p: Position) {
    if (!last) return;
    setPositions((ps) => ps.filter((x) => x.id !== p.id));
    finish([closeAt(p, last.c, cursor, "manual")]);
  }

  const sum = summary(closed);
  const money = (v: number) => formatMoney(Math.round(v * 10 ** currencyDecimals(account.currency)), account.currency, true);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">
          {session.symbol} · <span className="tabular-nums">{formatDateTime(iso(cursor), zone)}</span>
        </h2>
        <select aria-label={t("journal.chart.timeframe")} className={cn(input, "w-auto")} value={tf} onChange={(e) => setTf(e.target.value as Timeframe)}>
          {TIMEFRAMES.map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button type="button" className={btn} disabled={!ready} onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
          {playing ? t("journal.chart.pause") : t("journal.chart.play")}
        </button>
        <button type="button" className={btn} disabled={!ready} onClick={step}>
          <ChevronRight className="size-3.5" aria-hidden />
          {t("journal.backtest.nextBar")}
        </button>
        <select aria-label={t("journal.chart.speed")} className={cn(input, "w-auto")} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {SPEEDS.map((v) => (
            <option key={v} value={v}>
              {t("journal.chart.barsPerSec").replace("{n}", String(v))}
            </option>
          ))}
        </select>
        <button type="button" className={btn} onClick={onEnd}>
          <Square className="size-3.5" aria-hidden />
          {t("journal.backtest.end")}
        </button>
      </div>
      <ErrorNote text={error} />
      {!ready && !error && <p className="text-sm text-muted-foreground">{t("journal.chart.loading")}</p>}
      {ready && !shown.length && <p className="text-sm text-muted-foreground">{t("journal.chart.none")}</p>}
      {shown.length > 0 && <Bars bars={shown.slice(-SHOW)} tfS={tfS} positions={positions} closed={closed} digits={digits} />}

      <div className="grid gap-3 md:grid-cols-2">
        <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <h3 className="text-sm font-semibold">{t("journal.backtest.newTrade")}</h3>
          <p className="text-sm">
            {t("journal.backtest.price")}: <span className="font-medium tabular-nums">{last ? last.c.toFixed(digits) : "—"}</span> · {t("journal.backtest.balance")}: <span className="tabular-nums">{formatMoney(Math.round(balance * 10 ** currencyDecimals(account.currency)), account.currency)}</span>
          </p>
          <div className="grid grid-cols-3 gap-2">
            <Field label={t("journal.backtest.stop")}>
              <input className={input} inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} />
            </Field>
            <Field label={t("journal.backtest.target")}>
              <input className={input} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
            </Field>
            <Field label={t("journal.backtest.riskPct")}>
              <input className={input} inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
            </Field>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={!last} className={cn(btnPrimary, "bg-emerald-600")} onClick={() => open("buy")}>
              {t("journal.backtest.buy")}
            </button>
            <button type="button" disabled={!last} className={cn(btnPrimary, "bg-red-600")} onClick={() => open("sell")}>
              {t("journal.backtest.sell")}
            </button>
          </div>
          {positions.map((p) => (
            <div key={p.id} className="flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-sm tabular-nums">
              <span>
                {t(`journal.backtest.${p.side}`)} {p.entry.toFixed(digits)} · SL {p.stop} · TP {p.target ?? "—"}
              </span>
              <button type="button" className={cn("rounded px-2 py-0.5 text-xs hover:bg-background", focus)} onClick={() => closeNow(p)}>
                {t("journal.backtest.closeNow")}
              </button>
            </div>
          ))}
        </section>
        <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <h3 className="text-sm font-semibold">{t("journal.backtest.results")}</h3>
          <table className="text-sm tabular-nums">
            <tbody>
              <tr>
                <td className="text-muted-foreground">{t("journal.backtest.total")}</td>
                <td className="text-right font-medium">{sum.total}</td>
              </tr>
              <tr>
                <td className="text-muted-foreground">{t("journal.backtest.won")}</td>
                <td className="text-right font-medium">{sum.won}</td>
              </tr>
              <tr>
                <td className="text-muted-foreground">{t("journal.backtest.lost")}</td>
                <td className="text-right font-medium">{sum.lost}</td>
              </tr>
              <tr>
                <td className="text-muted-foreground">{t("journal.backtest.profit")}</td>
                <td className={cn("text-right font-medium", pnlClass(sum.pnl))}>{money(sum.pnl)}</td>
              </tr>
            </tbody>
          </table>
          <p className="text-xs text-muted-foreground">{t("journal.backtest.saved")}</p>
        </section>
      </div>
    </div>
  );
}

const W = 900;
const H = 360;
const RIGHT = 70;

function Bars({ bars, tfS, positions, closed, digits }: { bars: Candle[]; tfS: number; positions: Position[]; closed: Closed[]; digits: number }) {
  const levels = positions.flatMap((p) => [p.entry, p.stop, p.target]).filter((v): v is number => v != null);
  const prices = [...bars.flatMap((b) => [b.l, b.h]), ...levels];
  const a = Math.min(...prices);
  const b = Math.max(...prices);
  const pad = (b - a) * 0.05 || 1;
  const lo = a - pad;
  const hi = b + pad;
  const bw = (W - RIGHT) / SHOW;
  const x = (i: number) => i * bw + bw / 2;
  const y = (p: number) => H - ((p - lo) / (hi - lo)) * H;
  const index = (s: number) => bars.findIndex((c) => c.t <= s && s < c.t + tfS);
  const last = bars[bars.length - 1];
  const line = (v: number, cls: string, key: string) => (
    <line key={key} x1={0} x2={W - RIGHT} y1={y(v)} y2={y(v)} className={cls} strokeDasharray="4 3" />
  );
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg border border-border bg-background" role="img" aria-label={t("journal.backtest.title")}>
      {bars.map((c, i) => {
        const up = c.c >= c.o;
        const cls = up ? "fill-emerald-600 stroke-emerald-600" : "fill-red-600 stroke-red-600";
        const top = y(Math.max(c.o, c.c));
        return (
          <g key={c.t} className={cls}>
            <line x1={x(i)} x2={x(i)} y1={y(c.h)} y2={y(c.l)} strokeWidth={1} />
            <rect x={x(i) - bw * 0.35} width={bw * 0.7} y={top} height={Math.max(1, y(Math.min(c.o, c.c)) - top)} />
          </g>
        );
      })}
      {positions.flatMap((p) => [
        line(p.entry, "stroke-sky-500", `e${p.id}`),
        line(p.stop, "stroke-red-500", `s${p.id}`),
        ...(p.target != null ? [line(p.target, "stroke-emerald-500", `t${p.id}`)] : []),
      ])}
      {closed.map((c) => {
        const i = index(c.closeS - 1);
        if (i < 0) return null;
        return <circle key={c.id} cx={x(i)} cy={y(c.exit)} r={4} className={c.pnl >= 0 ? "fill-emerald-500" : "fill-red-500"} />;
      })}
      {last && (
        <>
          <line x1={0} x2={W - RIGHT} y1={y(last.c)} y2={y(last.c)} className="stroke-muted-foreground" strokeWidth={0.5} />
          <text x={W - RIGHT + 4} y={y(last.c) + 4} className="fill-foreground text-[11px] tabular-nums">
            {last.c.toFixed(digits)}
          </text>
        </>
      )}
      <text x={W - RIGHT + 4} y={12} className="fill-muted-foreground text-[11px] tabular-nums">
        {hi.toFixed(digits)}
      </text>
      <text x={W - RIGHT + 4} y={H - 4} className="fill-muted-foreground text-[11px] tabular-nums">
        {lo.toFixed(digits)}
      </text>
    </svg>
  );
}
