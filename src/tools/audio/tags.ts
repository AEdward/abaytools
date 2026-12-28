// Batch tag editor state: one row per file; edits apply to every selected row at once.

export const TAG_KEYS = ["title", "artist", "album", "album_artist", "date", "track", "genre", "comment"] as const;
export type TagKey = (typeof TAG_KEYS)[number];
export type Tags = Partial<Record<TagKey, string>>;
export type Cover = { kind: "keep" } | { kind: "remove" } | { kind: "set"; path: string };

export interface TagRow {
  path: string;
  /** As read from the file, to tell what changed. */
  original: Tags;
  tags: Tags;
  hasCover: boolean;
  coverAllowed: boolean;
  cover: Cover;
}

/** The value all `rows` share for `key`, or null when they differ. */
export function common(rows: TagRow[], key: TagKey): string | null {
  if (rows.length === 0) return "";
  const first = rows[0].tags[key] ?? "";
  return rows.every((r) => (r.tags[key] ?? "") === first) ? first : null;
}

export function setTag(rows: TagRow[], selected: Set<string>, key: TagKey, value: string): TagRow[] {
  return rows.map((r) => (selected.has(r.path) ? { ...r, tags: { ...r.tags, [key]: value } } : r));
}

/** Covers only change in files that can hold one. */
export function setCover(rows: TagRow[], selected: Set<string>, cover: Cover): TagRow[] {
  return rows.map((r) => (selected.has(r.path) && r.coverAllowed ? { ...r, cover } : r));
}

/** Numbers the selected files 1, 2, 3… in list order. */
export function numberTracks(rows: TagRow[], selected: Set<string>): TagRow[] {
  let n = 0;
  return rows.map((r) => (selected.has(r.path) ? { ...r, tags: { ...r.tags, track: String(++n) } } : r));
}

export function changed(r: TagRow): boolean {
  return r.cover.kind !== "keep" || TAG_KEYS.some((k) => (r.tags[k] ?? "").trim() !== (r.original[k] ?? ""));
}

/** What the app needs to write one file: every shown tag (empty removes it) and the cover change. */
export function toEdit(r: TagRow) {
  const tags: Record<string, string> = {};
  for (const k of TAG_KEYS) tags[k] = (r.tags[k] ?? "").trim();
  return { path: r.path, tags, cover: r.cover };
}
