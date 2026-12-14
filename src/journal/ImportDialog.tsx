import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { FileUp } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Account, type CsvMapping, type DateOrder, type ImportPreview, type ImportResult } from "./api";
import { OFFSETS, offsetLabel, zoneOffsetMin } from "./format";
import { useJournal, useZone } from "./store";
import { ErrorNote, Field, btn, btnPrimary, input } from "./ui";

type FieldKey = Exclude<keyof CsvMapping, "dateOrder">;
const REQUIRED: FieldKey[] = ["symbol", "side", "openTime", "entry", "volume", "profit"];
const OPTIONAL: FieldKey[] = ["closeTime", "exit", "stop", "target", "commission", "swap", "fees", "ticket"];

/** Import an MT4 statement or a CSV into one account (spec F-1.4, F-1.5). */
export function ImportPanel({ account, onDone }: { account: Account; onDone: () => void }) {
  const zone = useZone();
  const bump = useJournal((s) => s.bump);
  const [path, setPath] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [offset, setOffset] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);

  const pick = async () => {
    setError(null);
    setResult(null);
    const file = await open({ multiple: false, directory: false, filters: [{ name: t("journal.import.filter"), extensions: ["htm", "html", "csv", "txt"] }] });
    if (typeof file !== "string") return;
    setBusy(true);
    try {
      const p = await journalApi.importPreview(file);
      setPath(file);
      setPreview(p);
      if (p.kind === "csv") {
        setMapping(p.mapping);
        setOffset(zoneOffsetMin(zone));
      } else {
        setOffset(account.serverOffsetMin ?? 0);
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const run = async () => {
    if (!path || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const r = await journalApi.importFile(account.id, path, preview.kind === "csv" ? mapping : null, offset);
      setResult(r);
      bump();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const missing = preview?.kind === "csv" && mapping ? REQUIRED.filter((k) => mapping[k] == null) : [];

  if (result) {
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p role="status" className="font-medium text-emerald-700 dark:text-emerald-400">
          {t("journal.import.done").replace("{added}", String(result.added)).replace("{dupes}", String(result.skippedDuplicates))}
        </p>
        {result.problems.length > 0 && (
          <details className="rounded-md border border-border p-2">
            <summary className="cursor-pointer">{t("journal.import.problems").replace("{n}", String(result.problems.length))}</summary>
            <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
              {result.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          </details>
        )}
        <div className="flex justify-end">
          <button type="button" className={btnPrimary} onClick={onDone}>
            {t("journal.common.close")}
          </button>
        </div>
      </div>
    );
  }

  const offsetPicker = (label: string, hint: string) => (
    <Field label={label} hint={hint}>
      <select className={input} value={offset} onChange={(e) => setOffset(Number(e.target.value))}>
        {OFFSETS.map((m) => (
          <option key={m} value={m}>
            {offsetLabel(m)}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-muted-foreground">{t("journal.import.intro")}</p>
      <div className="flex items-center gap-3">
        <button type="button" className={btn} onClick={pick} disabled={busy}>
          <FileUp className="size-4" aria-hidden />
          {path ? t("journal.import.another") : t("journal.import.pick")}
        </button>
        {path && <span className="truncate text-xs text-muted-foreground">{path}</span>}
      </div>

      {preview?.kind === "mt4" && (
        <>
          <p>
            {t("journal.import.mt4Found")
              .replace("{n}", String(preview.trades))
              .replace("{first}", preview.first?.slice(0, 10) ?? "")
              .replace("{last}", preview.last?.slice(0, 10) ?? "")}
          </p>
          {offsetPicker(t("journal.mt5.offset"), t("journal.import.mt4OffsetHint"))}
        </>
      )}

      {preview?.kind === "csv" && mapping && (
        <>
          <p>
            {t("journal.import.csvFound").replace("{n}", String(preview.rows))}
            {preview.saved && ` ${t("journal.import.savedMapping")}`}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[...REQUIRED, ...OPTIONAL].map((k) => (
              <Field key={k} label={`${t(`journal.import.fields.${k}`)}${REQUIRED.includes(k) ? " *" : ""}`}>
                <select
                  className={cn(input, REQUIRED.includes(k) && mapping[k] == null && "border-red-500")}
                  value={mapping[k] ?? ""}
                  onChange={(e) => setMapping({ ...mapping, [k]: e.target.value === "" ? null : Number(e.target.value) })}
                >
                  <option value="">{t("journal.import.none")}</option>
                  {preview.headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `#${i + 1}`}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
            <Field label={t("journal.import.dateOrder")}>
              <select className={input} value={mapping.dateOrder} onChange={(e) => setMapping({ ...mapping, dateOrder: e.target.value as DateOrder })}>
                {(["auto", "dmy", "mdy"] as DateOrder[]).map((o) => (
                  <option key={o} value={o}>
                    {t(`journal.import.dateOrders.${o}`)}
                  </option>
                ))}
              </select>
            </Field>
            {offsetPicker(t("journal.import.fileTime"), t("journal.import.fileTimeHint"))}
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <caption className="sr-only">{t("journal.import.sample")}</caption>
              <thead className="bg-muted text-left">
                <tr>
                  {preview.headers.map((h, i) => (
                    <th key={i} scope="col" className="whitespace-nowrap px-2 py-1 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((r, i) => (
                  <tr key={i} className="border-t border-border">
                    {preview.headers.map((_, j) => (
                      <td key={j} className="whitespace-nowrap px-2 py-1">
                        {r[j] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && <p className="text-xs text-red-700 dark:text-red-400">{t("journal.import.missing").replace("{fields}", missing.map((k) => t(`journal.import.fields.${k}`)).join(", "))}</p>}
        </>
      )}

      <ErrorNote text={error} />
      <div className="flex justify-end gap-2">
        <button type="button" className={btn} onClick={onDone}>
          {t("journal.common.cancel")}
        </button>
        <button type="button" className={btnPrimary} onClick={run} disabled={!preview || busy || missing.length > 0}>
          {busy && preview ? t("journal.import.importing") : t("journal.import.run")}
        </button>
      </div>
    </div>
  );
}
