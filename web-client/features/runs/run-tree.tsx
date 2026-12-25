"use client";

import { useState } from "react";
import { buildTree } from "@/components/tree/tree";
import { NO_PREFS } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";

const NO_RUNS = buildTree([]);

/** PLACEHOLDER: there are no runs yet, only the panel they will be listed in. */
export function RunTree() {
  const [prefs, setPrefs] = useState(NO_PREFS);
  return <TreeView label="Runs" tree={NO_RUNS} prefs={prefs} setPrefs={setPrefs} onMove={() => {}} />;
}
