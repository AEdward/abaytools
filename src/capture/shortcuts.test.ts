import { describe, expect, it } from "vitest";
import { acceleratorFor, prettyShortcut } from "./shortcuts";

const k = (code: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }> = {}, key = code) => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe("shortcut recording", () => {
  it("builds accelerators from key presses", () => {
    expect(acceleratorFor(k("KeyX", { ctrlKey: true, shiftKey: true }))).toBe("CommandOrControl+Shift+X");
    expect(acceleratorFor(k("Digit5", { altKey: true, shiftKey: true }))).toBe("Alt+Shift+5");
    expect(acceleratorFor(k("PrintScreen"))).toBe("PrintScreen");
    expect(acceleratorFor(k("PrintScreen", { shiftKey: true }))).toBe("Shift+PrintScreen");
  });
  it("ignores modifiers alone and plain letters", () => {
    expect(acceleratorFor(k("ShiftLeft", { shiftKey: true }, "Shift"))).toBeNull();
    expect(acceleratorFor(k("KeyA"))).toBeNull();
    expect(acceleratorFor(k("F5"))).toBeNull();
    expect(acceleratorFor(k("F13"))).toBe("F13");
  });
  it("shows shortcuts nicely", () => {
    expect(prettyShortcut("CommandOrControl+Shift+Alt+T")).toBe("Ctrl + Shift + Alt + T");
    expect(prettyShortcut("PrintScreen")).toBe("PrtScn");
  });
});
