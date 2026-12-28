import { useEffect, useState } from "react";
import { loadTreePrefs, saveTreePrefs } from "./tree-prefs";

/** The arrangement of the tree called `name`. */
export function useTreePrefs(name: string) {
  const [prefs, setPrefs] = useState(() => loadTreePrefs(name));
  useEffect(() => saveTreePrefs(name, prefs), [name, prefs]);
  return [prefs, setPrefs] as const;
}

export type SetTreePrefs = ReturnType<typeof useTreePrefs>[1];
