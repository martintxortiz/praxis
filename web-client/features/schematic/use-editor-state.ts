import { useSyncExternalStore } from "react";
import type { EditorState, SchematicEditor } from "./editing/editor";

/** The editor's current state. Renders again whenever it changes. */
export const useEditorState = (editor: SchematicEditor): EditorState => useSyncExternalStore(editor.subscribe, editor.getState);
