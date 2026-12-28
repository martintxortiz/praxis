import { readStored, subscribeStored, writeStored } from "./storage.ts";

export const THEME_KEY = "praxis:theme";
export const THEMES = ["default", "high-contrast"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  default: "Default",
  "high-contrast": "High contrast",
};

export const parseTheme = (raw: unknown): Theme => (THEMES.includes(raw as Theme) ? (raw as Theme) : "default");

export const readTheme = (): Theme => parseTheme(readStored(THEME_KEY));

/** Applies the theme attribute to the document root. */
export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  if (theme === "default") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

/** Saves the theme for this browser and updates the document immediately. */
export function setTheme(theme: Theme) {
  applyTheme(theme);
  writeStored(THEME_KEY, theme === "default" ? null : theme);
}

/** Calls `listener` when the theme changes in this tab or another one. */
export const subscribeTheme = (listener: () => void) => subscribeStored(THEME_KEY, listener);

// Keep the root attribute synchronized when another tab changes the theme.
if (typeof window !== "undefined") {
  subscribeTheme(() => applyTheme(readTheme()));
}

/**
 * Runs in the browser before the first paint so the stored theme applies without flashing the default palette.
 */
export const THEME_SCRIPT = `try {
  const theme = JSON.parse(localStorage.getItem("${THEME_KEY}"));
  if (theme === "high-contrast") document.documentElement.dataset.theme = theme;
} catch {}`;
