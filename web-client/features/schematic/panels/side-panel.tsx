"use client";

import { memo, useDeferredValue } from "react";
import { ResizablePanel, type PanelWidth } from "@/components/ui/resizable-panel";
import type { CanvasView } from "../canvas/canvas-view";
import { useEditorState } from "../use-editor-state";
import { AssetsPanel } from "./assets-panel";
import { PropertiesPanel } from "./properties-panel";

const Assets = memo(AssetsPanel);
const WIDTH: PanelWidth = { storageKey: "praxis:assets-panel-width", initial: 400, min: 220, max: 720 };

/** Shown while editing: what can be added to the schematic, or the properties of what is selected. */
export function SidePanel({ view }: { view: CanvasView }) {
  const { editor } = view;
  // Deferred, because the canvas should not wait for the panel.
  const isPropertiesOpen = useDeferredValue(useEditorState(editor, (state) => state.isPropertiesOpen));
  return (
    <ResizablePanel label={isPropertiesOpen ? "Properties panel" : "Assets panel"} side="right" width={WIDTH} maxWidth="calc(100% - 160px)">
      {isPropertiesOpen ? <PropertiesPanel editor={editor} /> : <Assets view={view} />}
    </ResizablePanel>
  );
}
