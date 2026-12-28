import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { cn } from "@/lib/cn";
import { hexToHsva, hsvaToHex, normalizeHexColor, type Hsva } from "@/lib/color";
import { clamp } from "@/lib/values";
import { Icon } from "./icon";
import { CloseIcon } from "./icons";
import { BARE_INPUT, FADE, FOCUS_RING, INPUT_BOX, PANEL_FIELD } from "./styles";

const CHECKERBOARD: JSX.CSSProperties = { background: "repeating-conic-gradient(#2d2d2d 0% 25%, #1b1b1b 0% 50%) 0 0 / 8px 8px" };
const RAINBOW = "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)";
const MIXED_SWATCH = "linear-gradient(135deg, #525252 50%, #262626 50%)";
const NONE_SWATCH = "linear-gradient(135deg, transparent 44%, #525252 44%, #525252 56%, transparent 56%)";
const THUMB = "pointer-events-none absolute rounded-[1px] border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]";

/**
 * Greys, then one hue per column: red, orange, amber, yellow, green, teal, cyan, blue, violet, magenta.
 * Each column fades in even OKLab steps, from the pure color to its palest tint.
 */
const PRESETS = [
  ["#ffffff", "#dbdbdb", "#b8b8b8", "#9c9c9c", "#808080", "#636363", "#464646", "#222222", "#141414", "#000000"],
  ["#ff0000", "#ff6a00", "#ffbf00", "#ffff00", "#00ff00", "#00ffb3", "#00ffff", "#0080ff", "#8000ff", "#ff00ff"],
  ["#ff5346", "#ff8642", "#ffc947", "#fffe57", "#5bfc5c", "#55fcbf", "#5cfbfe", "#4796ff", "#9256ff", "#ff59fb"],
  ["#ff7a6e", "#ffa066", "#ffd368", "#fffc7b", "#80f984", "#78f9ca", "#81f7fd", "#70aaff", "#a67fff", "#ff80f5"],
  ["#ff9a94", "#ffb885", "#ffdd83", "#fffa97", "#9cf5a5", "#92f6d5", "#9cf3fc", "#94bdff", "#bca3ff", "#ffa0ef"],
  ["#ffb8b8", "#ffd0a3", "#ffe69c", "#fff8b0", "#b5f0c2", "#a8f2e0", "#b3eefb", "#b8d0ff", "#d4c5ff", "#ffbde8"],
].flat();

const unit = (n: number) => clamp(n, 0, 1);

type ElementEvent<E extends Event> = E & { readonly currentTarget: HTMLElement };

/** Follows the pointer while it is pressed. Reports its position as fractions of the element's size. */
function dragHandlers(onMove: (x: number, y: number) => void) {
  const report = (e: ElementEvent<PointerEvent>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    onMove(unit((e.clientX - left) / width), unit((e.clientY - top) / height));
  };
  return {
    onPointerDown(e: ElementEvent<PointerEvent>) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      report(e);
    },
    onPointerMove(e: ElementEvent<PointerEvent>) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) report(e);
    },
  };
}

/** Which way an arrow key points, as [right, up]. */
function arrowDirection(e: KeyboardEvent): [number, number] | null {
  const direction = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as const)[e.key];
  if (!direction) return null;
  e.preventDefault();
  return [...direction];
}

function Slider(props: {
  label: string;
  /** From 0 to 1. */
  value: number;
  /** What a value of 1 is called, such as 360 degrees. The steps use the same unit. */
  max: number;
  unit: string;
  step: number;
  fastStep: number;
  thumbColor: string;
  style: JSX.CSSProperties;
  overlay?: string;
  onChange: (value: number) => void;
}) {
  const shown = () => Math.round(props.value * props.max);
  return (
    <div
      role="slider"
      aria-label={props.label}
      aria-valuemin={0}
      aria-valuemax={props.max}
      aria-valuenow={shown()}
      aria-valuetext={`${shown()}${props.unit}`}
      tabindex={0}
      {...dragHandlers((x) => props.onChange(x))}
      onKeyDown={(e) => {
        const direction = arrowDirection(e);
        if (direction) props.onChange(props.value + ((direction[0] + direction[1]) * (e.shiftKey ? props.fastStep : props.step)) / props.max);
      }}
      class={cn("relative h-3.5 w-full cursor-ew-resize touch-none select-none rounded-[2px]", FOCUS_RING)}
      style={props.style}
    >
      <Show when={props.overlay}>
        <div aria-hidden="true" class="pointer-events-none absolute inset-0 rounded-[2px]" style={{ background: props.overlay }} />
      </Show>
      <span
        aria-hidden="true"
        class={cn(THUMB, "top-0 size-3.5")}
        style={{ left: `calc(${props.value} * (100% - 14px))`, "background-color": props.thumbColor }}
      />
    </div>
  );
}

/** A hex code cannot tell the hue of a grey, so that comes from the previous color. */
const withKnownHue = (color: Hsva, previous: Hsva | undefined): Hsva => (color.s === 0 && previous ? { ...color, h: previous.h } : color);

