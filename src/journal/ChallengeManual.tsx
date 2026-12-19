// The challenge table typed by hand. The row being typed in stays open until the user leaves it;
// a complete row is locked, and Edit asks before opening it again.
import { Fragment, useState, type ReactElement } from "react";
import { Pencil, X } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { r2, rowDone, targets, type Challenge, type ChallengeRow, type RowCalc } from "./challenge";
import { NumCell, cell, doneRow, numTd, sheetMoney as money, td, th } from "./challengeCells";
import { ColumnHeads, extraKey, orderColumns, type Col } from "./challengeColumns";
import { askConfirm } from "./confirm";
import { btn, focus, pnlClass } from "./ui";

/** The lots and TP columns both tables share. */
export function planColumns(c: Challenge): Col[] {
  return [
    { key: "risk", label: t("journal.challenge.colRisk").replace("{pct}", String(c.riskPct)) },
    { key: "lots", label: t("journal.challenge.colLots") },
    ...(c.positions > 1 ? [{ key: "each", label: t("journal.challenge.colEach").replace("{n}", String(c.positions)) }] : []),
  ];
}
export const tpColumns = (c: Challenge): Col[] =>
  targets(c).map((pips, i) => ({
    key: `tp${i}`,
    label: t(c.positions === 1 ? "journal.challenge.colTpOne" : "journal.challenge.colTp").replace("{n}", String(i + 1)).replace("{pips}", String(pips)),
    className: "min-w-28",
  }));
export const ownColumns = (c: Challenge): Col[] => (c.columns ?? []).map((x) => ({ key: extraKey(x.id), label: x.name, className: "min-w-28" }));

/** Lots per position; 0.00 means the lot can't be split that far. */
export function EachLots({ c, r }: { c: Challenge; r: RowCalc }) {
  const small = r.each <= 0;
  return (
    <span className={cn(small && "text-amber-700 dark:text-amber-400")} title={small ? t("journal.challenge.tooSmall").replace("{n}", String(c.positions)) : undefined}>
      {r.each.toFixed(2)}
    </span>
  );
}

