"use client";

import { ResizablePanel, type PanelWidth } from "@/components/ui/resizable-panel";
import type { SchematicEditor } from "../editing/editor";
import { useEditorState } from "../use-editor-state";
import { AssetsPanel } from "./assets-panel";
import { PropertiesPanel } from "./properties-panel";

const WIDTH: PanelWidth = { storageKey: "praxis:assets-panel-width", initial: 400, min: 220, max: 720 };

/** Shown while editing: what can be added to the schematic, or the properties of what is selected. */
export function SidePanel({ editor }: { editor: SchematicEditor }) {
  const { isPropertiesOpen } = useEditorState(editor);
  return (
    <>
      <ResizablePanel label={isPropertiesOpen ? "Properties panel" : "Assets panel"} side="right" width={WIDTH} maxWidth="calc(100% - 160px)">
        {isPropertiesOpen ? <PropertiesPanel editor={editor} /> : <AssetsPanel />}
      </ResizablePanel>
      {/* Blue frame around the whole workspace. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 ring-1 ring-inset ring-accent/70" />
    </>
  );
}
