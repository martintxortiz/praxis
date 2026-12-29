import { readStored, subscribeStored, writeStored } from "./storage.ts";

export const THEME_KEY = "praxis:theme";
export const THEMES = ["default", "high-contrast"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  default: "Default",
  "high-contrast": "High contrast",
};

export const parseTheme = (raw: unknown): Theme => (THEMES.includes(raw as Theme) ? (raw as Theme) : "default");

// The canvases read the theme thousands of times per second, so it is only read from the storage when it changes.
let current = parseTheme(readStored(THEME_KEY));
export const readTheme = (): Theme => current;

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  if (theme === "default") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  current = theme;
  applyTheme(theme);
  writeStored(THEME_KEY, theme === "default" ? null : theme);
}

export const subscribeTheme = (listener: () => void) => subscribeStored(THEME_KEY, listener);

if (typeof window !== "undefined") {
  subscribeTheme(() => {
    const next = parseTheme(readStored(THEME_KEY));
    if (next === current) return;
    current = next;
    applyTheme(current);
  });
}
