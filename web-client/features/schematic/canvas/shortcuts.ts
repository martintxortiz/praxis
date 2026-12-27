import type { SchematicEditor } from "../editing/editor.ts";
import { symbolOf } from "../widgets/symbol.ts";
import type { CanvasView } from "./canvas-view.ts";

type Action = () => void;

/** Keys pressed here belong to the control that has the focus, not to the canvas. */
const TEXT_FIELDS = 'input, textarea, select, [contenteditable="true"]';
const POPUPS = '[role="dialog"], [role="menu"], [role="menuitem"]';
const IGNORED_BY_PASTING = `${TEXT_FIELDS}, ${POPUPS}`;
const IGNORED_BY_EDITING = `${TEXT_FIELDS}, ${POPUPS}, [data-tree-row]`;
const IGNORED_BY_ESCAPE = `${TEXT_FIELDS}, ${POPUPS}, [role="listbox"], [role="option"]`;
const IGNORED_BY_SPACE = `${TEXT_FIELDS}, ${POPUPS}, button, a, [role="button"]`;

const NUDGE: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const FAST_NUDGE = 10;

/** What a key press does, or undefined when the canvas does not use it. */
export function shortcutFor(view: CanvasView, e: KeyboardEvent): Action | undefined {
  if (e.defaultPrevented) return undefined;
  if (e.code === "Space") return isIn(e, IGNORED_BY_SPACE) ? undefined : () => view.setSpaceHeld(true);
  if (view.isDragging && e.code !== "Escape") return undefined;
  const shared = editorShortcut(view.editor, e);
  if (shared || isIn(e, IGNORED_BY_EDITING)) return shared;
  return zoomShortcut(view, e) ?? (view.editor.getState().isEditing ? widgetShortcut(view, e) : undefined);
}

/** What a key press does in schematics and grids alike. */
export function editorShortcut(editor: SchematicEditor, e: KeyboardEvent): Action | undefined {
  if (e.defaultPrevented) return undefined;
  if (e.code === "Escape") return isIn(e, IGNORED_BY_ESCAPE) ? undefined : () => editor.select(new Set());
  if (isIn(e, IGNORED_BY_EDITING) || !editor.getState().isEditing) return undefined;
  const key = e.key.toLowerCase();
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

/** Pasting has an event of its own, which gives access to the clipboard without asking the user for permission. */
export const acceptsPaste = () => !document.activeElement?.closest(IGNORED_BY_PASTING);

/** Ctrl on Windows and Linux, Command on a Mac. */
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

/** What only makes sense on a canvas: stacking, turning and moving the selected widgets. */
function widgetShortcut(view: CanvasView, e: KeyboardEvent): Action | undefined {
  const { editor } = view;
  if (editor.selectedWidgets.length === 0) return undefined;
  if (hasCommandKey(e)) {
    if (e.code === "BracketRight" || "]}".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "front" : "forward");
    if (e.code === "BracketLeft" || "[{".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "back" : "backward");
  } else if (e.key.toLowerCase() === "r" && !e.altKey) {
    const isSymbol = editor.selectedWidgets.some((w) => w.kind === "symbol" && symbolOf(w));
    return isSymbol ? () => editor.rotateSelected(e.shiftKey ? -90 : 90) : undefined;
  }
  if (!Object.hasOwn(NUDGE, e.key)) return undefined;
  const [x, y] = NUDGE[e.key];
  const step = e.shiftKey ? FAST_NUDGE : 1;
  return () => view.nudge({ x: x * step, y: y * step });
}
