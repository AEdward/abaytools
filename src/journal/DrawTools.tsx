// Drawing tools for the charts: line, ray, trend, rectangle (zone), Fibonacci, text and a
// risk/reward set (entry, stop, target). Click the chart once per point. Drawings are saved per
// symbol in the journal database.
import { useEffect, useState } from "react";
import { ArrowRight, BoxSelect, Crosshair, Minus, Slash, Trash2, TrendingUp, Type } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { DRAW_POINTS, type DrawKind, type Drawing } from "./LwChart";
import { focus, input } from "./ui";

export type Tool = "none" | DrawKind;

const keyFor = (symbol: string) => `ui.drawings_${symbol.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`.slice(0, 64);

/** Drawings for a symbol, a tool picker, and a click handler for LwChart's onPick. */
export function useDrawings(symbol: string) {
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [tool, setTool] = useState<Tool>("none");
  const [pts, setPts] = useState<{ t: number; p: number }[]>([]);
  const [text, setText] = useState("");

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
    const next = [...pts, { t: time, p: price }];
    if (next.length < DRAW_POINTS[tool]) {
      setPts(next);
      return true;
    }
    save([...drawings, { id: crypto.randomUUID(), kind: tool, pts: next, text: tool === "text" ? text.trim() || "Note" : undefined }]);
    setPts([]);
    setTool("none");
    return true;
  };

  const pick = (v: Tool) => {
    setTool(v);
    setPts([]);
  };

  return { drawings, tool, pick, click, step: pts.length, text, setText, clear: () => save([]), undo: () => save(drawings.slice(0, -1)) };
}

const TOOLS: { v: DrawKind; icon: typeof Minus }[] = [
  { v: "hline", icon: Minus },
  { v: "ray", icon: ArrowRight },
  { v: "trend", icon: TrendingUp },
  { v: "rect", icon: BoxSelect },
  { v: "fib", icon: Slash },
  { v: "text", icon: Type },
  { v: "rr", icon: Crosshair },
];

export function DrawToolbar({ d }: { d: ReturnType<typeof useDrawings> }) {
  const need = d.tool === "none" ? 0 : DRAW_POINTS[d.tool];
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs">
      <span className="text-muted-foreground">{t("journal.draw.title")}</span>
      {TOOLS.map(({ v, icon: Icon }) => (
        <button key={v} type="button" aria-pressed={d.tool === v} title={t(`journal.draw.${v}`)} onClick={() => d.pick(d.tool === v ? "none" : v)} className={cn("flex items-center gap-1 rounded px-2 py-1", d.tool === v ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
          <Icon className="size-3.5" aria-hidden />
          {t(`journal.draw.${v}`)}
        </button>
      ))}
      {d.tool === "text" && <input aria-label={t("journal.draw.textLabel")} placeholder={t("journal.draw.textLabel")} className={cn(input, "w-36 py-0.5 text-xs")} value={d.text} onChange={(e) => d.setText(e.target.value)} />}
      <button type="button" onClick={d.undo} disabled={!d.drawings.length} className={cn("rounded px-2 py-1 hover:bg-muted disabled:opacity-50", focus)}>
        {t("journal.draw.undo")}
      </button>
      <button type="button" onClick={d.clear} disabled={!d.drawings.length} aria-label={t("journal.draw.clear")} className={cn("rounded p-1 hover:bg-muted disabled:opacity-50", focus)}>
        <Trash2 className="size-3.5" />
      </button>
      {need > 0 && (
        <span className="text-muted-foreground">
          {d.tool === "rr" ? t(`journal.draw.rrSteps.${d.step}`) : t("journal.draw.clickN").replace("{n}", String(d.step + 1)).replace("{of}", String(need))}
        </span>
      )}
    </div>
  );
}
