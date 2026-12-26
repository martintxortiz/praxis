import { useSyncExternalStore } from "react";
import type { EditorState, SchematicEditor } from "./editing/editor";

/**
 * Part of the editor's current state. Renders again only when that part changes, so ask for no more than is needed:
 * the state changes with every mouse move while something is being selected.
 */
export const useEditorState = <T>(editor: SchematicEditor, select: (state: EditorState) => T): T =>
  useSyncExternalStore(editor.subscribe, () => select(editor.getState()));
