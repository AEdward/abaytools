// The app's own confirm and text-input dialogs (the browser's confirm() / prompt() don't wait in
// the app window, so an action could run before the answer). Usage:
//   if (await askConfirm({ message: "Delete this?" })) remove();
//   const name = await askText({ title: "Save filter", label: "Name" });
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { Dialog, btn, btnPrimary, input } from "./ui";

interface Ask {
  kind: "confirm" | "text";
  title: string;
  message?: string;
  label?: string;
  initial?: string;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (v: boolean | string | null) => void;
}

const useAsk = create<{ ask: Ask | null; set: (a: Ask | null) => void }>((set) => ({ ask: null, set: (ask) => set({ ask }) }));

export function askConfirm(o: { title?: string; message: string; confirmLabel?: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    useAsk.getState().ask?.resolve(false); // only one at a time
    useAsk.getState().set({ kind: "confirm", title: o.title ?? t("journal.confirm.title"), message: o.message, confirmLabel: o.confirmLabel, danger: o.danger ?? true, resolve: (v) => resolve(v === true) });
  });
}

export function askText(o: { title: string; label: string; initial?: string; confirmLabel?: string }): Promise<string | null> {
  return new Promise((resolve) => {
    useAsk.getState().ask?.resolve(null);
    useAsk.getState().set({ kind: "text", title: o.title, label: o.label, initial: o.initial, confirmLabel: o.confirmLabel, resolve: (v) => resolve(typeof v === "string" ? v : null) });
  });
}

/** Mount once in the app shell. */
export function ConfirmHost() {
  const ask = useAsk((s) => s.ask);
  const setAsk = useAsk((s) => s.set);
  const [text, setText] = useState("");
  const okRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!ask) return;
    // Focus the main button so Enter answers; Escape closes as "Cancel".
    const id = window.setTimeout(() => ask.kind === "confirm" && okRef.current?.focus(), 0);
    return () => window.clearTimeout(id);
  }, [ask]);

  const close = (v: boolean | string | null) => {
    ask?.resolve(v);
    setAsk(null);
  };
  const okClass = cn(btnPrimary, ask?.danger && "bg-red-600 hover:bg-red-700");

  return (
    <Dialog open={!!ask} title={ask?.title ?? ""} onClose={() => close(ask?.kind === "text" ? null : false)}>
      {ask?.kind === "confirm" && (
        <div className="flex flex-col gap-5">
          <p className="text-sm">{ask.message}</p>
          <div className="flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => close(false)}>
              {t("journal.common.cancel")}
            </button>
            <button ref={okRef} type="button" className={okClass} onClick={() => close(true)}>
              {ask.confirmLabel ?? t("journal.common.delete")}
            </button>
          </div>
        </div>
      )}
      {ask?.kind === "text" && (
        <form
          key={ask.title + (ask.initial ?? "")}
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) close(text.trim());
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            {ask.label}
            <TextField initial={ask.initial ?? ""} onChange={setText} />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className={btn} onClick={() => close(null)}>
              {t("journal.common.cancel")}
            </button>
            <button type="submit" className={btnPrimary}>
              {ask.confirmLabel ?? t("journal.common.save")}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function TextField({ initial, onChange }: { initial: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(initial);
  useEffect(() => onChange(initial), [initial, onChange]);
  return (
    <input
      autoFocus
      className={input}
      value={v}
      onChange={(e) => {
        setV(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}
