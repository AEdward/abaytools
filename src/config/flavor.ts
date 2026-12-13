import { TOOLS, type ToolDef, type ToolId } from "@/tools/registry";
import { brand, standaloneName } from "./brand";

/** "journal" is the Abay Trading Journal: its own app shell, not a tool page (docs/TRADING_JOURNAL_SPEC.md). */
export type Flavor = "suite" | "journal" | ToolId;

export const JOURNAL_NAME = "Abay Trading Journal";

export function resolveFlavor(raw: string | undefined): Flavor {
  if (raw === "journal") return "journal";
  return TOOLS.some((t) => t.id === raw) ? (raw as ToolId) : "suite";
}

export function toolsForFlavor(flavor: Flavor): ToolDef[] {
  if (flavor === "journal") return [];
  return flavor === "suite" ? TOOLS : TOOLS.filter((t) => t.id === flavor);
}

export function appNameForFlavor(flavor: Flavor): string {
  if (flavor === "journal") return JOURNAL_NAME;
  const tool = TOOLS.find((t) => t.id === flavor);
  return tool ? standaloneName(tool.standaloneName) : brand.name;
}

/** Licenses list tool ids, or "*" for every tool (the All-in-One subscription). */
export function licenseCovers(products: string[], flavor: Flavor): boolean {
  if (products.includes("*")) return true;
  return flavor === "suite" ? products.length > 0 : products.includes(flavor);
}

/** Names of the tools a single-tool license unlocks, e.g. "Abay PDF Toolkit"; null for "*". */
export function licensedToolNames(products: string[]): string | null {
  if (products.includes("*")) return null;
  const names = TOOLS.filter((t) => products.includes(t.id)).map((t) => standaloneName(t.standaloneName));
  return names.length ? names.join(", ") : null;
}

export const FLAVOR: Flavor = resolveFlavor(import.meta.env.ABAY_FLAVOR as string | undefined);
export const ENABLED_TOOLS = toolsForFlavor(FLAVOR);
export const IS_STANDALONE = FLAVOR !== "suite";
