// Sheets: blank spreadsheets inside the journal (like Excel): tabs, a formula bar, cells with
// text, numbers or formulas (=A1*B1, =SUM(B2:B20)...). Click a cell and type; Enter goes down,
// Tab goes right, arrows move, Delete clears. Saved in the journal database.
import { useEffect, useMemo, useRef, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { cellId, colName, display, evaluate, type Grid } from "./formula";
import { toCsv } from "./reports";
import { ErrorNote, btn, focus } from "./ui";

interface Sheet {
  id: string;
  name: string;
  rows: number;
  cols: number;
  cells: Grid;
}
const KEY = "ui.sheets";
const newSheet = (n: number): Sheet => ({ id: crypto.randomUUID(), name: `Sheet ${n}`, rows: 50, cols: 12, cells: {} });

export default function SheetsPage() {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    journalApi.getValue(KEY).then(
      (raw) => {
        let v: Sheet[];
        try {
          v = raw ? JSON.parse(raw) : [];
        } catch {
          v = [];
        }
        if (!Array.isArray(v) || !v.length) v = [newSheet(1)];
        setSheets(v);
        setActiveId(v[0].id);
      },
      (e) => setError(friendlyError(e)),
    );
  }, []);

  const persist = (next: Sheet[]) => {
    setSheets(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => journalApi.setValue(KEY, JSON.stringify(next)).catch((e) => setError(friendlyError(e))), 500);
  };

  if (!sheets) return <div className="p-6"><ErrorNote text={error} /></div>;
  const sheet = sheets.find((s) => s.id === activeId) ?? sheets[0];
  const update = (patch: Partial<Sheet>) => persist(sheets.map((s) => (s.id === sheet.id ? { ...s, ...patch } : s)));

  return (
    <div className="flex h-full flex-col gap-3 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{t("journal.sheets.title")}</h1>
        <div role="tablist" className="flex flex-wrap gap-1">
          {sheets.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={s.id === sheet.id} onClick={() => setActiveId(s.id)} className={cn("rounded-md px-3 py-1.5 text-sm", s.id === sheet.id ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {s.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={btn}
          onClick={() => {
            const s = newSheet(sheets.length + 1);
            persist([...sheets, s]);
            setActiveId(s.id);
          }}
        >
          <Plus className="size-3.5" aria-hidden />
          {t("journal.sheets.new")}
        </button>
      </div>
      <ErrorNote text={error} />
      <SheetView key={sheet.id} sheet={sheet} update={update} onError={setError} onDelete={sheets.length > 1 ? () => persist(sheets.filter((s) => s.id !== sheet.id)) : undefined} />
    </div>
  );
}

function SheetView({ sheet, update, onError, onDelete }: { sheet: Sheet; update: (p: Partial<Sheet>) => void; onError: (e: string | null) => void; onDelete?: () => void }) {
  const [sel, setSel] = useState({ c: 0, r: 0 });
  const [editing, setEditing] = useState<string | null>(null);
  const values = useMemo(() => evaluate(sheet.cells), [sheet.cells]);
  const gridRef = useRef<HTMLDivElement>(null);
  const id = cellId(sel.c, sel.r);
  const raw = sheet.cells[id] ?? "";

  const setCell = (key: string, text: string) => {
    const cells = { ...sheet.cells };
    if (text === "") delete cells[key];
    else cells[key] = text;
    update({ cells });
  };
  const move = (dc: number, dr: number) => setSel((s) => ({ c: Math.max(0, Math.min(sheet.cols - 1, s.c + dc)), r: Math.max(0, Math.min(sheet.rows - 1, s.r + dr)) }));
  const commit = (dc = 0, dr = 0) => {
    if (editing != null) setCell(id, editing);
    setEditing(null);
    move(dc, dr);
    gridRef.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (editing != null) return;
    const k = e.key;
    if (k === "ArrowDown") move(0, 1);
    else if (k === "ArrowUp") move(0, -1);
    else if (k === "ArrowRight" || k === "Tab") move(e.shiftKey ? -1 : 1, 0);
    else if (k === "ArrowLeft") move(-1, 0);
    else if (k === "Enter" || k === "F2") setEditing(raw);
    else if (k === "Delete" || k === "Backspace") setCell(id, "");
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey) setEditing(k);
    else return;
    e.preventDefault();
  };

  const exportCsv = async () => {
    onError(null);
    const rows = Array.from({ length: sheet.rows }, (_, r) => Array.from({ length: sheet.cols }, (_, c) => display(values[cellId(c, r)])));
    while (rows.length && rows[rows.length - 1].every((v) => v === "")) rows.pop();
    try {
      const path = await saveDialog({ defaultPath: `${sheet.name}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (path) await journalApi.saveCsv(path, toCsv(rows));
    } catch (err) {
      onError(friendlyError(err));
    }
  };

  const shown = values[id];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label={t("journal.sheets.name")} className="w-40 rounded border border-border-strong bg-background px-2 py-1 text-sm" value={sheet.name} onChange={(e) => update({ name: e.target.value })} />
        <button type="button" className={btn} onClick={() => update({ rows: sheet.rows + 10 })}>
          <Plus className="size-3.5" aria-hidden />
          {t("journal.sheets.addRows")}
        </button>
        <button type="button" className={btn} onClick={() => update({ cols: sheet.cols + 1 })}>
          <Plus className="size-3.5" aria-hidden />
          {t("journal.sheets.addColumn")}
        </button>
        <button type="button" className={btn} onClick={exportCsv}>
          <Download className="size-3.5" aria-hidden />
          {t("journal.sheets.export")}
        </button>
        {onDelete && (
          <button type="button" className={btn} onClick={onDelete}>
            <Trash2 className="size-3.5" aria-hidden />
            {t("journal.sheets.delete")}
          </button>
        )}
      </div>

      {/* Formula bar */}
      <div className="flex items-center gap-2 rounded-md border border-border px-2 py-1 font-mono text-sm">
        <span className="w-12 font-semibold text-muted-foreground">{id}</span>
        <span className="text-muted-foreground">fx</span>
        <input
          aria-label={t("journal.sheets.formula")}
          className="flex-1 bg-transparent outline-none"
          value={editing ?? raw}
          onFocus={() => editing == null && setEditing(raw)}
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit(0, 1);
            if (e.key === "Escape") {
              setEditing(null);
              gridRef.current?.focus();
            }
          }}
          onBlur={() => editing != null && commit()}
        />
        {raw.startsWith("=") && <span className="text-xs text-muted-foreground">= {display(shown)}</span>}
      </div>

      <div ref={gridRef} tabIndex={0} onKeyDown={onKey} className={cn("min-h-0 flex-1 overflow-auto rounded-lg border border-border", focus)}>
        <table className="border-collapse text-sm">
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 w-10 border border-border bg-muted" />
              {Array.from({ length: sheet.cols }, (_, c) => (
                <th key={c} className={cn("sticky top-0 z-10 w-28 min-w-28 border border-border bg-muted px-1 py-0.5 text-xs font-semibold", c === sel.c && "bg-primary-tint text-primary")}>
                  {colName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: sheet.rows }, (_, r) => (
              <tr key={r}>
                <th className={cn("sticky left-0 z-10 border border-border bg-muted px-1 text-xs font-semibold", r === sel.r && "bg-primary-tint text-primary")}>{r + 1}</th>
                {Array.from({ length: sheet.cols }, (_, c) => {
                  const key = cellId(c, r);
                  const v = values[key];
                  const selected = c === sel.c && r === sel.r;
                  const isErr = typeof v === "string" && v.startsWith("#");
                  return (
                    <td
                      key={c}
                      onMouseDown={() => {
                        if (editing != null && !selected) commit();
                        setSel({ c, r });
                      }}
                      onDoubleClick={() => setEditing(sheet.cells[key] ?? "")}
                      className={cn("h-7 w-28 min-w-28 max-w-28 truncate border border-border px-1", typeof v === "number" ? "text-right tabular-nums" : "text-left", isErr && "text-red-600", selected && "outline outline-2 -outline-offset-2 outline-primary")}
                    >
                      {selected && editing != null ? (
                        <input
                          autoFocus
                          className="w-full bg-transparent outline-none"
                          value={editing}
                          onChange={(e) => setEditing(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commit(0, 1);
                            } else if (e.key === "Tab") {
                              e.preventDefault();
                              commit(e.shiftKey ? -1 : 1, 0);
                            } else if (e.key === "Escape") {
                              setEditing(null);
                              gridRef.current?.focus();
                            }
                          }}
                          onBlur={() => commit()}
                        />
                      ) : (
                        display(v)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t("journal.sheets.help")}</p>
    </>
  );
}
