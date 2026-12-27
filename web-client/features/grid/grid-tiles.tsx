"use client";

import "dockview-react/dist/styles/dockview.css";
import { ContextMenu } from "@base-ui/react/context-menu";
import {
  DockviewReact,
  themeDark,
  type DockviewReadyEvent,
  type DockviewTheme,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { createContext, use, useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { Readings, useReadingsInterval } from "@/features/schematic/canvas/canvas-contents";
import { EditMenu } from "@/features/schematic/canvas/canvas-menu";
import { useEnableEditDialog } from "@/features/schematic/canvas/enable-edit-dialog";
import { EditingFrame } from "@/features/schematic/canvas/schematic-canvas";
import { useEditorState } from "@/features/schematic/use-editor-state";
import type { Widget } from "@/features/schematic/widgets/registry";
import { toggled } from "@/lib/values";
import { TILE, tileTitle, type GridView } from "./grid-view";

const THEME: DockviewTheme = { ...themeDark, name: "praxis", className: "dockview-theme-dark dockview-theme-praxis" };
const COMPONENTS = { [TILE]: Tile };
/** The tab of a tile is an invisible grip that covers it, see `globals.css`. Its title only shows on the copy that follows the pointer. */
const Grip = ({ api }: IDockviewPanelHeaderProps) => (
  <span className="hidden w-fit rounded-sm bg-surface-raised px-2 py-1 text-[13px] text-neutral-200 [.dv-tab-ghost-drag_&]:block">{api.title}</span>
);
const Empty = () => (
  <div className="flex h-full items-center justify-center text-[13px] text-neutral-400 select-none">Drop channels here to make a chart</div>
);

const ViewContext = createContext<GridView | null>(null);

/** The id of the tile that this is in, or whose grip it is in. */
function tileIdAt(target: EventTarget | null): string | undefined {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-tile], [data-tab-panel-id]") : null;
  return element?.dataset.tile ?? element?.dataset.tabPanelId;
}

/** The area with the tiles. Dockview arranges them; this connects it to the page. */
export function GridTiles({ view }: { view: GridView }) {
  const { editor } = view;
  const isEditing = useEditorState(editor, (state) => state.isEditing);
  const areaRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<ContextMenu.Root.Actions>(null);
  const { ask, dialog } = useEnableEditDialog();

  const attach = useCallback(({ api }: DockviewReadyEvent) => view.attach(api), [view]);
  useEffect(() => {
    if (areaRef.current) return view.mount(areaRef.current, ask);
  }, [view, ask]);
  // Closes the menu when the mode changes, or when the user leaves the page.
  useLayoutEffect(() => () => menuRef.current?.close(), [isEditing]);

  const select = (e: MouseEvent) => {
    if (!isEditing || (e.target instanceof Element && e.target.closest(".dv-sash"))) return;
    const id = tileIdAt(e.target);
    const isAdding = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!id) editor.select(new Set());
    else editor.select(isAdding ? toggled(editor.getState().selectedIds, id) : new Set([id]), { openProperties: true });
  };
  /** The menu is for the selection, which it only changes when it opens somewhere else. */
  const selectForMenu = (target: EventTarget | null) => {
    const id = tileIdAt(target);
    if (isEditing && (!id || !editor.getState().selectedIds.has(id))) editor.select(new Set(id ? [id] : []));
  };

  return (
    <ContextMenu.Root
      actionsRef={menuRef}
      onOpenChange={(open, details) => {
        if (open) selectForMenu(details.event.target);
      }}
    >
      <ContextMenu.Trigger
        ref={areaRef}
        onClick={select}
        data-tiles={isEditing ? "editing" : "viewing"}
        className="relative min-h-0 flex-1 overflow-hidden bg-surface p-1"
      >
        <ViewContext value={view}>
          <DockviewReact
            theme={THEME}
            components={COMPONENTS}
            defaultTabComponent={Grip}
            singleTabMode="fullwidth"
            watermarkComponent={Empty}
            locked={!isEditing}
            disableFloatingGroups
            onReady={attach}
            onDidDrop={(event) => view.drop(event, ask)}
          />
        </ViewContext>
        {isEditing && <EditingFrame />}
      </ContextMenu.Trigger>
      <EditMenu editor={editor} onPaste={() => void view.paste()} />
      {dialog}
    </ContextMenu.Root>
  );
}

/** One tile, with its half of the space between tiles. What is on it is drawn by `TileCanvas`. */
function Tile({ api: { id } }: IDockviewPanelProps) {
  const view = use(ViewContext)!;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const widget = useEditorState(view.editor, ({ document }) => document.widgets.find((other) => other.id === id));
  const isSelected = useEditorState(view.editor, ({ selectedIds }) => selectedIds.has(id));
  useEffect(() => {
    if (canvasRef.current) return view.mountTile(id, canvasRef.current);
  }, [view, id]);

  return (
    <div data-tile={id} className="relative h-full w-full select-none">
      <canvas
        ref={canvasRef}
        role="group"
        aria-label={widget && tileTitle(widget)}
        onMouseMove={({ nativeEvent: { offsetX: x, offsetY: y } }) => view.movePointer(id, { x, y })}
        onMouseLeave={() => view.movePointer(id, null)}
        onClick={({ target, currentTarget, nativeEvent: { offsetX: x, offsetY: y } }) => {
          if (target === currentTarget) view.press(id, { x, y }); // Not for the buttons below.
        }}
        className="absolute inset-1 h-[calc(100%-8px)] w-[calc(100%-8px)]"
      >
        {widget && <TileContents view={view} widget={widget} />}
      </canvas>
      {isSelected && <div aria-hidden="true" className="pointer-events-none absolute inset-1 ring-1 ring-inset ring-accent" />}
    </div>
  );
}

/** What is on the tile, for the keyboard and for screen readers. Browsers do not show what is inside a canvas, but can focus it. */
function TileContents({ view, widget }: { view: GridView; widget: Widget }) {
  const isEditing = useEditorState(view.editor, (state) => state.isEditing);
  const isSelected = useEditorState(view.editor, ({ selectedIds }) => selectedIds.has(widget.id));
  useReadingsInterval();
  if (isEditing) {
    // The click selects the tile, like one with the mouse. The selection itself shows where the focus is.
    return (
      <button type="button" aria-pressed={isSelected} onFocus={() => view.editor.select(new Set([widget.id]))}>
        Edit {tileTitle(widget)}
      </button>
    );
  }
  return (
    <>
      {view.controlsOf(widget).map(({ label, isOn, rect }, index) => (
        <button
          key={index}
          type="button"
          aria-pressed={isOn}
          onFocus={() => view.showFocus(widget.id, rect)}
          onBlur={() => view.showFocus(widget.id, null)}
          onClick={() => view.press(widget.id, { x: rect.x + 1, y: rect.y + 1 })}
        >
          {label}
        </button>
      ))}
      <Readings widgets={[widget]} />
    </>
  );
}
