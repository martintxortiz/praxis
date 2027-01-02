import { readStored, subscribeStored, writeStored } from "./storage.ts";

export const THEME_KEY = "praxis:theme";
export const THEMES = ["light", "dark", "darker"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_LABELS: Record<Theme, string> = {
  light: "Light",
  dark: "Dark",
  darker: "Darker",
};

export function parseTheme(raw: unknown): Theme {
  // The name that the darker theme had before.
  if (raw === "high-contrast") return "darker";
  return THEMES.find((theme) => theme === raw) ?? "dark";
}

// The canvases read the theme thousands of times per second, so it is only read from the storage when it changes.
let current = parseTheme(readStored(THEME_KEY));
export const readTheme = (): Theme => current;

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  if (theme === "dark") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  current = theme;
  applyTheme(theme);
  writeStored(THEME_KEY, theme === "dark" ? null : theme);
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
