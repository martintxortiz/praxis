import type { DraggedAsset } from "./assets.ts";
import type { SchematicEditor } from "./editing/editor.ts";
import type { CommandRequest } from "./widgets/command.ts";

export interface EditorView {
  readonly editor: SchematicEditor;
  send?: (request: CommandRequest) => void;
  addAsset(asset: DraggedAsset): void;
  refresh(): void;
}
