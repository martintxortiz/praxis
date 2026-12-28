import type { JSX } from "@solidjs/web";
import { createSignal, untrack } from "solid-js";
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

const ARROWS = { left: ["ArrowRight", "ArrowLeft"], right: ["ArrowLeft", "ArrowRight"], bottom: ["ArrowUp", "ArrowDown"] } as const;
const BORDERS = { left: "border-r", right: "border-l", bottom: "border-t" } as const;

export function ResizablePanel(props: {
  label: string;
  side: "left" | "right" | "bottom";
  size: PanelSize;
  maxSize: string;
  collapsed?: boolean;
  hidden?: boolean;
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
  const save = (value: number) => writeStored(props.size.storageKey, value);
  let grabOffset = 0;

  const fit = (value: number) => {
    const { min, max } = props.size;
    return clamp(value, min, Math.max(min, Math.min(max, (isBottom() ? window.innerHeight : window.innerWidth) - RESERVED)));
  };
  const sizeAt = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }) => {
    const { left = 0, right = 0, bottom = 0 } = panel?.getBoundingClientRect() ?? {};
    if (isBottom()) return bottom - clientY;
    return props.side === "left" ? clientX - left : right - clientX;
  };
  const currentSize = () => panel?.getBoundingClientRect()[isBottom() ? "height" : "width"] ?? props.size.initial;
  const stopDragging = () => {
    const dragged = draggedSize();
    if (dragged === null) return;
    save(dragged);
    setDraggedSize(null);
  };
  const style = (): JSX.CSSProperties => {
    if (props.collapsed) return {};
    return isBottom() ? { height: `${size()}px`, "max-height": props.maxSize } : { width: `${size()}px`, "max-width": props.maxSize };
  };

  return (
    <aside
      ref={(element) => (panel = element)}
      aria-label={props.label}
      class={cn("group/panel relative flex min-h-0 shrink-0 flex-col border-line", BORDERS[props.side])}
      style={style()}
      hidden={props.hidden}
    >
      {props.children}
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
        }}
        onPointerMove={(e) => {
          if (draggedSize() !== null) setDraggedSize(fit(sizeAt(e) + grabOffset));
        }}
        onLostPointerCapture={stopDragging}
        onDblClick={() => save(props.size.initial)}
        onKeyDown={(e) => {
          const [bigger, smaller] = ARROWS[props.side];
          if (![bigger, smaller, "Home"].includes(e.key)) return;
          e.preventDefault();
          save(fit(e.key === "Home" ? props.size.initial : currentSize() + (e.key === bigger ? KEYBOARD_STEP : -KEYBOARD_STEP)));
        }}
        class={cn(
          "group absolute z-10 touch-none select-none focus-visible:outline-none",
          isBottom() ? "inset-x-0 -top-2.25 h-3 cursor-row-resize" : "inset-y-0 w-3 cursor-col-resize",
          props.side === "left" && "-right-2.25",
          props.side === "right" && "-left-2.25",
        )}
      >
        <div
          class={cn(
            "absolute",
            isBottom() ? "inset-x-0 top-2 h-px" : "inset-y-0 w-px",
            props.side === "left" && "right-2",
            props.side === "right" && "left-2",
            draggedSize() === null ? "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" : "bg-accent",
          )}
        />
      </div>
    </aside>
  );
}