function ColorPicker(props: { value: string; isSet: boolean; onChange: (hex: string) => void }) {
  const presets = createUniqueId();
  /** What was picked is kept for as long as it matches `value`, because hex codes are less precise. */
  const [color, setColor] = createSignal<Hsva>((previous) =>
    previous && hsvaToHex(previous) === normalizeHexColor(props.value) ? previous : withKnownHue(hexToHsva(props.value), previous),
  );
  const pick = (changes: Partial<Hsva>) => {
    const next = { ...color(), ...changes };
    setColor(next);
    props.onChange(hsvaToHex(next));
  };
  const hueColor = () => `hsl(${Math.round(color().h)}, 100%, 50%)`;
  const opaque = () => hsvaToHex({ ...color(), a: 1 });
  const saturation = () => Math.round(color().s * 100);
  const brightness = () => Math.round(color().v * 100);

  return (
    <div class="flex flex-col gap-2.5">
      <div
        role="slider"
        aria-label="Color saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation()}
        aria-valuetext={`Saturation ${saturation()}%, brightness ${brightness()}%`}
        tabindex={0}
        {...dragHandlers((x, y) => pick({ s: x, v: 1 - y }))}
        onKeyDown={(e) => {
          const direction = arrowDirection(e);
          const step = e.shiftKey ? 0.1 : 0.02;
          if (direction) pick({ s: unit(color().s + direction[0] * step), v: unit(color().v + direction[1] * step) });
        }}
        class={cn("relative h-36 w-full cursor-crosshair touch-none select-none rounded-[2px]", FOCUS_RING)}
        style={{ "background-color": hueColor() }}
      >
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-0 rounded-[2px]"
          style={{ background: "linear-gradient(to bottom, transparent, #000000), linear-gradient(to right, #ffffff, transparent)" }}
        />
        <span
          aria-hidden="true"
          class={cn(THUMB, "size-3 -translate-x-1/2 -translate-y-1/2")}
          style={{ left: `${color().s * 100}%`, top: `${(1 - color().v) * 100}%`, "background-color": opaque() }}
        />
      </div>

      <Slider
        label="Hue"
        value={color().h / 360}
        max={360}
        unit="°"
        step={3}
        fastStep={15}
        thumbColor={hueColor()}
        style={{ background: RAINBOW }}
        // Past either end it continues at the other one. Dragging can reach 1 itself.
        onChange={(hue) => pick({ h: (hue < 0 || hue > 1 ? (hue + 1) % 1 : hue) * 360 })}
      />
      <Slider
        label="Opacity"
        value={color().a}
        max={100}
        unit="%"
        step={2}
        fastStep={10}
        thumbColor={hsvaToHex(color())}
        style={CHECKERBOARD}
        overlay={`linear-gradient(to right, transparent, ${opaque()})`}
        onChange={(alpha) => pick({ a: unit(alpha) })}
      />

      <div role="radiogroup" aria-label="Color presets" class="grid grid-cols-10 gap-1 pt-0.5">
        <For each={PRESETS}>
          {(preset) => (
            <input
              type="radio"
              name={presets}
              aria-label={preset}
              checked={props.isSet && color().a > 0 && preset === opaque()}
              onChange={() => pick({ ...withKnownHue(hexToHsva(preset), color()), a: color().a || 1 })}
              class={cn(
                "h-5 w-full cursor-pointer appearance-none rounded-[2px] transition-transform checked:ring-1 checked:ring-white checked:ring-offset-1 checked:ring-offset-surface-dialog hover:scale-110",
                FOCUS_RING,
              )}
              style={{ "background-color": preset }}
            />
          )}
        </For>
      </div>
    </div>
  );
}

/** Text field for a hex colour, with a swatch that opens the picker. */
export function ColorField(props: {
  id: string;
  label: string;
  /** Null means no colour, undefined means that the edited items differ. */
  value: string | null | undefined;
  /** Where the picker starts when there is no colour yet. */
  fallback: string;
  canClear: boolean;
  /** Called with an empty string when the colour is cleared. */
  onChange: (value: string) => void;
}) {
  /** What is being typed, which is not always a valid color. */
  const [draft, setDraft] = createSignal<string | null>(null);
  const change = (next: string) => {
    setDraft(null);
    props.onChange(next);
  };

  return (
    <Popover placement="bottom-end" gutter={6} overflowPadding={8}>
      <div class={cn(PANEL_FIELD, INPUT_BOX, "gap-0.5")}>
        <Popover.Trigger
          aria-label={`Pick ${props.label.toLowerCase()}`}
          class={cn("flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px]", FOCUS_RING)}
        >
          <span class="relative size-4 overflow-hidden rounded-[2px]" style={props.value ? CHECKERBOARD : { background: "#151515" }}>
            <span class="absolute inset-0" style={{ background: props.value ?? (props.value === null ? NONE_SWATCH : MIXED_SWATCH) }} />
          </span>
        </Popover.Trigger>

        <input
          id={props.id}
          type="text"
          spellcheck="false"
          autocomplete="off"
          value={draft() ?? props.value ?? ""}
          placeholder={props.value === undefined ? "Mixed" : props.canClear ? "None" : props.fallback}
          onInput={(e) => {
            const text = e.currentTarget.value;
            setDraft(text);
            const next = props.canClear && text.trim() === "" ? "" : normalizeHexColor(text);
            if (next !== null) props.onChange(next);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          class={cn(BARE_INPUT, "font-mono placeholder:font-sans")}
        />

        <Show when={props.canClear && props.value !== null}>
          <button
            type="button"
            aria-label={`Clear ${props.label.toLowerCase()}`}
            onClick={() => change("")}
            class={cn(
              "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-neutral-400 hover:text-neutral-100",
              FOCUS_RING,
            )}
          >
            <Icon icon={CloseIcon} size={12} />
          </button>
        </Show>
      </div>

      <Popover.Portal>
        <Popover.Content
          aria-label={props.label}
          class={cn("z-50 w-64 rounded-[2px] bg-surface-dialog p-2.5 shadow-xl shadow-black/50 outline-none", FADE)}
        >
          <ColorPicker value={props.value ?? props.fallback} isSet={Boolean(props.value)} onChange={change} />
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}
