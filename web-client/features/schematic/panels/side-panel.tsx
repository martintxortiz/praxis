import { Show, untrack } from "solid-js";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { editorState } from "../editor-state";
import type { EditorView } from "../editor-view";
import { AssetsPanel } from "./assets-panel";
import { PropertiesPanel } from "./properties-panel";

const WIDTH: PanelSize = { storageKey: "praxis:assets-panel-width", initial: 400, min: 220, max: 720 };

/** Shown while editing: what can be added to the workspace, or the properties of what is selected. */
export function SidePanel(props: { view: EditorView }) {
  const isPropertiesOpen = editorState(
    untrack(() => props.view.editor),
    (state) => state.isPropertiesOpen,
  );
  return (
    <ResizablePanel label={isPropertiesOpen() ? "Properties panel" : "Assets panel"} side="right" size={WIDTH} maxSize="calc(100% - 160px)">
      <Show when={isPropertiesOpen()} fallback={<AssetsPanel view={props.view} />}>
        <PropertiesPanel editor={props.view.editor} />
      </Show>
    </ResizablePanel>
  );
}
