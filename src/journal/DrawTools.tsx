// Drawing tools for the charts: horizontal line, trend line, Fibonacci. Click the chart once
// (line) or twice (trend / Fibonacci). Drawings are saved per symbol in the journal database.
import { useEffect, useState } from "react";
import { Minus, Slash, Trash2, TrendingUp } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import type { Drawing } from "./LwChart";
import { focus } from "./ui";

export type Tool = "none" | Drawing["kind"];

const keyFor = (symbol: string) => `ui.drawings_${symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`.slice(0, 64);

/** Drawings for a symbol, a tool picker, and a click handler for LwChart's onPick. */
export function useDrawings(symbol: string) {
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [tool, setTool] = useState<Tool>("none");
  const [first, setFirst] = useState<{ t: number; p: number } | null>(null);

  useEffect(() => {
    let alive = true;
    journalApi.getValue(keyFor(symbol)).then(
      (raw) => {
        if (!alive) return;
        try {
          const v = raw ? JSON.parse(raw) : [];
          setDrawings(Array.isArray(v) ? v : []);
        } catch {
          setDrawings([]);
        }
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [symbol]);

  const save = (next: Drawing[]) => {
    setDrawings(next);
    journalApi.setValue(keyFor(symbol), JSON.stringify(next)).catch(() => {});
  };

  /** Returns true when the click was used for drawing. */
  const click = (price: number, time: number | null): boolean => {
    if (tool === "none" || time == null) return false;
    const pt = { t: time, p: price };
    if (tool === "hline") {
      save([...drawings, { id: crypto.randomUUID(), kind: "hline", a: pt }]);
      setTool("none");
    } else if (!first) {
      setFirst(pt);
    } else {
      save([...drawings, { id: crypto.randomUUID(), kind: tool, a: first, b: pt }]);
      setFirst(null);
      setTool("none");
    }
    return true;
  };

  const pick = (v: Tool) => {
    setTool(v);
    setFirst(null);
  };

  return { drawings, tool, pick, click, waiting: !!first, clear: () => save([]), undo: () => save(drawings.slice(0, -1)) };
}

export function DrawToolbar({ d }: { d: ReturnType<typeof useDrawings> }) {
  const tools: { v: Tool; icon: typeof Minus; label: string }[] = [
    { v: "hline", icon: Minus, label: t("journal.draw.hline") },
    { v: "trend", icon: TrendingUp, label: t("journal.draw.trend") },
    { v: "fib", icon: Slash, label: t("journal.draw.fib") },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <span className="text-muted-foreground">{t("journal.draw.title")}</span>
      {tools.map(({ v, icon: Icon, label }) => (
        <button key={v} type="button" aria-pressed={d.tool === v} title={label} onClick={() => d.pick(d.tool === v ? "none" : v)} className={cn("flex items-center gap-1 rounded px-2 py-1", d.tool === v ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
          <Icon className="size-3.5" aria-hidden />
          {label}
        </button>
      ))}
      <button type="button" onClick={d.undo} disabled={!d.drawings.length} className={cn("rounded px-2 py-1 hover:bg-muted disabled:opacity-50", focus)}>
        {t("journal.draw.undo")}
      </button>
      <button type="button" onClick={d.clear} disabled={!d.drawings.length} aria-label={t("journal.draw.clear")} className={cn("rounded p-1 hover:bg-muted disabled:opacity-50", focus)}>
        <Trash2 className="size-3.5" />
      </button>
      {d.tool !== "none" && <span className="text-muted-foreground">{d.waiting ? t("journal.draw.second") : t("journal.draw.first")}</span>}
    </div>
  );
}
