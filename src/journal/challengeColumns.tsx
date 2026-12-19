// Column headings of the challenge tables: drag one (or use the arrow keys) to move it, rename and
// delete your own. Pointer events, not HTML drag and drop: the app window keeps that for files.
import { useState } from "react";
import { GripVertical, X } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Challenge, ExtraColumn } from "./challenge";
import { th } from "./challengeCells";
import { askConfirm } from "./confirm";
import { focus } from "./ui";

export interface Col {
  key: string;
  label: string;
  className?: string;
}
export const extraKey = (id: string) => `x:${id}`;

/** The chosen order; columns it doesn't know yet go after their usual neighbour. */
export function orderColumns(all: Col[], order: string[] | undefined): Col[] {
  const byKey = new Map(all.map((c) => [c.key, c]));
  const keys = (order ?? []).filter((k) => byKey.has(k));
  all.forEach((c, i) => {
    if (keys.includes(c.key)) return;
    let at = keys.length;
    for (let j = i - 1; j >= 0; j--) {
      const k = keys.indexOf(all[j].key);
      if (k >= 0) {
        at = k + 1;
        break;
      }
      if (j === 0) at = 0;
    }
    keys.splice(i === 0 ? 0 : at, 0, c.key);
  });
  return keys.map((k) => byKey.get(k)!);
}

export function moveKey(keys: string[], key: string, to: number): string[] {
  const rest = keys.filter((k) => k !== key);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, key);
  return rest;
}

export function ColumnHeads({ cols, columns, onOrder, update }: { cols: Col[]; columns: ExtraColumn[]; onOrder: (keys: string[]) => void; update: (p: Partial<Challenge>) => void }) {
  const [drag, setDrag] = useState<{ key: string; over: string } | null>(null);
  const keys = cols.map((c) => c.key);
  const columnAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest("[data-col]") as HTMLElement | null)?.dataset.col;

  return (
    <>
      {cols.map((col, i) => {
        const own = columns.find((x) => extraKey(x.id) === col.key);
        return (
          <th key={col.key} data-col={col.key} className={cn(th, col.className, drag?.key === col.key && "opacity-50", drag && drag.over === col.key && drag.key !== col.key && "bg-primary-tint")}>
            <span className="flex items-center gap-0.5">
              <button
                type="button"
                aria-label={t("journal.challenge.moveColumn").replace("{name}", col.label)}
                title={t("journal.challenge.moveColumn").replace("{name}", col.label)}
                className={cn("shrink-0 cursor-grab touch-none rounded text-muted-foreground hover:bg-background", focus)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                  e.preventDefault();
                  onOrder(moveKey(keys, col.key, i + (e.key === "ArrowLeft" ? -1 : 1)));
                }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDrag({ key: col.key, over: col.key });
                }}
                onPointerMove={(e) => {
                  const over = drag && columnAt(e.clientX, e.clientY);
                  if (drag && over && over !== drag.over) setDrag({ ...drag, over });
                }}
                onPointerUp={() => {
                  if (drag && drag.over !== drag.key) onOrder(moveKey(keys, drag.key, keys.indexOf(drag.over)));
                  setDrag(null);
                }}
                onPointerCancel={() => setDrag(null)}
              >
                <GripVertical className="size-3" aria-hidden />
              </button>
              {own ? (
                <>
                  <input
                    aria-label={t("journal.challenge.columnName")}
                    className="w-full min-w-16 bg-transparent text-xs font-semibold outline-none"
                    value={own.name}
                    onChange={(e) => update({ columns: columns.map((x) => (x.id === own.id ? { ...x, name: e.target.value } : x)) })}
                  />
                  <button
                    type="button"
                    aria-label={t("journal.challenge.removeColumn")}
                    title={t("journal.challenge.removeColumn")}
                    className={cn("shrink-0 rounded p-0.5 hover:bg-background", focus)}
                    onClick={() =>
                      void askConfirm({ message: t("journal.challenge.confirmColumn").replace("{name}", own.name) }).then((ok) => {
                        if (ok) update({ columns: columns.filter((x) => x.id !== own.id) });
                      })
                    }
                  >
                    <X className="size-3" />
                  </button>
                </>
              ) : (
                <span className="flex-1 text-center">{col.label}</span>
              )}
            </span>
          </th>
        );
      })}
    </>
  );
}
