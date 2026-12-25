"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { ErrorFilled } from "@carbon/icons-react";
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { channelDrag, type DraggedChannel } from "@/features/channels/drag";
import { cn } from "@/lib/cn";
import { assetDrag, createAsset } from "../assets";
import { createChannelWidgets } from "../model/document";
import type { Point } from "../model/geometry";
import { useEditorState } from "../use-editor-state";
import type { Widget } from "../widgets/registry";
import { CanvasMenu } from "./canvas-menu";
import { DropDialog } from "./drop-dialog";
import type { CanvasView } from "./canvas-view";
import { doubleClick, press, selectForMenu } from "./tools";

const NOTICE_MS = 4000;

/** The drawing area. Everything on it is drawn by `CanvasView`; this connects it to the page. */
export function SchematicCanvas({ view }: { view: CanvasView }) {
  const { editor } = view;
  const { isEditing } = useEditorState(editor);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const menuRef = useRef<ContextMenu.Root.Actions>(null);
  const [menuPoint, setMenuPoint] = useState<Point | null>(null);
  /** Channels dropped outside edit mode, which are only added once the user agrees. They stay set while the dialog fades out. */
  const [dropped, setDropped] = useState<{ readonly channels: readonly DraggedChannel[]; readonly point: Point; readonly isOpen: boolean } | null>(null);

  useEffect(() => (canvasRef.current ? view.mount(canvasRef.current) : undefined), [view]);
  // Closes the menu when the mode changes, or when the user leaves the page.
  useLayoutEffect(() => () => menuRef.current?.close(), [isEditing]);

  const openMenu = (event: Event): boolean => {
    const pointer = "touches" in event ? (event as TouchEvent).touches[0] : (event as MouseEvent);
    if (event.target !== canvasRef.current || !pointer || view.isDragging) return false;
    const point = view.toCanvas(pointer);
    if (isEditing) selectForMenu(view, point);
    setMenuPoint(point);
    return true;
  };

  const add = (widgets: readonly Widget[]) => {
    editor.setEditing(true);
    editor.add({ widgets, connections: [] });
  };

  const drop = (e: DragEvent) => {
    const point = view.toCanvas(e);
    const asset = assetDrag.read(e.dataTransfer);
    const channels = channelDrag.read(e.dataTransfer);
    const widget = asset && createAsset(asset, point);
    if (!widget && !channels) return;
    e.preventDefault();
    leaveTextFields();
    if (widget) add([widget]);
    else if (channels && isEditing) add(createChannelWidgets(channels, point));
    else if (channels) setDropped({ channels, point, isOpen: true });
  };

  return (
    <ContextMenu.Root
      actionsRef={menuRef}
      onOpenChange={(open, details) => {
        if (open && !openMenu(details.event)) details.cancel();
      }}
    >
      <ContextMenu.Trigger
        onDragOver={(e) => {
          if (!assetDrag.isIn(e.dataTransfer) && !channelDrag.isIn(e.dataTransfer)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDrop={drop}
        className="relative flex min-h-0 flex-1 cursor-default overflow-hidden bg-surface select-none"
      >
        <canvas
          ref={canvasRef}
          onMouseDown={(e) => {
            leaveTextFields();
            if (e.button < 2) e.preventDefault();
            press(view, e);
          }}
          onMouseMove={(e) => view.movePointer(e)}
          onMouseLeave={() => view.movePointer(null)}
          onDoubleClick={(e) => doubleClick(view, e)}
          className="block h-full w-full"
        />
        {/* Blue frame around the viewport while editing. */}
        {isEditing && <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 ring-[1.5px] ring-inset ring-accent" />}
        <Messages view={view} />
      </ContextMenu.Trigger>
      {menuPoint && <CanvasMenu editor={editor} point={menuPoint} />}
      {dropped && (
        <DropDialog
          isOpen={dropped.isOpen}
          onOpenChange={(isOpen) => setDropped({ ...dropped, isOpen })}
          channels={dropped.channels}
          onConfirm={() => add(createChannelWidgets(dropped.channels, dropped.point))}
        />
      )}
    </ContextMenu.Root>
  );
}

/** Pressing on the canvas does not move the focus by itself, and shortcuts do not work while a text field has it. */
function leaveTextFields() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

/** Why saving failed, or what the user should know about their last action. */
function Messages({ view: { editor } }: { view: CanvasView }) {
  const { saveError, notice } = useEditorState(editor);
  useEffect(() => {
    if (!notice || notice.stays) return;
    const timer = setTimeout(() => editor.dismissNotice(), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [editor, notice]);

  if (saveError) {
    return (
      <Message className="border-danger/50" action="Retry" onAction={() => editor.retrySave()}>
        <ErrorFilled size={14} aria-hidden="true" className="shrink-0 text-danger" />
        <span>{saveError}</span>
      </Message>
    );
  }
  return (
    notice && (
      <Message className="border-line" action="Dismiss" onAction={() => editor.dismissNotice()}>
        <span>{notice.text}</span>
      </Message>
    )
  );
}

function Message({ className, action, onAction, children }: { className: string; action: string; onAction: () => void; children: ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        "absolute right-3 bottom-3 z-20 flex items-center gap-2 rounded-[2px] border bg-surface-dialog px-2.5 py-1.5 text-xs text-neutral-100",
        className,
      )}
    >
      {children}
      <button type="button" onClick={onAction} className="cursor-pointer text-neutral-300 underline hover:text-white">
        {action}
      </button>
    </div>
  );
}
