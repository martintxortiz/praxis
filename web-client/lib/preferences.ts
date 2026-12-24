import {
  EMPTY_TREE_PREFS,
  normalizeTreePrefs,
  type TreePrefs,
} from "./tree";

export const SIDEBAR_WIDTH_KEY = "praxis:sidebar-width";
export const SIDEBAR_OPEN_KEY = "praxis:sidebar-open";
export const SIDEBAR_DEFAULT_WIDTH = 300;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 600;

const MAX_COOKIE_VALUE_BYTES = 3800;

export function treePrefsCookieName(scope: string) {
  return `praxis_tree_${scope}`;
}

export function parseTreePrefsCookie(raw: string | undefined): TreePrefs {
  if (!raw) return EMPTY_TREE_PREFS;
  try {
    return normalizeTreePrefs(JSON.parse(decodeURIComponent(raw)));
  } catch {
    return EMPTY_TREE_PREFS;
  }
}

export function writeTreePrefsCookie(scope: string, prefs: TreePrefs) {
  if (typeof document === "undefined") return;
  try {
    const encoded = encodeURIComponent(JSON.stringify(prefs));
    if (encoded.length > MAX_COOKIE_VALUE_BYTES) return;
    document.cookie = `${treePrefsCookieName(scope)}=${encoded}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {}
}
