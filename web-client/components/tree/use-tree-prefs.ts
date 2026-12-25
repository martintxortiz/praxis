import { useEffect, useState } from "react";
import { treeCookie, type TreePrefs } from "./tree-prefs";

/** Browsers drop cookies over 4 KB. */
const MAX_COOKIE_LENGTH = 3800;
const ONE_YEAR = 31_536_000;

/** The arrangement of the tree called `name`, starting from what the server read. */
export function useTreePrefs(name: string, initial: TreePrefs) {
  const [prefs, setPrefs] = useState(initial);
  useEffect(() => {
    if (prefs === initial) return;
    const value = encodeURIComponent(JSON.stringify(prefs));
    // ponytail: room for about 80 reordered items, after that changes last until a reload. Save them in the API if that is not enough.
    if (value.length <= MAX_COOKIE_LENGTH) document.cookie = `${treeCookie(name)}=${value}; path=/; max-age=${ONE_YEAR}; SameSite=Lax`;
  }, [name, prefs, initial]);
  return [prefs, setPrefs] as const;
}

export type SetTreePrefs = ReturnType<typeof useTreePrefs>[1];
