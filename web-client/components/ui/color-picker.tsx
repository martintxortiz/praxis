"use client";

import { Popover } from "@base-ui/react/popover";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Close } from "@carbon/icons-react";
import { useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/cn";
import { hexToHsva, hsvaToHex, normalizeHexColor, type Hsva } from "@/lib/color";
import { clamp } from "@/lib/values";
import { BARE_INPUT, FADE, FOCUS_RING, INPUT_BOX, PANEL_FIELD } from "./styles";

const CHECKERBOARD: CSSProperties = { background: "repeating-conic-gradient(#2d2d2d 0% 25%, #1b1b1b 0% 50%) 0 0 / 8px 8px" };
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

/** Follows the pointer while it is pressed. Reports its position as fractions of the element's size. */
function dragHandlers(onMove: (x: number, y: number) => void) {
  const report = (e: PointerEvent<HTMLElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    onMove(unit((e.clientX - left) / width), unit((e.clientY - top) / height));
  };
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      report(e);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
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

function Slider({
  label,
  value,
  max,
  unit: unitName,
  step,
  fastStep,
  thumbColor,
  style,
  overlay,
  onChange,
}: {
  label: string;
  /** From 0 to 1. */
  value: number;
  /** What a value of 1 is called, such as 360 degrees. The steps use the same unit. */
  max: number;
  unit: string;
  step: number;
  fastStep: number;
  thumbColor: string;
  style: CSSProperties;
  overlay?: string;
  onChange: (value: number) => void;
}) {
  return (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(value * max)}
      aria-valuetext={`${Math.round(value * max)}${unitName}`}
      tabIndex={0}
      {...dragHandlers(onChange)}
      onKeyDown={(e) => {
        const direction = arrowDirection(e);
        if (direction) onChange(value + ((direction[0] + direction[1]) * (e.shiftKey ? fastStep : step)) / max);
      }}
      className={cn("relative h-3.5 w-full cursor-ew-resize touch-none select-none rounded-[2px]", FOCUS_RING)}
      style={style}
    >
      {overlay && <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-[2px]" style={{ background: overlay }} />}
      <span
        aria-hidden="true"
        className={cn(THUMB, "top-0 size-3.5")}
        style={{ left: `calc(${value} * (100% - 14px))`, backgroundColor: thumbColor }}
      />
    </div>
  );
}

function ColorPicker({ value, isSet, onChange }: { value: string; isSet: boolean; onChange: (hex: string) => void }) {
  const [picked, setPicked] = useState<Hsva>(() => hexToHsva(value));
  // A hex code cannot tell the hue of a grey, so what was picked is kept for as long as it matches `value`.
  const color = hsvaToHex(picked) === normalizeHexColor(value) ? picked : withKnownHue(hexToHsva(value), picked);
  const pick = (changes: Partial<Hsva>) => {
    const next = { ...color, ...changes };
    setPicked(next);
    onChange(hsvaToHex(next));
  };
  const hueColor = `hsl(${Math.round(color.h)}, 100%, 50%)`;
  const opaque = hsvaToHex({ ...color, a: 1 });

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="slider"
        aria-label="Color saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(color.s * 100)}
        aria-valuetext={`Saturation ${Math.round(color.s * 100)}%, brightness ${Math.round(color.v * 100)}%`}
        tabIndex={0}
        {...dragHandlers((x, y) => pick({ s: x, v: 1 - y }))}
        onKeyDown={(e) => {
          const direction = arrowDirection(e);
          const step = e.shiftKey ? 0.1 : 0.02;
          if (direction) pick({ s: unit(color.s + direction[0] * step), v: unit(color.v + direction[1] * step) });
        }}
        className={cn("relative h-36 w-full cursor-crosshair touch-none select-none rounded-[2px]", FOCUS_RING)}
        style={{ backgroundColor: hueColor }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[2px]"
          style={{ background: "linear-gradient(to bottom, transparent, #000000), linear-gradient(to right, #ffffff, transparent)" }}
        />
        <span
          aria-hidden="true"
          className={cn(THUMB, "size-3 -translate-x-1/2 -translate-y-1/2")}
          style={{ left: `${color.s * 100}%`, top: `${(1 - color.v) * 100}%`, backgroundColor: opaque }}
        />
      </div>

      <Slider
        label="Hue"
        value={color.h / 360}
        max={360}
        unit="°"
        step={3}
        fastStep={15}
        thumbColor={hueColor}
        style={{ background: RAINBOW }}
        // Past either end it continues at the other one. Dragging can reach 1 itself.
        onChange={(hue) => pick({ h: (hue < 0 || hue > 1 ? (hue + 1) % 1 : hue) * 360 })}
      />
      <Slider
        label="Opacity"
        value={color.a}
        max={100}
        unit="%"
        step={2}
        fastStep={10}
        thumbColor={hsvaToHex(color)}
        style={CHECKERBOARD}
        overlay={`linear-gradient(to right, transparent, ${opaque})`}
        onChange={(alpha) => pick({ a: unit(alpha) })}
      />

      {/* One tab stop: the arrow keys move between the presets. */}
      <ToggleGroup aria-label="Color presets" value={isSet && color.a > 0 ? [opaque] : []} className="grid grid-cols-10 gap-1 pt-0.5">
        {PRESETS.map((preset) => (
          <Toggle
            key={preset}
            value={preset}
            aria-label={preset}
            onClick={() => pick({ ...withKnownHue(hexToHsva(preset), color), a: color.a || 1 })}
            className={cn(
              "h-5 w-full cursor-pointer rounded-[2px] transition-transform hover:scale-110 data-[pressed]:ring-1 data-[pressed]:ring-white data-[pressed]:ring-offset-1 data-[pressed]:ring-offset-surface-dialog",
              FOCUS_RING,
            )}
            style={{ backgroundColor: preset }}
          />
        ))}
      </ToggleGroup>
    </div>
  );
}

const withKnownHue = (color: Hsva, previous: Hsva): Hsva => (color.s === 0 ? { ...color, h: previous.h } : color);

/** Text field for a hex colour, with a swatch that opens the picker. */
export function ColorField({
  id,
  label,
  value,
  fallback,
  canClear,
  onChange,
}: {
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
  const [draft, setDraft] = useState<string | null>(null);
  const change = (next: string) => {
    setDraft(null);
    onChange(next);
  };

  return (
    <Popover.Root>
      <div className={cn(PANEL_FIELD, INPUT_BOX, "gap-0.5")}>
        <Popover.Trigger
          aria-label={`Pick ${label.toLowerCase()}`}
          className={cn("flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px]", FOCUS_RING)}
        >
          <span className="relative size-4 overflow-hidden rounded-[2px]" style={value ? CHECKERBOARD : { backgroundColor: "#151515" }}>
            <span className="absolute inset-0" style={{ background: value ?? (value === null ? NONE_SWATCH : MIXED_SWATCH) }} />
          </span>
        </Popover.Trigger>

        <input
          id={id}
          type="text"
          spellCheck={false}
          autoComplete="off"
          value={draft ?? value ?? ""}
          placeholder={value === undefined ? "Mixed" : canClear ? "None" : fallback}
          onChange={(e) => {
            setDraft(e.target.value);
            const isCleared = canClear && e.target.value.trim() === "";
            const next = isCleared ? "" : normalizeHexColor(e.target.value);
            if (next !== null) onChange(next);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          className={cn(BARE_INPUT, "font-mono placeholder:font-sans")}
        />

        {canClear && value !== null && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => change("")}
            className={cn(
              "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-neutral-400 hover:text-neutral-100",
              FOCUS_RING,
            )}
          >
            <Close size={12} />
          </button>
        )}
      </div>

      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-50 outline-none">
          <Popover.Popup aria-label={label} className={cn("w-64 rounded-[2px] bg-surface-dialog p-2.5 shadow-xl shadow-black/50 outline-none", FADE)}>
            <ColorPicker value={value ?? fallback} isSet={Boolean(value)} onChange={change} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
