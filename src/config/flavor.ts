import { TOOLS, type ToolDef, type ToolId } from "@/tools/registry";
import { brand, standaloneName } from "./brand";

export type Flavor = "suite" | ToolId;

export function resolveFlavor(raw: string | undefined): Flavor {
  return TOOLS.some((t) => t.id === raw) ? (raw as ToolId) : "suite";
}

export function toolsForFlavor(flavor: Flavor): ToolDef[] {
  return flavor === "suite" ? TOOLS : TOOLS.filter((t) => t.id === flavor);
}

export function appNameForFlavor(flavor: Flavor): string {
  const tool = TOOLS.find((t) => t.id === flavor);
  return tool ? standaloneName(tool.standaloneName) : brand.name;
}

export const FLAVOR: Flavor = resolveFlavor(import.meta.env.ABAY_FLAVOR as string | undefined);
export const ENABLED_TOOLS = toolsForFlavor(FLAVOR);
export const IS_STANDALONE = FLAVOR !== "suite";
