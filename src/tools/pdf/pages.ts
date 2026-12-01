// Page editor state: every source page, in display order, with rotation and a deleted flag.
import type { PageEdit } from "./options";

export interface EditorPage {
  /** 1-based page number in the source PDF. */
  page: number;
  rotate: 0 | 90 | 180 | 270;
  deleted: boolean;
}

export const initialPages = (count: number): EditorPage[] =>
  Array.from({ length: count }, (_, i) => ({ page: i + 1, rotate: 0, deleted: false }));

export function rotatePage(pages: EditorPage[], i: number, by: 90 | -90): EditorPage[] {
  return pages.map((p, j) => (j === i ? { ...p, rotate: (((p.rotate + by) % 360) + 360) % 360 as EditorPage["rotate"] } : p));
}

export function toggleDeleted(pages: EditorPage[], i: number): EditorPage[] {
  return pages.map((p, j) => (j === i ? { ...p, deleted: !p.deleted } : p));
}

/** What the backend gets: kept pages in order. */
export const toEdits = (pages: EditorPage[]): PageEdit[] => pages.filter((p) => !p.deleted).map(({ page, rotate }) => ({ page, rotate }));
