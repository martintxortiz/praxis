import { createSignal, For, onSettled } from "solid-js";
import { ModalDialog } from "./ui/dialog";
import { formatShortcut } from "./ui/menu";

interface ShortcutGroup {
  readonly title: string;
  readonly rows: readonly (readonly [action: string, keys: string])[];
}

const SHORTCUTS: readonly ShortcutGroup[] = [
  {
    title: "Everywhere",
    rows: [
      ["Search", "Ctrl+K"],
      ["Show or hide the sidebar", "Ctrl+B"],
      ["Keyboard shortcuts", "?"],
    ],
  },
  {
    title: "Time",
    rows: [
      ["Pause or play", "Space"],
      ["Go live", "Shift+L"],
      ["Go to the start or the end", "Home / End"],
      ["Back or forward 100 ms", "← / →"],
      ["Back or forward 10 ms", "Shift+← / →"],
      ["Back or forward 500 ms", "Alt+← / →"],
      ["Play faster or slower", "Shift+↑ / ↓"],
    ],
  },
  {
    title: "Charts",
    rows: [
      ["Go to a time", "Click"],
      ["Move", "Drag"],
      ["Zoom the time", "Scroll"],
      ["Zoom the values", "Shift+scroll"],
      ["Zoom to an area", "Z"],
      ["Inspect", "Shift+drag"],
      ["Reset view", "R or double click"],
    ],
  },
  {
    title: "Arrange",
    rows: [
      ["Snap to grid", "G"],
      ["Move by 1 step", "Arrow keys"],
      ["Move faster", "Shift+arrow keys"],
      ["Drag without snapping", "Alt+drag"],
      ["Move in a straight line", "Shift+drag"],
      ["Rotate", "R"],
      ["Flip horizontal or vertical", "Shift+H / Shift+V"],
      ["Bring forward or send backward", "Ctrl+] / Ctrl+["],
    ],
  },
  {
    title: "Fields",
    rows: [
      ["Change a number", "Drag"],
      ["Change it faster", "Shift+drag"],
      ["Put the old value back", "Esc"],
    ],
  },
  {
    title: "Edit",
    rows: [
      ["Edit mode", "E"],
      ["Undo", "Ctrl+Z"],
      ["Redo", "Ctrl+Y"],
      ["Cut, copy, paste", "Ctrl+X / C / V"],
      ["Duplicate", "Ctrl+D"],
      ["Delete", "Del"],
      ["Select everything", "Ctrl+A"],
      ["Select an area", "Shift+drag"],
      ["Rename", "Double click"],
      ["Move the view", "Space+drag"],
    ],
  },
  {
    title: "View",
    rows: [
      ["Fit everything", "Shift+1"],
      ["Fit the selection", "Shift+2"],
      ["Zoom to 100%", "Ctrl+0"],
      ["Zoom in or out", "Ctrl++ / Ctrl+-"],
    ],
  },
];

const [isShown, setShown] = createSignal(false);
export const showShortcuts = () => void setShown(true);

const IGNORED = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]';

export function ShortcutsDialog() {
  onSettled(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.defaultPrevented || (e.target instanceof Element && e.target.closest(IGNORED))) return;
      e.preventDefault();
      showShortcuts();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  return (
    <ModalDialog isOpen={isShown()} onClose={() => setShown(false)} title="Keyboard shortcuts">
      <div class="gap-8 px-2 pt-2 sm:columns-2">
        <For each={SHORTCUTS}>
          {({ title, rows }) => (
            <section class="mb-4 break-inside-avoid last:mb-0">
              <h3 class="pb-1 text-xs text-neutral-400 uppercase">{title}</h3>
              <dl>
                <For each={rows}>
                  {([action, keys]) => (
                    <div class="flex h-6.5 items-center justify-between gap-4">
                      <dt class="text-neutral-200">{action}</dt>
                      <dd class="shrink-0 text-neutral-400">{formatShortcut(keys)}</dd>
                    </div>
                  )}
                </For>
              </dl>
            </section>
          )}
        </For>
      </div>
    </ModalDialog>
  );
}
