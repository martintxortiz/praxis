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

export function applyTheme(theme: Theme) {
  if (typeof document === "undefined") return;
  if (theme === "default") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  applyTheme(theme);
  writeStored(THEME_KEY, theme === "default" ? null : theme);
}

export const subscribeTheme = (listener: () => void) => subscribeStored(THEME_KEY, listener);

if (typeof window !== "undefined") {
  subscribeTheme(() => applyTheme(readTheme()));
}
