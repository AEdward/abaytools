// Light / dark / follow Windows. Every window (main, overlay, preview) runs this on load;
// they share localStorage, and a "storage" event keeps already-open windows in step.

export type Theme = "system" | "light" | "dark";

/** Whether the page should be dark for this setting and the system preference. */
export const isDark = (theme: Theme, systemDark: boolean) => theme === "dark" || (theme === "system" && systemDark);

/** Reads the persisted theme from the settings store without importing it (tiny, no React). */
export function storedTheme(): Theme {
  try {
    const t = JSON.parse(localStorage.getItem("abay-settings") ?? "{}")?.state?.theme;
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

export function applyTheme(theme: Theme = storedTheme()) {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  document.documentElement.classList.toggle("dark", isDark(theme, !!media?.matches));
}

/** Applies now and whenever the setting (any window) or the Windows theme changes. */
export function watchTheme() {
  applyTheme();
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme());
  window.addEventListener("storage", (e) => e.key === "abay-settings" && applyTheme());
}
