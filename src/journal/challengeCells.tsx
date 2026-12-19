// Spreadsheet cells shared by the challenge tables.
import { useState } from "react";
import { cn } from "@/lib/utils";
import { focus } from "./ui";

export const cell = cn("w-full min-w-0 bg-transparent px-1.5 py-1 text-right tabular-nums outline-none focus:bg-primary-tint/60", focus);
export const th = "sticky top-0 z-10 border border-border bg-muted px-1.5 py-1 text-xs font-semibold";
export const td = "border border-border p-0";
export const numTd = cn(td, "px-1.5 text-right tabular-nums");
/** Completed rows stand out from planned ones; they are locked until Edit. */
export const doneRow = "bg-primary-tint/50";

export const num = (s: string): number | null => {
  const v = s.trim().replace(/,/g, "");
  if (!v) return null;
  const n = Number(v.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(n) ? n : null;
};

/** Spreadsheet money: losses in brackets. */
export const sheetMoney = (v: number) => {
  const abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `(${abs})` : abs;
};

/** A number cell: the table updates as you type; half-typed text ("-", "1.") stays until valid. */
export function NumCell({ value, onChange, placeholder, className, label }: { value: number | null; onChange: (v: number | null) => void; placeholder?: string; className?: string; label?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      className={cn(cell, className)}
      inputMode="decimal"
      aria-label={label}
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
