import type { Accessor } from "solid-js";
import { follow } from "@/lib/follow";
import type { EditorState, SchematicEditor } from "./editing/editor";

/** Part of the editor's current state. What uses it only updates when that part changes, so ask for no more than is needed. */
export const editorState = <T>(editor: SchematicEditor, select: (state: EditorState) => T): Accessor<T> =>
  follow(editor.subscribe, () => select(editor.getState()));
