// Challenge sheet (spreadsheet style): grow an account trade by trade with a fixed risk %.
// Each row's ending balance starts the next row. Type the result of each half (TP1 / TP2) or use
// the quick buttons (✓ target hit, ✗ stopped, = breakeven). Add as many rows and your own columns
// as you like. Several challenges can be kept; they are saved in the journal database.
import { useEffect, useMemo, useRef, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Plus, Trash2, X } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { blankRows, calc, newChallenge, summary, type Challenge, type ChallengeRow } from "./challenge";
import { toCsv } from "./reports";
import { ErrorNote, btn, btnPrimary, focus, pnlClass } from "./ui";
import { askConfirm } from "./confirm";

const KEY = "ui.challenges";
const cell = cn("w-full min-w-0 bg-transparent px-1.5 py-1 text-right tabular-nums outline-none focus:bg-primary-tint/60", focus);
const th = "sticky top-0 z-10 border border-border bg-muted px-1.5 py-1 text-xs font-semibold";
const td = "border border-border p-0";
const num = (s: string): number | null => {
  const v = s.trim().replace(/,/g, "");
  if (!v) return null;
  const n = Number(v.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(n) ? n : null;
};
const blankRow = (): ChallengeRow => ({ sl: null, tp1: null, tp2: null, note: "" });

/** A number cell: the table updates as you type; half-typed text ("-", "1.") stays until valid. */
function NumCell({ value, onChange, placeholder, className }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string; className?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className={cn(cell, className)}
      inputMode="decimal"
      placeholder={placeholder}
      value={text ?? (value == null ? "" : String(value))}
      onChange={(e) => {
        const v = e.target.value;
        setText(v);
        const n = num(v);
        if (v.trim() === "" || n != null) onChange(n);
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export default function ChallengePage() {
  const [list, setList] = useState<Challenge[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    journalApi.getValue(KEY).then(
      (raw) => {
        let v: Challenge[];
        try {
          v = raw ? JSON.parse(raw) : [];
        } catch {
          v = [];
        }
        if (!Array.isArray(v) || !v.length) v = [newChallenge()];
        setList(v);
        setActiveId(v[0].id);
      },
      (e) => setError(friendlyError(e)),
    );
  }, []);

  const persist = (next: Challenge[]) => {
    setList(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => journalApi.setValue(KEY, JSON.stringify(next)).catch((e) => setError(friendlyError(e))), 500);
  };

  if (!list) return <div className="p-6"><ErrorNote text={error} /></div>;
  const c = list.find((x) => x.id === activeId) ?? list[0];
  const update = (patch: Partial<Challenge>) => persist(list.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{t("journal.challenge.title")}</h1>
        <div role="tablist" className="flex flex-wrap gap-1">
          {list.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === c.id} onClick={() => setActiveId(x.id)} className={cn("rounded-md px-3 py-1.5 text-sm", x.id === c.id ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {x.name || t("journal.challenge.untitled")}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={btn}
          onClick={() => {
            const n = { ...newChallenge(), name: `${t("journal.challenge.title")} ${list.length + 1}` };
            persist([...list, n]);
            setActiveId(n.id);
          }}
        >
          <Plus className="size-3.5" aria-hidden />
          {t("journal.challenge.new")}
        </button>
      </div>
      <ErrorNote text={error} />
      <Sheet key={c.id} c={c} update={update} onError={setError} onDelete={
          list.length > 1
            ? () => {
                void askConfirm({ message: t("journal.challenge.confirmDelete").replace("{name}", c.name || t("journal.challenge.untitled")) }).then((ok) => {
                  if (ok) persist(list.filter((x) => x.id !== c.id));
                });
              }
            : undefined
        } />
    </div>
  );
}

function Sheet({ c, update, onError, onDelete }: { c: Challenge; update: (p: Partial<Challenge>) => void; onError: (e: string | null) => void; onDelete?: () => void }) {
  const rows = useMemo(() => calc(c), [c]);
  const s = useMemo(() => summary(c, rows), [c, rows]);
  const columns = c.columns ?? [];
  const [newCol, setNewCol] = useState("");
  const [count, setCount] = useState(String(c.rows.length));
  const money = (v: number) => {
    const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v < 0 ? `(${abs})` : abs;
  };
  const setRow = (i: number, patch: Partial<ChallengeRow>) => update({ rows: c.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const setting = (label: string, key: keyof Challenge, hint?: string) => (
    <label className="flex flex-col gap-0.5 text-xs" title={hint}>
      <span className="text-muted-foreground">{label}</span>
      <span className="rounded border border-border-strong bg-background">
        <NumCell value={c[key] as number | null} onChange={(v) => update({ [key]: key === "target" ? v : (v ?? 0) })} className="w-24 text-left" />
      </span>
    </label>
  );

  const exportCsv = async () => {
    onError(null);
    const head = ["#", "Starting balance", "SL pips", `Risk (${c.riskPct}%)`, "Lot size", "Lots x 2", `TP1 (${c.tp1Pips} pips)`, `TP2 (${c.tp2Pips} pips)`, "Profit", "Ending balance", "Note", ...columns.map((x) => x.name)];
    const body = rows.map((r, i) => [r.n, r.start, r.sl, r.risk, r.lots, r.half, c.rows[i].tp1, c.rows[i].tp2, r.profit, r.end, c.rows[i].note, ...columns.map((x) => c.rows[i].extra?.[x.id] ?? "")]);
    try {
      const path = await saveDialog({ defaultPath: `${c.name || "challenge"}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (path) await journalApi.saveCsv(path, toCsv([head, ...body]));
    } catch (e) {
      onError(friendlyError(e));
    }
  };

  const quick = (i: number, which: "tp1" | "tp2", kind: "win" | "loss" | "be") => {
    const r = rows[i];
    const v = kind === "win" ? (which === "tp1" ? r.tp1Win : r.tp2Win) : kind === "loss" ? -Math.round((r.risk / 2) * 100) / 100 : 0;
    setRow(i, { [which]: v, profit: null });
  };
  const qb = "rounded px-1 text-[11px] leading-5 hover:bg-background";

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-3">
        <label className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{t("journal.challenge.name")}</span>
          <input className="w-44 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" value={c.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        {setting(t("journal.challenge.start"), "start")}
        {setting(t("journal.challenge.riskPct"), "riskPct")}
        {setting(t("journal.challenge.sl"), "sl")}
        {setting(t("journal.challenge.tp1Pips"), "tp1Pips")}
        {setting(t("journal.challenge.tp2Pips"), "tp2Pips")}
        {setting(t("journal.challenge.pipValue"), "pipValue", t("journal.challenge.pipValueHint"))}
        {setting(t("journal.challenge.target"), "target")}
        <label className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{t("journal.challenge.count")}</span>
          <input className="w-20 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => {
            const n = Math.max(1, Math.min(1000, Math.round(Number(count) || 1)));
            // Keep rows already filled in; add or drop empty ones at the end.
            const kept = c.rows.slice(0, n);
            update({ rows: [...kept, ...(n > kept.length ? blankRows(n - kept.length) : [])] });
          }}
        >
          {t("journal.challenge.generate")}
        </button>
        <div className="ml-auto flex gap-2">
          <button type="button" className={btn} onClick={exportCsv}>
            <Download className="size-3.5" aria-hidden />
            {t("journal.challenge.export")}
          </button>
          {onDelete && (
            <button type="button" className={btn} onClick={onDelete}>
              <Trash2 className="size-3.5" aria-hidden />
              {t("journal.challenge.delete")}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {[
          [t("journal.challenge.balance"), money(s.balance), pnlClass(s.balance - c.start)],
          [t("journal.challenge.growth"), `${s.growthPct > 0 ? "+" : ""}${s.growthPct}%`, pnlClass(s.growthPct)],
          [t("journal.challenge.trades"), String(s.total), ""],
          [t("journal.challenge.wonLost"), `${s.won} / ${s.lost}`, ""],
          [t("journal.challenge.drawdown"), `${s.drawdownPct}%`, ""],
          [t("journal.challenge.toTarget"), s.toTarget == null ? "—" : s.toTarget <= 0 ? t("journal.challenge.reached") : money(s.toTarget), ""],
          [t("journal.challenge.projected"), money(s.projected), "text-muted-foreground"],
          [t("journal.challenge.targetAt"), s.targetAt == null ? "—" : `#${s.targetAt}`, ""],
        ].map(([label, value, cls]) => (
          <div key={label} className="rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={cn("text-lg font-semibold tabular-nums", cls)}>{value}</p>
          </div>
        ))}
      </div>

      <div className="max-h-[60vh] overflow-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={cn(th, "w-10")}>#</th>
              <th className={th}>{t("journal.challenge.colStart")}</th>
              <th className={cn(th, "w-16")}>{t("journal.challenge.colSl")}</th>
              <th className={th}>{t("journal.challenge.colRisk").replace("{pct}", String(c.riskPct))}</th>
              <th className={th}>{t("journal.challenge.colLots")}</th>
              <th className={th}>{t("journal.challenge.colHalf")}</th>
              <th className={cn(th, "min-w-36")}>{t("journal.challenge.colTp").replace("{n}", "1").replace("{pips}", String(c.tp1Pips))}</th>
              <th className={cn(th, "min-w-36")}>{t("journal.challenge.colTp").replace("{n}", "2").replace("{pips}", String(c.tp2Pips))}</th>
              <th className={th}>{t("journal.challenge.colProfit")}</th>
              <th className={th}>{t("journal.challenge.colEnd")}</th>
              <th className={cn(th, "min-w-40")}>{t("journal.challenge.colNote")}</th>
              {columns.map((col) => (
                <th key={col.id} className={cn(th, "min-w-28")}>
                  <span className="flex items-center gap-1">
                    <input aria-label={t("journal.challenge.columnName")} className="w-full bg-transparent text-xs font-semibold outline-none" value={col.name} onChange={(e) => update({ columns: columns.map((x) => (x.id === col.id ? { ...x, name: e.target.value } : x)) })} />
                    <button type="button" aria-label={t("journal.challenge.removeColumn")} onClick={() => void askConfirm({ message: t("journal.challenge.confirmColumn").replace("{name}", col.name) }).then((ok) => {
                        if (ok) update({ columns: columns.filter((x) => x.id !== col.id) });
                      })} className={cn("rounded p-0.5 hover:bg-background", focus)}>
                      <X className="size-3" />
                    </button>
                  </span>
                </th>
              ))}
              <th className={cn(th, "w-8")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const row = c.rows[i];
              return (
                <tr key={i} className="hover:bg-muted/40">
                  <td className={cn(td, "px-1.5 text-center text-xs text-muted-foreground")}>{r.n}</td>
                  <td className={cn(td, "px-1.5 text-right tabular-nums")}>{money(r.start)}</td>
                  <td className={td}>
                    <NumCell value={row.sl} placeholder={String(c.sl)} onChange={(v) => setRow(i, { sl: v })} />
                  </td>
                  <td className={cn(td, "px-1.5 text-right tabular-nums")}>{money(r.risk)}</td>
                  <td className={cn(td, "px-1.5 text-right tabular-nums")}>{r.lots.toFixed(2)}</td>
                  <td className={cn(td, "px-1.5 text-right tabular-nums")}>{r.half.toFixed(2)}</td>
                  {(["tp1", "tp2"] as const).map((k) => (
                    <td key={k} className={cn(td, row[k] != null && pnlClass(row[k] as number))}>
                      <div className="flex items-center">
                        <NumCell value={row[k]} placeholder={money(k === "tp1" ? r.tp1Win : r.tp2Win)} onChange={(v) => setRow(i, { [k]: v, profit: null })} className="flex-1" />
                        <span className="flex shrink-0 gap-0.5 pr-1 text-muted-foreground">
                          <button type="button" title={t("journal.challenge.hit")} className={cn(qb, "text-emerald-700 dark:text-emerald-400")} onClick={() => quick(i, k, "win")}>
                            ✓
                          </button>
                          <button type="button" title={t("journal.challenge.stopped")} className={cn(qb, "text-red-700 dark:text-red-400")} onClick={() => quick(i, k, "loss")}>
                            ✗
                          </button>
                          <button type="button" title={t("journal.challenge.be")} className={qb} onClick={() => quick(i, k, "be")}>
                            =
                          </button>
                        </span>
                      </div>
                    </td>
                  ))}
                  <td className={cn(td, "font-semibold", r.profit != null && pnlClass(r.profit))} title={t("journal.challenge.profitHint")}>
                    <NumCell value={row.profit ?? r.profit} placeholder={`${money(r.planned)} ${t("journal.challenge.plan")}`} onChange={(v) => setRow(i, { profit: v })} />
                  </td>
                  <td className={cn(td, "px-1.5 text-right font-semibold tabular-nums", r.projected && "font-normal italic text-muted-foreground")}>{money(r.end)}</td>
                  <td className={td}>
                    <input className={cn(cell, "text-left")} value={row.note} onChange={(e) => setRow(i, { note: e.target.value })} />
                  </td>
                  {columns.map((col) => (
                    <td key={col.id} className={td}>
                      <input className={cn(cell, "text-left")} value={row.extra?.[col.id] ?? ""} onChange={(e) => setRow(i, { extra: { ...row.extra, [col.id]: e.target.value } })} />
                    </td>
                  ))}
                  <td className={cn(td, "text-center")}>
                    <button type="button" aria-label={t("journal.challenge.removeRow")} onClick={() => void askConfirm({ message: t("journal.challenge.confirmRow").replace("{n}", String(r.n)) }).then((ok) => {
                        if (ok) update({ rows: c.rows.filter((_, j) => j !== i) });
                      })} className={cn("rounded p-0.5 text-muted-foreground hover:bg-muted", focus)}>
                      <X className="size-3" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnPrimary} onClick={() => update({ rows: [...c.rows, blankRow()] })}>
          <Plus className="size-3.5" aria-hidden />
          {t("journal.challenge.addRow")}
        </button>
        <button type="button" className={btn} onClick={() => update({ rows: [...c.rows, ...Array.from({ length: 10 }, blankRow)] })}>
          {t("journal.challenge.addRows")}
        </button>
        <form
          className="ml-4 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newCol.trim()) return;
            update({ columns: [...columns, { id: crypto.randomUUID(), name: newCol.trim() }] });
            setNewCol("");
          }}
        >
          <input className="w-40 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" placeholder={t("journal.challenge.columnPlaceholder")} value={newCol} onChange={(e) => setNewCol(e.target.value)} />
          <button type="submit" className={btn}>
            <Plus className="size-3.5" aria-hidden />
            {t("journal.challenge.addColumn")}
          </button>
        </form>
      </div>
      <p className="text-xs text-muted-foreground">{t("journal.challenge.help")}</p>
    </>
  );
}
