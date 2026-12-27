import type { DraggedAsset } from "./assets.ts";
import type { SchematicEditor } from "./editing/editor.ts";

/** What the panels, the menu and the page around a workspace need from it. Schematics and grids each have their own. */
export interface EditorView {
  readonly editor: SchematicEditor;
  /** Adds an asset where there is room for it. */
  addAsset(asset: DraggedAsset): void;
  /** Draws everything again, after something outside the document changed. */
  refresh(): void;
}
