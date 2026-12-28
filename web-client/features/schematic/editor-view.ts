import type { DraggedAsset } from "./assets.ts";
import type { SchematicEditor } from "./editing/editor.ts";

export interface EditorView {
  readonly editor: SchematicEditor;
  addAsset(asset: DraggedAsset): void;
  refresh(): void;
}
