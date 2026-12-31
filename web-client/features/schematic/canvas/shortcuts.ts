import { canTurn } from "../editing/arrange.ts";
import type { SchematicEditor } from "../editing/editor.ts";
import { timelineShortcut } from "../../timeline/shortcuts.ts";
import type { Axis } from "../model/geometry.ts";
import { snapToGrid } from "../model/steps.ts";
import type { CanvasView } from "./canvas-view.ts";

type Action = () => void;

const TEXT_FIELDS = 'input, textarea, select, [contenteditable="true"]';
const POPUPS = '[role="dialog"], [role="menu"], [role="menuitem"]';
const IGNORED = `${TEXT_FIELDS}, ${POPUPS}`;
// A row in a tree, slider, or resize separator handles its own arrow keys and spacebar.
const IGNORED_BY_EDITING = `${IGNORED}, [data-tree-row], [role="slider"], [role="separator"]`;
const IGNORED_BY_ESCAPE = `${TEXT_FIELDS}, ${POPUPS}, [role="listbox"], [role="option"]`;
const IGNORED_BY_SPACE = `${TEXT_FIELDS}, ${POPUPS}, button, a, [role="button"], [role="slider"], [role="separator"]`;

const NUDGE: Record<string, readonly [Axis, number]> = {
  ArrowLeft: ["x", -1],
  ArrowRight: ["x", 1],
  ArrowUp: ["y", -1],
  ArrowDown: ["y", 1],
};
const FAST_NUDGE = { steps: 5, pixels: 10 };

export function shortcutFor(view: CanvasView, e: KeyboardEvent): Action | undefined {
  if (e.defaultPrevented) return undefined;
  if (e.code === "Space" && view.editor.getState().isEditing) return isIn(e, IGNORED_BY_SPACE) ? undefined : () => view.setSpaceHeld(true);
  if (view.isDragging && e.code !== "Escape") return undefined;
  const shared = editorShortcut(view.editor, e);
  if (shared || isIn(e, IGNORED)) return shared;
  const isForWidgets = view.editor.getState().isEditing && !isIn(e, IGNORED_BY_EDITING);
  if (isForWidgets && e.key.toLowerCase() === "g" && !e.repeat && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return snapToGrid.toggle;
  return zoomShortcut(view, e) ?? (isForWidgets ? widgetShortcut(view, e) : undefined);
}

export function editorShortcut(editor: SchematicEditor, e: KeyboardEvent): Action | undefined {
  if (e.defaultPrevented) return undefined;
  // An open popup closes first, also when the focus is not in it.
  if (e.code === "Escape") return isIn(e, IGNORED_BY_ESCAPE) || document.querySelector(POPUPS) ? undefined : () => editor.select(new Set());
  if (isIn(e, IGNORED)) return undefined;
  const key = e.key.toLowerCase();
  if (key === "e" && !e.repeat && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return () => editor.toggleEditing();
  if (isIn(e, e.code === "Space" ? IGNORED_BY_SPACE : IGNORED_BY_EDITING)) return undefined;
  if (!editor.getState().isEditing) return timelineShortcut(e);
  if (hasCommandKey(e) && key === "a") return () => editor.selectAll();
  if (hasCommandKey(e) && key === "z") return () => (e.shiftKey ? editor.redo() : editor.undo());
  if (hasCommandKey(e) && key === "y" && !e.shiftKey) return () => editor.redo();
  if (editor.getState().selectedIds.size === 0) return undefined;
  if (e.key === "Delete" || e.key === "Backspace") return () => editor.deleteSelected();
  if (editor.selectedWidgets.length === 0 || !hasCommandKey(e)) return undefined;
  const hasSelectedText = Boolean(window.getSelection()?.toString());
  if (key === "d") return () => editor.duplicateSelected();
  if (key === "c" && !hasSelectedText) return () => editor.copySelected();
  if (key === "x" && !hasSelectedText) return () => editor.cutSelected();
  return undefined;
}

const isIn = (e: KeyboardEvent, selector: string) => e.target instanceof Element && e.target.closest(selector) !== null;

export const acceptsPaste = () => !document.activeElement?.closest(IGNORED);

const hasCommandKey = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey;

function zoomShortcut(view: CanvasView, e: KeyboardEvent): Action | undefined {
  if (hasCommandKey(e)) {
    if (["+", "="].includes(e.key) || ["Equal", "NumpadAdd"].includes(e.code)) return () => view.zoom("in");
    if (["-", "_"].includes(e.key) || ["Minus", "NumpadSubtract"].includes(e.code)) return () => view.zoom("out");
    if (!e.shiftKey && (e.key === "0" || e.code === "Digit0")) return () => view.resetZoom();
  } else if (e.shiftKey && !e.altKey) {
    if (e.code === "Digit1") return () => view.zoomToFit("all");
    if (e.code === "Digit2") return () => view.zoomToFit("selection");
  }
  return undefined;
}

function widgetShortcut(view: CanvasView, e: KeyboardEvent): Action | undefined {
  const { editor } = view;
  if (editor.selectedWidgets.length === 0) return undefined;
  if (hasCommandKey(e)) {
    if (e.code === "BracketRight" || "]}".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "front" : "forward");
    if (e.code === "BracketLeft" || "[{".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "back" : "backward");
  } else if (!e.altKey && canTurn(editor.selectedWidgets)) {
    const key = e.key.toLowerCase();
    if (key === "r") return () => editor.turnSelected(e.shiftKey ? "counterclockwise" : "clockwise");
    if (key === "h" && e.shiftKey) return () => editor.turnSelected("flipHorizontal");
    if (key === "v" && e.shiftKey) return () => editor.turnSelected("flipVertical");
  }
  if (!Object.hasOwn(NUDGE, e.key)) return undefined;
  const [axis, direction] = NUDGE[e.key];
  const step = e.shiftKey ? (snapToGrid.isOn() ? FAST_NUDGE.steps : FAST_NUDGE.pixels) : 1;
  return () => view.nudge(axis, direction * step);
}
