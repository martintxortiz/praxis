import type { JSX } from "@solidjs/web";
import { createSignal, onCleanup, untrack } from "solid-js";
import { cn } from "@/lib/cn";
import { createStored } from "@/lib/follow";
import { writeStored } from "@/lib/storage";
import { clamp, isFiniteNumber } from "@/lib/values";

export interface PanelSize {
  readonly storageKey: string;
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

const RESERVED = 232;
const KEYBOARD_STEP = 16;

const SIDES = {
  left: {
    arrows: ["ArrowRight", "ArrowLeft"],
    border: "border-r",
    handle: "inset-y-0 -right-2.25 w-3 cursor-col-resize",
    hairline: "inset-y-0 right-2 w-px",
  },
  right: {
    arrows: ["ArrowLeft", "ArrowRight"],
    border: "border-l",
    handle: "inset-y-0 -left-2.25 w-3 cursor-col-resize",
    hairline: "inset-y-0 left-2 w-px",
  },
  bottom: {
    arrows: ["ArrowUp", "ArrowDown"],
    border: "border-t",
    handle: "inset-x-0 -top-2.25 h-3 cursor-row-resize",
    hairline: "inset-x-0 top-2 h-px",
  },
} as const;

export function ResizablePanel(props: {
  label: string;
  side: "left" | "right" | "bottom";
  size: PanelSize;
  maxSize: string;
  collapsed?: boolean;
  hidden?: boolean;
  onClose?: () => void;
  children: JSX.Element;
}) {
  let panel: HTMLElement | undefined;
  const isBottom = () => props.side === "bottom";
  const stored = createStored(
    untrack(() => props.size.storageKey),
    (raw) => {
      const { initial, min, max } = props.size;
      return isFiniteNumber(raw) && raw > 0 ? clamp(raw, min, max) : initial;
    },
  );
  const [draggedSize, setDraggedSize] = createSignal<number | null>(null);
  const size = () => draggedSize() ?? stored();
  // A panel that is dragged to less than half of its smallest size closes when it is let go.
  const isClosing = () => draggedSize() === 0;
  const save = (value: number) => writeStored(props.size.storageKey, value);
  let grabOffset = 0;

  const fit = (value: number) => {
    const { min, max } = props.size;
    return clamp(value, min, Math.min(max, (isBottom() ? window.innerHeight : window.innerWidth) - RESERVED));
  };
  const sizeAt = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }) => {
    const { left = 0, right = 0, bottom = 0 } = panel?.getBoundingClientRect() ?? {};
    if (isBottom()) return bottom - clientY;
    return props.side === "left" ? clientX - left : right - clientX;
  };
  const currentSize = () => panel?.getBoundingClientRect()[isBottom() ? "height" : "width"] ?? props.size.initial;
  const stopDragging = (isKept: boolean) => {
    window.removeEventListener("keydown", cancelOnEscape, true);
    const dragged = draggedSize();
    if (dragged === null) return;
    if (isKept && dragged === 0) props.onClose?.();
    else if (isKept) save(Math.round(currentSize()));
    setDraggedSize(null);
  };
  const cancelOnEscape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    stopDragging(false);
  };
  onCleanup(() => window.removeEventListener("keydown", cancelOnEscape, true));
  const style = (): JSX.CSSProperties => {
    if (props.collapsed) return {};
    if (isBottom()) return { height: `${size()}px`, "max-height": props.maxSize };
    // The left panel gives way in a narrow window, but not below its smallest size.
    return {
      width: `${size()}px`,
      "min-width": props.side === "left" && !isClosing() ? `${props.size.min}px` : undefined,
      "max-width": props.maxSize,
    };
  };

  return (
    <aside
      ref={(element) => (panel = element)}
      aria-label={props.label}
      data-side={props.side}
      class={cn("group/panel relative flex min-h-0 flex-col border-line", props.side === "left" ? "shrink" : "shrink-0", SIDES[props.side].border)}
      style={style()}
      hidden={props.hidden}
    >
      <div class={isClosing() ? "hidden" : "contents"}>{props.children}</div>
      <div
        hidden={props.collapsed}
        role="separator"
        tabindex={0}
        aria-orientation={isBottom() ? "horizontal" : "vertical"}
        aria-label={`Resize ${props.label.toLowerCase()}`}
        aria-valuenow={Math.round(size())}
        aria-valuemin={props.size.min}
        aria-valuemax={props.size.max}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          grabOffset = currentSize() - sizeAt(e);
          setDraggedSize(currentSize());
          window.addEventListener("keydown", cancelOnEscape, true);
        }}
        onPointerMove={(e) => {
          if (draggedSize() === null) return;
          const next = sizeAt(e) + grabOffset;
          setDraggedSize(props.onClose && next < props.size.min / 2 ? 0 : fit(next));
        }}
        onLostPointerCapture={() => stopDragging(true)}
        onDblClick={() => save(props.size.initial)}
        onKeyDown={(e) => {
          const [bigger, smaller] = SIDES[props.side].arrows;
          if (![bigger, smaller, "Home"].includes(e.key)) return;
          e.preventDefault();
          save(fit(e.key === "Home" ? props.size.initial : currentSize() + (e.key === bigger ? KEYBOARD_STEP : -KEYBOARD_STEP)));
        }}
        class={cn("group absolute z-10 touch-none select-none focus-visible:outline-none", SIDES[props.side].handle)}
      >
        <div
          class={cn(
            "absolute",
            SIDES[props.side].hairline,
            draggedSize() === null ? "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent-light" : "bg-accent",
          )}
        />
      </div>
    </aside>
  );
}
