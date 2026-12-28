import "dockview/dist/styles/dockview.css";
import { ContextMenu } from "@kobalte/core/context-menu";
import { Portal } from "@solidjs/web";
import { createDockview, themeDark, type DockviewTheme } from "dockview";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { ariaPressed, createReadingsTick, Readings } from "@/features/schematic/canvas/canvas-contents";
import { EditMenu } from "@/features/schematic/canvas/canvas-menu";
import { createEnableEditDialog } from "@/features/schematic/canvas/enable-edit-dialog";
import { EditingFrame } from "@/features/schematic/canvas/schematic-canvas";
import { editorState } from "@/features/schematic/editor-state";
import type { Widget } from "@/features/schematic/widgets/registry";
import { toggled } from "@/lib/values";
import { tileTitle, type GridView } from "./grid-view";

const THEME: DockviewTheme = { ...themeDark, name: "praxis", className: "dockview-theme-dark dockview-theme-praxis" };

/** The place that Dockview gives to one tile. */
interface Slot {
  readonly id: string;
  readonly element: HTMLElement;
}

function createElement(className: string, text = ""): HTMLElement {
  const element = document.createElement("div");
  element.className = className;
  element.textContent = text;
  return element;
}

/** The tab of a tile is an invisible grip that covers it, see `globals.css`. Its title only shows on the copy that follows the pointer. */
const createGrip = () =>
  createElement("hidden w-fit rounded-sm bg-surface-raised px-2 py-1 text-[13px] text-neutral-200 [.dv-tab-ghost-drag_&]:block");
const createEmpty = () =>
  createElement("flex h-full items-center justify-center text-[13px] text-neutral-400 select-none", "Drop channels here to make a chart");

/** The id of the tile that this is in, or whose grip it is in. */
function tileIdAt(target: EventTarget | null): string | undefined {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-tile], [data-tab-panel-id]") : null;
  return element?.dataset.tile ?? element?.dataset.tabPanelId;
}

/** The area with the tiles. Dockview arranges them; this connects it to the page. */
export function GridTiles(props: { view: GridView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const isEditing = editorState(editor, (state) => state.isEditing);
  let area: HTMLElement | undefined;
  let container: HTMLElement | undefined;
  /** What may open the menu. On touch screens that is a long press. */
  let pressed: EventTarget | null = null;
  const [slots, setSlots] = createSignal<readonly Slot[]>([]);
  const { ask, dialog } = createEnableEditDialog();

  onSettled(() => {
    if (!area || !container) return;
    const api = createDockview(container, {
      theme: THEME,
      singleTabMode: "fullwidth",
      disableFloatingGroups: true,
      createComponent: ({ id }) => {
        const slot: Slot = { id, element: createElement("h-full w-full") };
        return {
          element: slot.element,
          init: () => setSlots((current) => [...current, slot]),
          dispose: () => setSlots((current) => current.filter((other) => other !== slot)),
        };
      },
      defaultTabComponent: "grip", // Without a name, Dockview uses its own tab, which can close the tile.
      createTabComponent: () => {
        const element = createGrip();
        return {
          element,
          init({ title, api }) {
            element.textContent = title;
            api.onDidTitleChange((event) => (element.textContent = event.title));
          },
        };
      },
      createWatermarkComponent: () => ({ element: createEmpty(), init() {} }),
    });
    api.layout(container.clientWidth, container.clientHeight);
    api.onDidDrop((event) => view.drop(event, ask));
    view.attach(api);
    const unmount = view.mount(area, ask);
    const stopWatching = editor.subscribe(() => lock());
    const lock = () => api.updateOptions({ locked: !editor.getState().isEditing });
    lock();
    return () => {
      stopWatching();
      unmount();
      api.dispose();
    };
  });

  const select = (e: MouseEvent) => {
    if (!isEditing() || (e.target instanceof Element && e.target.closest(".dv-sash"))) return;
    const id = tileIdAt(e.target);
    const isAdding = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!id) editor.select(new Set());
    else editor.select(isAdding ? toggled(editor.getState().selectedIds, id) : new Set([id]), { openProperties: true });
  };
  /** The menu is for the selection, which it only changes when it opens somewhere else. */
  const selectForMenu = () => {
    const id = tileIdAt(pressed);
    const { isEditing, selectedIds } = editor.getState();
    if (isEditing && (!id || !selectedIds.has(id))) editor.select(new Set(id ? [id] : []));
  };

  return (
    <ContextMenu onOpenChange={(isOpening) => isOpening && selectForMenu()}>
      <ContextMenu.Trigger<"div">
        ref={(element) => (area = element)}
        onPointerDown={(e) => (pressed = e.target)}
        onContextMenu={(e) => (pressed = e.target)}
        onClick={select}
        data-tiles={isEditing() ? "editing" : "viewing"}
        class="relative min-h-0 flex-1 overflow-hidden bg-surface"
      >
        <div ref={(element) => (container = element)} class="h-full w-full" />
        <For each={slots()}>
          {({ id, element }) => (
            <Portal mount={element}>
              <Tile id={id} view={view} />
            </Portal>
          )}
        </For>
        <Show when={isEditing()}>
          <EditingFrame />
        </Show>
      </ContextMenu.Trigger>
      <EditMenu editor={editor} onPaste={() => void view.paste()} />
      {dialog()}
    </ContextMenu>
  );
}

