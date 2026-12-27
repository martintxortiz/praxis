"use client";

import { useState } from "react";
import { buildTree } from "@/components/tree/tree";
import { NO_PREFS } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";

const NO_RUNS = buildTree([]);

/** The Runs panel. The API does not record runs, so the list is empty. */
export function RunTree() {
  const [prefs, setPrefs] = useState(NO_PREFS);
  return <TreeView label="Runs" tree={NO_RUNS} prefs={prefs} setPrefs={setPrefs} onMove={() => {}} />;
}
