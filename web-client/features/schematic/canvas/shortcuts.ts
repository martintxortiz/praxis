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
  const isIn = (selector: string) => e.target instanceof Element && e.target.closest(selector) !== null;
  if (e.defaultPrevented) return undefined;
  if (e.code === "Escape") return isIn(IGNORED_BY_ESCAPE) ? undefined : () => view.editor.select(new Set());
  if (e.code === "Space") return isIn(IGNORED_BY_SPACE) ? undefined : () => view.setSpaceHeld(true);
  if (view.isDragging || isIn(IGNORED_BY_EDITING)) return undefined;
  return zoomShortcut(view, e) ?? (view.editor.getState().isEditing ? editShortcut(view, e) : undefined);
}

/** Pasting has an event of its own, which gives access to the clipboard without asking the user for permission. */
export const acceptsPaste = (view: CanvasView) => !view.isDragging && !document.activeElement?.closest(IGNORED_BY_PASTING);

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

function editShortcut(view: CanvasView, e: KeyboardEvent): Action | undefined {
  const { editor } = view;
  const key = e.key.toLowerCase();
  if (hasCommandKey(e) && key === "a") return () => editor.selectAll();
  if (hasCommandKey(e) && key === "z") return () => (e.shiftKey ? editor.redo() : editor.undo());
  if (hasCommandKey(e) && key === "y" && !e.shiftKey) return () => editor.redo();
  if (editor.getState().selectedIds.size === 0) return undefined;
  if (e.key === "Delete" || e.key === "Backspace") return () => editor.deleteSelected();

  // The rest is for widgets.
  if (editor.selectedWidgets.length === 0) return undefined;
  if (hasCommandKey(e)) {
    const hasSelectedText = Boolean(window.getSelection()?.toString());
    if (key === "d") return () => editor.duplicateSelected();
    if (key === "c" && !hasSelectedText) return () => editor.copySelected();
    if (key === "x" && !hasSelectedText) return () => editor.cutSelected();
    if (e.code === "BracketRight" || "]}".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "front" : "forward");
    if (e.code === "BracketLeft" || "[{".includes(e.key)) return () => editor.reorderSelected(e.shiftKey ? "back" : "backward");
  } else if (key === "r" && !e.altKey) {
    const isSymbol = editor.selectedWidgets.some((w) => w.kind === "symbol" && symbolOf(w));
    return isSymbol ? () => editor.rotateSelected(e.shiftKey ? -90 : 90) : undefined;
  }
  if (!Object.hasOwn(NUDGE, e.key)) return undefined;
  const [x, y] = NUDGE[e.key];
  const step = e.shiftKey ? FAST_NUDGE : 1;
  return () => view.nudge({ x: x * step, y: y * step });
}
