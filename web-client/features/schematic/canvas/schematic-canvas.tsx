import { ContextMenu } from "@kobalte/core/context-menu";
import { flush, onSettled, untrack } from "solid-js";
import { channelDrag, type DraggedChannel } from "@/features/channels/drag";
import { assetDrag, createAsset, type DraggedAsset } from "../assets";
import { settle } from "../editing/moving";
import { createChannelWidgets, type SchematicDocument } from "../model/document";
import type { Point } from "../model/geometry";
import { openPropertySection } from "../panels/properties-panel";
import { CanvasContents } from "./canvas-contents";
import { CanvasMenu } from "./canvas-menu";
import type { CanvasView } from "./canvas-view";
import { createEnableEditDialog } from "./enable-edit-dialog";
import { doubleClick, press, selectForMenu } from "./tools";

export function SchematicCanvas(props: { view: CanvasView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  let canvas: HTMLCanvasElement | undefined;
  let pressed: MouseEvent | undefined;
  let menuPoint: Point = { x: 0, y: 0 };
  const { ask, dialog } = createEnableEditDialog();
  onSettled(() => (canvas ? view.mount(canvas, (paste) => ask(paste)) : undefined));

  const openMenu = () => {
    if (!pressed) return;
    menuPoint = view.toCanvas(pressed);
    const isFromKeyboard = "pointerType" in pressed && pressed.pointerType === "";
    if (editor.getState().isEditing && !isFromKeyboard) selectForMenu(view, menuPoint);
  };

  const partsAt = (e: DragEvent, asset: DraggedAsset | null, channels: readonly DraggedChannel[] | null): SchematicDocument | null => {
    const point = view.toCanvas(e);
    const widget = asset && createAsset(asset, point);
    const widgets = widget ? [widget] : channels ? createChannelWidgets(channels, point) : [];
    const parts = { widgets, connections: [] };
    if (widgets.length === 0) return null;
    return view.snappingFor(e) === "steps" ? settle(parts) : parts;
  };

  const dragOver = (e: DragEvent) => {
    const { dataTransfer } = e;
    if (!dataTransfer || (!assetDrag.isIn(dataTransfer) && !channelDrag.isIn(dataTransfer))) return;
    e.preventDefault();
    dataTransfer.dropEffect = "copy";
    if (editor.getState().isEditing) view.showArriving(partsAt(e, assetDrag.peek(dataTransfer), channelDrag.peek(dataTransfer)));
  };

  const drop = (e: DragEvent) => {
    view.showArriving(null);
    if (!e.dataTransfer) return;
    const channels = channelDrag.read(e.dataTransfer);
    const parts = partsAt(e, assetDrag.read(e.dataTransfer), channels);
    if (!parts) return;
    e.preventDefault();
    leaveTextFields();
    const add = () => {
      editor.setEditing(true);
      editor.add(parts, { snaps: false });
    };
    if (channels && !editor.getState().isEditing) ask(add, channels);
    else add();
  };

  return (
    <ContextMenu onOpenChange={(isOpening) => isOpening && openMenu()}>
      <ContextMenu.Trigger<"div">
        onPointerDown={(e) => (pressed = e)}
        onContextMenu={(e) => {
          pressed = e;
          if (e.target !== canvas || view.isDragging) e.preventDefault();
        }}
        onDragOver={dragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) view.showArriving(null);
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
          onDblClick={(e) => doubleClick(view, e) && focusLabelField()}
          class="block h-full w-full outline-none"
        >
          <CanvasContents view={view} />
        </canvas>
      </ContextMenu.Trigger>
      <CanvasMenu editor={editor} onPaste={() => void view.pasteAt(menuPoint)} />
      {dialog()}
    </ContextMenu>
  );
}

function focusLabelField() {
  openPropertySection("Label");
  flush();
  const field = document.querySelector<HTMLInputElement>("[data-label-field]");
  field?.focus();
  field?.select();
}

function leaveTextFields() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}
