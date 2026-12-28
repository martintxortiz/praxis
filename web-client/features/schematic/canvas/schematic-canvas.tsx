import { ContextMenu } from "@kobalte/core/context-menu";
import { onSettled, Show, untrack } from "solid-js";
import { channelDrag } from "@/features/channels/drag";
import { assetDrag, createAsset } from "../assets";
import { editorState } from "../editor-state";
import { createChannelWidgets } from "../model/document";
import type { Point } from "../model/geometry";
import type { Widget } from "../widgets/registry";
import { CanvasContents } from "./canvas-contents";
import { CanvasMenu } from "./canvas-menu";
import type { CanvasView } from "./canvas-view";
import { createEnableEditDialog } from "./enable-edit-dialog";
import { doubleClick, press, selectForMenu } from "./tools";

/** The drawing area. Everything on it is drawn by `CanvasView`; this connects it to the page. */
export function SchematicCanvas(props: { view: CanvasView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const isEditing = editorState(editor, (state) => state.isEditing);
  let canvas: HTMLCanvasElement | undefined;
  /** What may open the menu. On touch screens that is a long press. */
  let pressed: MouseEvent | undefined;
  let menuPoint: Point = { x: 0, y: 0 };
  const { ask, dialog } = createEnableEditDialog();
  onSettled(() => (canvas ? view.mount(canvas, (paste) => ask(paste)) : undefined));

  const openMenu = () => {
    if (!pressed) return;
    menuPoint = view.toCanvas(pressed);
    // The menu key opens it for the selection, wherever the pointer is.
    const isFromKeyboard = "pointerType" in pressed && pressed.pointerType === "";
    if (editor.getState().isEditing && !isFromKeyboard) selectForMenu(view, menuPoint);
  };

  const add = (widgets: readonly Widget[]) => {
    editor.setEditing(true);
    editor.add({ widgets, connections: [] });
  };

  const drop = (e: DragEvent) => {
    if (!e.dataTransfer) return;
    const point = view.toCanvas(e);
    const asset = assetDrag.read(e.dataTransfer);
    const channels = channelDrag.read(e.dataTransfer);
    const widget = asset && createAsset(asset, point);
    if (!widget && !channels) return;
    e.preventDefault();
    leaveTextFields();
    if (widget) add([widget]);
    else if (channels && editor.getState().isEditing) add(createChannelWidgets(channels, point));
    else if (channels) ask(() => add(createChannelWidgets(channels, point)), channels);
  };

  return (
    <ContextMenu onOpenChange={(isOpening) => isOpening && openMenu()}>
      <ContextMenu.Trigger<"div">
        onPointerDown={(e) => (pressed = e)}
        onContextMenu={(e) => {
          pressed = e;
          if (e.target !== canvas || view.isDragging) e.preventDefault(); // Neither this menu nor that of the browser opens.
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer || (!assetDrag.isIn(e.dataTransfer) && !channelDrag.isIn(e.dataTransfer))) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={drop}
        class="relative flex min-h-0 flex-1 cursor-default overflow-hidden bg-surface select-none"
      >
        <canvas
          ref={(element) => (canvas = element)}
          role="group"
          aria-label="Schematic"
          tabindex={-1}
          onMouseDown={(e) => {
            leaveTextFields();
            if (e.button < 2) e.preventDefault();
            press(view, e);
          }}
          onMouseMove={(e) => view.movePointer(e)}
          onMouseLeave={() => view.movePointer(null)}
          onDblClick={(e) => doubleClick(view, e)}
          class="block h-full w-full outline-none"
        >
          <CanvasContents view={view} />
        </canvas>
        <Show when={isEditing()}>
          <EditingFrame />
        </Show>
      </ContextMenu.Trigger>
      <CanvasMenu view={view} onPaste={() => void view.pasteAt(menuPoint)} />
      {dialog()}
    </ContextMenu>
  );
}

/** Blue frame around the viewport while editing. */
export const EditingFrame = () => <div aria-hidden="true" class="pointer-events-none absolute inset-0 z-10 ring-[1.5px] ring-inset ring-accent" />;

/** Pressing on the canvas does not move the focus by itself, and shortcuts do not work while a text field has it. */
function leaveTextFields() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
