import "dockview/dist/styles/dockview.css";
import { ContextMenu } from "@kobalte/core/context-menu";
import { Portal } from "@solidjs/web";
import { createDockview, themeDark, type DockviewTheme } from "dockview";
import { createMemo, createSignal, For, onSettled, Show, untrack } from "solid-js";
import { ariaPressed, createReadingsTick, Readings } from "@/features/schematic/canvas/canvas-contents";
import { EditMenu } from "@/features/schematic/canvas/canvas-menu";
import { createEnableEditDialog } from "@/features/schematic/canvas/enable-edit-dialog";
import { editorState } from "@/features/schematic/editor-state";
import { ChartToolbar } from "@/features/schematic/chart-toolbar";
import type { Widget } from "@/features/schematic/widgets/registry";
import { toggled } from "@/lib/values";
import { tileTitle, type GridView } from "./grid-view";

const THEME: DockviewTheme = { ...themeDark, name: "praxis", className: "dockview-theme-dark dockview-theme-praxis" };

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

const createGrip = () =>
  createElement("hidden w-fit rounded-sm bg-popup ring-1 ring-line-strong px-2 py-1 text-[13px] text-neutral-200 [.dv-tab-ghost-drag_&]:block");
const createEmpty = () =>
  createElement("flex h-full items-center justify-center text-[13px] text-neutral-400 select-none", "Drop channels here to make a chart");

function tileIdAt(target: EventTarget | null): string | undefined {
  const element = target instanceof Element ? target.closest<HTMLElement>("[data-tile], [data-tab-panel-id]") : null;
  return element?.dataset.tile ?? element?.dataset.tabPanelId;
}

export function GridTiles(props: { view: GridView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const isEditing = editorState(editor, (state) => state.isEditing);
  let area: HTMLElement | undefined;
  let container: HTMLElement | undefined;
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
      defaultTabComponent: "grip",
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
    const unmount = view.mount(api, area, ask);
    let locked: boolean | undefined;
    const syncLock = () => {
      const next = !editor.getState().isEditing;
      if (next === locked) return;
      locked = next;
      api.updateOptions({ locked });
    };
    const stopWatching = editor.subscribe(syncLock);
    syncLock();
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
              <Tile id={id} view={view} isEditing={isEditing()} />
            </Portal>
          )}
        </For>
        <Show when={isEditing()}>
          <div aria-hidden="true" class="pointer-events-none absolute inset-0 z-10 ring-[1.5px] ring-inset ring-accent" />
        </Show>
      </ContextMenu.Trigger>
      <EditMenu editor={editor} onPaste={() => void view.paste()} />
      {dialog()}
    </ContextMenu>
  );
}

function Tile(props: { id: string; view: GridView; isEditing: boolean }) {
  const id = untrack(() => props.id);
  const view = untrack(() => props.view);
  let canvas: HTMLCanvasElement | undefined;
  const widget = editorState(view.editor, ({ document }) => document.widgets.find((other) => other.id === id));
  const isSelected = editorState(view.editor, ({ selectedIds }) => selectedIds.has(id));
  const chart = () => {
    const current = widget();
    return current?.kind === "chart" && !props.isEditing ? current : undefined;
  };
  const title = () => {
    const current = widget();
    return current && tileTitle(current);
  };
  onSettled(() => (canvas ? view.mountTile(id, canvas) : undefined));

  return (
    <div data-tile={id} class="group/chart relative h-full w-full select-none">
      <canvas
        ref={(element) => (canvas = element)}
        role="group"
        aria-label={title()}
        onMouseMove={({ offsetX: x, offsetY: y }) => view.movePointer(id, { x, y })}
        onMouseLeave={() => view.movePointer(id, null)}
        onMouseDown={(e) => view.startDrag(id, e)}
        onDblClick={() => view.doubleClick(id)}
        onClick={({ target, currentTarget, offsetX: x, offsetY: y, detail }) => {
          if (target === currentTarget) view.click(id, { x, y }, detail);
        }}
        class="absolute inset-0 h-full w-full"
      >
        <Show when={widget()}>
          {(widget) => <TileContents view={view} widget={widget()} isEditing={props.isEditing} isSelected={isSelected()} />}
        </Show>
      </canvas>
      <Show when={chart()}>
        {(chart) => (
          <ChartToolbar
            chart={chart()}
            chartTime={view.chartTime}
            gestures={view.gestures}
            onLegend={(showLegend) => view.editor.edit({ showLegend }, new Set([id]))}
          />
        )}
      </Show>
      <Show when={isSelected()}>
        <div aria-hidden="true" class="pointer-events-none absolute inset-0 z-10 ring-1 ring-inset ring-accent" />
      </Show>
    </div>
  );
}

function TileContents(props: { view: GridView; widget: Widget; isEditing: boolean; isSelected: boolean }) {
  const view = untrack(() => props.view);
  return (
    <Show when={props.isEditing} fallback={<TileControls view={view} widget={props.widget} />}>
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
            onClick={() => view.pressControl(props.widget.id, control())}
          >
            {control().label}
          </button>
        )}
      </For>
      <Readings widgets={[props.widget]} />
    </>
  );
}