/** One tile. What is on it is drawn by `TileCanvas`. */
function Tile(props: { id: string; view: GridView }) {
  const id = untrack(() => props.id);
  const view = untrack(() => props.view);
  let canvas: HTMLCanvasElement | undefined;
  const widget = editorState(view.editor, ({ document }) => document.widgets.find((other) => other.id === id));
  const isSelected = editorState(view.editor, ({ selectedIds }) => selectedIds.has(id));
  const title = createMemo(() => {
    const current = widget();
    return current && tileTitle(current);
  });
  onSettled(() => (canvas ? view.mountTile(id, canvas) : undefined));

  return (
    <div data-tile={id} class="relative h-full w-full select-none">
      <canvas
        ref={(element) => (canvas = element)}
        role="group"
        aria-label={title()}
        onMouseMove={({ offsetX: x, offsetY: y }) => view.movePointer(id, { x, y })}
        onMouseLeave={() => view.movePointer(id, null)}
        onClick={({ target, currentTarget, offsetX: x, offsetY: y }) => {
          if (target === currentTarget) view.press(id, { x, y }); // Not for the buttons below.
        }}
        class="absolute inset-0 h-full w-full"
      >
        <Show when={widget()}>{(widget) => <TileContents view={view} widget={widget()} isSelected={isSelected()} />}</Show>
      </canvas>
      <Show when={isSelected()}>
        <div aria-hidden="true" class="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-accent" />
      </Show>
    </div>
  );
}

/** What is on the tile, for the keyboard and for screen readers. Browsers do not show what is inside a canvas, but can focus it. */
function TileContents(props: { view: GridView; widget: Widget; isSelected: boolean }) {
  const view = untrack(() => props.view);
  const isEditing = editorState(view.editor, (state) => state.isEditing);
  return (
    <Show when={isEditing()} fallback={<TileControls view={view} widget={props.widget} />}>
      {/* The click selects the tile, like one with the mouse. The selection itself shows where the focus is. */}
      <button type="button" aria-pressed={ariaPressed(props.isSelected)} onFocus={() => view.editor.select(new Set([props.widget.id]))}>
        Edit {tileTitle(props.widget)}
      </button>
    </Show>
  );
}

function TileControls(props: { view: GridView; widget: Widget }) {
  const view = untrack(() => props.view);
  const tick = createReadingsTick();
  const controls = createMemo(() => {
    tick();
    return view.controlsOf(props.widget);
  });
  return (
    <>
      <For each={controls()} keyed={false}>
        {(control) => (
          <button
            type="button"
            aria-pressed={ariaPressed(control().isOn)}
            onFocus={() => view.showFocus(props.widget.id, control().rect)}
            onBlur={() => view.showFocus(props.widget.id, null)}
            onClick={() => view.press(props.widget.id, { x: control().rect.x + 1, y: control().rect.y + 1 })}
          >
            {control().label}
          </button>
        )}
      </For>
      <Readings widgets={[props.widget]} />
    </>
  );
}