export function ManualTable({ c, rows, update }: { c: Challenge; rows: RowCalc[]; update: (p: Partial<Challenge>) => void }) {
  const [editing, setEditing] = useState<number | null>(null);
  const columns = c.columns ?? [];
  const cols = orderColumns(
    [
      { key: "start", label: t("journal.challenge.colStart") },
      { key: "sl", label: t("journal.challenge.colSl"), className: "w-16" },
      ...planColumns(c),
      ...tpColumns(c),
      { key: "profit", label: t("journal.challenge.colProfit"), className: "min-w-28" },
      { key: "end", label: t("journal.challenge.colEnd") },
      { key: "note", label: t("journal.challenge.colNote"), className: "min-w-40" },
      ...ownColumns(c),
    ],
    c.order,
  );
  const setRow = (i: number, patch: Partial<ChallengeRow>) => update({ rows: c.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const setTp = (i: number, k: number, v: number | null) => setRow(i, { tps: Array.from({ length: Math.max(c.rows[i].tps.length, k + 1) }, (_, j) => (j === k ? v : (c.rows[i].tps[j] ?? null))), profit: null });
  const unlock = async (i: number) => {
    const ok = await askConfirm({ title: t("journal.challenge.unlockTitle").replace("{n}", String(i + 1)), message: t("journal.challenge.unlock"), confirmLabel: t("journal.common.edit"), danger: false });
    if (ok) setEditing(i);
  };
  const remove = async (i: number) => {
    if (!(await askConfirm({ message: t("journal.challenge.confirmRow").replace("{n}", String(i + 1)) }))) return;
    setEditing(null);
    update({ rows: c.rows.filter((_, j) => j !== i) });
  };
  const qb = "rounded px-1 text-[11px] leading-5 hover:bg-background";

  return (
    <div className="max-h-[60vh] overflow-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className={cn(th, "w-10")}>#</th>
            <ColumnHeads cols={cols} columns={columns} update={update} onOrder={(order) => update({ order })} />
            <th className={cn(th, "w-16")}>
              <span className="sr-only">{t("journal.common.edit")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const row = c.rows[i];
            const locked = rowDone(row, c.positions) && editing !== i;
            const cells: Record<string, ReactElement> = {
              start: <td className={numTd}>{money(r.start)}</td>,
              risk: <td className={numTd}>{money(r.risk)}</td>,
              lots: <td className={numTd}>{r.lots.toFixed(2)}</td>,
              each: (
                <td className={numTd}>
                  <EachLots c={c} r={r} />
                </td>
              ),
              end: <td className={cn(numTd, r.projected ? "italic text-muted-foreground" : "font-semibold")}>{money(r.end)}</td>,
              sl: locked ? (
                <td className={numTd}>{r.sl}</td>
              ) : (
                <td className={td}>
                  <NumCell label={t("journal.challenge.colSl")} value={row.sl} placeholder={String(c.sl)} onChange={(v) => setRow(i, { sl: v })} />
                </td>
              ),
              profit: locked ? (
                <td className={cn(numTd, "font-semibold", pnlClass(r.used))}>{money(r.used)}</td>
              ) : (
                <td className={cn(td, "font-semibold", r.profit != null && pnlClass(r.profit))} title={t("journal.challenge.profitHint")}>
                  <NumCell label={t("journal.challenge.colProfit")} value={row.profit ?? r.profit} placeholder={`${money(r.planned)} ${t("journal.challenge.plan")}`} onChange={(v) => setRow(i, { profit: v })} />
                </td>
              ),
              note: locked ? (
                <td className={cn(td, "px-1.5")}>{row.note}</td>
              ) : (
                <td className={td}>
                  <input aria-label={t("journal.challenge.colNote")} className={cn(cell, "text-left")} value={row.note} onChange={(e) => setRow(i, { note: e.target.value })} />
                </td>
              ),
            };
            r.wins.forEach((win, k) => {
              const v = row.tps[k] ?? null;
              cells[`tp${k}`] = locked ? (
                <td className={cn(numTd, v != null && pnlClass(v))}>{v == null ? "—" : money(v)}</td>
              ) : (
                <td className={cn(td, v != null && pnlClass(v))}>
                  <div className="flex items-center">
                    <NumCell label={`TP${k + 1}`} value={v} placeholder={money(win)} onChange={(x) => setTp(i, k, x)} className="flex-1" />
                    <span className="flex shrink-0 gap-0.5 pr-1 text-muted-foreground">
                      <button type="button" title={t("journal.challenge.hit")} className={cn(qb, "text-emerald-700 dark:text-emerald-400")} onClick={() => setTp(i, k, win)}>
                        ✓
                      </button>
                      <button type="button" title={t("journal.challenge.stopped")} className={cn(qb, "text-red-700 dark:text-red-400")} onClick={() => setTp(i, k, -r2(r.each * r.sl * c.pipValue))}>
                        ✗
                      </button>
                      <button type="button" title={t("journal.challenge.be")} className={qb} onClick={() => setTp(i, k, 0)}>
                        =
                      </button>
                    </span>
                  </div>
                </td>
              );
            });
            for (const x of columns)
              cells[extraKey(x.id)] = locked ? (
                <td className={cn(td, "px-1.5")}>{row.extra?.[x.id]}</td>
              ) : (
                <td className={td}>
                  <input aria-label={x.name} className={cn(cell, "text-left")} value={row.extra?.[x.id] ?? ""} onChange={(e) => setRow(i, { extra: { ...row.extra, [x.id]: e.target.value } })} />
                </td>
              );
            return (
              <tr
                key={i}
                className={locked ? doneRow : "hover:bg-muted/40"}
                onFocus={() => !locked && setEditing(i)}
                onBlur={(e) => {
                  if (!locked && !e.currentTarget.contains(e.relatedTarget)) setEditing(null);
                }}
              >
                <td className={cn(td, "px-1.5 text-center text-xs text-muted-foreground")}>{r.n}</td>
                {cols.map((col) => (
                  <Fragment key={col.key}>{cells[col.key]}</Fragment>
                ))}
                <td className={cn(td, "whitespace-nowrap px-1 text-center")}>
                  {locked ? (
                    <button type="button" className={cn(btn, "px-2 py-0.5 text-xs")} onClick={() => void unlock(i)}>
                      <Pencil className="size-3" aria-hidden />
                      {t("journal.common.edit")}
                    </button>
                  ) : (
                    <button type="button" aria-label={t("journal.challenge.removeRow")} onClick={() => void remove(i)} className={cn("rounded p-0.5 text-muted-foreground hover:bg-muted", focus)}>
                      <X className="size-3" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
