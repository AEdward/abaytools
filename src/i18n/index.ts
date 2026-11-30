import en from "./en.json";

type Dict = { [k: string]: string | Dict };

/** Minimal dotted-key lookup. Amharic (am.json) plugs in here later. */
export function t(key: string): string {
  const v = key.split(".").reduce<string | Dict | undefined>(
    (node, part) => (node && typeof node === "object" ? node[part] : undefined),
    en as Dict,
  );
  return typeof v === "string" ? v : key;
}
