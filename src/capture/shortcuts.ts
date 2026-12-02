// Turning key presses into global-shortcut strings ("CommandOrControl+Shift+X", "PrintScreen").

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS"]);

/**
 * The accelerator for a keydown, or null while only modifiers are held.
 * A shortcut needs at least one modifier, except PrintScreen and F13-F24 which are safe alone.
 */
export function acceleratorFor(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey">): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(e.code)) key = e.code;
  else if (e.code === "PrintScreen" || e.key === "PrintScreen") key = "PrintScreen";
  else return null;
  const mods = [e.ctrlKey || e.metaKey ? "CommandOrControl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  const standalone = key === "PrintScreen" || /^F(1[3-9]|2[0-4])$/.test(key);
  if (mods.length === 0 && !standalone) return null;
  return [...mods, key].join("+");
}

/** "CommandOrControl+Shift+X" -> "Ctrl + Shift + X", "PrintScreen" -> "PrtScn". */
export const prettyShortcut = (s: string) =>
  s
    .split("+")
    .map((p) => (p === "CommandOrControl" ? "Ctrl" : p === "PrintScreen" ? "PrtScn" : p))
    .join(" + ");
