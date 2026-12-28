import type { Accessor } from "solid-js";
import { follow } from "@/lib/follow";
import type { EditorState, SchematicEditor } from "./editing/editor";

export const editorState = <T>(editor: SchematicEditor, select: (state: EditorState) => T): Accessor<T> =>
  follow(editor.subscribe, () => select(editor.getState()));
