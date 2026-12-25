"use client";

import { Popover } from "@base-ui/react/popover";
import { Close } from "@carbon/icons-react";
import { useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { cn } from "@/lib/cn";
import { hexToHsva, hsvaToHex, normalizeHexColor, type HsvaColor } from "@/lib/color";
import { FOCUS_RING, POPUP_MOTION } from "@/lib/ui";

const CHECKER_STYLE: CSSProperties = {
  backgroundColor: "#1b1b1b",
  backgroundImage:
    "linear-gradient(45deg, #2d2d2d 25%, transparent 25%), linear-gradient(-45deg, #2d2d2d 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2d2d2d 75%), linear-gradient(-45deg, transparent 75%, #2d2d2d 75%)",
  backgroundSize: "8px 8px",
  backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0",
};

const HUE_GRADIENT =
  "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)";
const MIXED_SWATCH = "linear-gradient(135deg, #525252 0%, #525252 50%, #262626 50%, #262626 100%)";
const NONE_SWATCH = "linear-gradient(135deg, transparent 44%, #525252 44%, #525252 56%, transparent 56%)";

const SWATCH_PALETTE: readonly string[] = [
  "#ffffff", "#dbdbdb", "#b8b8b8", "#9c9c9c", "#808080",
  "#636363", "#464646", "#222222", "#141414", "#000000",
  "#f23645", "#ff9800", "#ffeb3b", "#4caf50", "#089981",
  "#00bcd4", "#2962ff", "#673ab7", "#9c27b0", "#e91e63",
  "#fccbcd", "#ffe0b2", "#fff9c4", "#c8e6c9", "#ace5dc",
  "#b2ebf2", "#bbd9fb", "#d1c4e9", "#e1bee7", "#f8bbd0",
];

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

function dragSurface(onSample: (rx: number, ry: number) => void) {
  const sample = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      onSample(clamp01((e.clientX - rect.left) / rect.width), clamp01((e.clientY - rect.top) / rect.height));
    }
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      sample(e);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) sample(e);
    },
  };
}

function ColorBarSlider({
  label,
  ratio,
  max,
  step,
  shiftStep,
  wrap = false,
  thumbColor,
  style,
  overlayGradient,
  onRatioChange,
}: {
  label: string;
  ratio: number;
  max: number;
  step: number;
  shiftStep: number;
  wrap?: boolean;
  thumbColor: string;
  style: CSSProperties;
  overlayGradient?: string;
  onRatioChange: (nextRatio: number) => void;
}) {
  return (
    <div
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.round(ratio * max)}
      tabIndex={0}
      {...dragSurface((rx) => onRatioChange(rx))}
      onKeyDown={(e) => {
        const d = (e.shiftKey ? shiftStep : step) / max;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onRatioChange(wrap ? (ratio - d + 1) % 1 : clamp01(ratio - d));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onRatioChange(wrap ? (ratio + d) % 1 : clamp01(ratio + d));
        }
      }}
      className={cn("relative h-3.5 w-full cursor-ew-resize select-none touch-none rounded-[2px]", FOCUS_RING)}
      style={style}
    >
      {overlayGradient && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[2px]"
          style={{ background: overlayGradient }}
        />
      )}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 size-3.5 rounded-[1px] border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
        style={{ left: `calc(${clamp01(ratio)} * (100% - 14px))`, backgroundColor: thumbColor }}
      />
    </div>
  );
}

function ColorPickerContent({
  value,
  pickerFallback,
  onChange,
}: {
  value: string | null;
  pickerFallback: string;
  onChange: (hex: string) => void;
}) {
  const [hsva, setHsva] = useState<HsvaColor>(() => hexToHsva(value ?? pickerFallback));
  const externalHex = value ? normalizeHexColor(value) : null;
  const active: HsvaColor =
    externalHex && externalHex !== hsvaToHex(hsva)
      ? (() => {
          const parsed = hexToHsva(externalHex);
          return parsed.s === 0 ? { ...parsed, h: hsva.h } : parsed;
        })()
      : hsva;

  const commit = (next: HsvaColor) => {
    setHsva(next);
    onChange(hsvaToHex(next));
  };

  const hueColor = `hsl(${Math.round(active.h)}, 100%, 50%)`;
  const opaqueHex = hsvaToHex({ ...active, a: 1 });
  const liveHex = hsvaToHex(active);

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="slider"
        aria-label="Color saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(active.s * 100)}
        aria-valuetext={liveHex}
        tabIndex={0}
        {...dragSurface((rx, ry) => commit({ ...active, s: rx, v: 1 - ry }))}
        onKeyDown={(e) => {
          const d = e.shiftKey ? 0.1 : 0.02;
          if (e.key === "ArrowLeft") { e.preventDefault(); commit({ ...active, s: clamp01(active.s - d) }); }
          else if (e.key === "ArrowRight") { e.preventDefault(); commit({ ...active, s: clamp01(active.s + d) }); }
          else if (e.key === "ArrowUp") { e.preventDefault(); commit({ ...active, v: clamp01(active.v + d) }); }
          else if (e.key === "ArrowDown") { e.preventDefault(); commit({ ...active, v: clamp01(active.v - d) }); }
        }}
        className={cn("relative h-36 w-full cursor-crosshair select-none touch-none rounded-[2px]", FOCUS_RING)}
        style={{ backgroundColor: hueColor }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[2px]"
          style={{ background: "linear-gradient(to bottom, transparent, #000000), linear-gradient(to right, #ffffff, transparent)" }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-[1px] border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.75)]"
          style={{ left: `${active.s * 100}%`, top: `${(1 - active.v) * 100}%`, backgroundColor: opaqueHex }}
        />
      </div>

      <ColorBarSlider
        label="Hue"
        ratio={active.h / 360}
        max={360}
        step={3}
        shiftStep={15}
        wrap
        thumbColor={hueColor}
        style={{ background: HUE_GRADIENT }}
        onRatioChange={(rx) => commit({ ...active, h: rx * 360 })}
      />

      <ColorBarSlider
        label="Opacity"
        ratio={active.a}
        max={100}
        step={2}
        shiftStep={10}
        thumbColor={liveHex}
        style={CHECKER_STYLE}
        overlayGradient={`linear-gradient(to right, transparent, ${opaqueHex})`}
        onRatioChange={(rx) => commit({ ...active, a: rx })}
      />

      <div role="group" aria-label="Color presets" className="grid grid-cols-10 gap-1 pt-0.5">
        {SWATCH_PALETTE.map((swatch) => {
          const isCurrent = value !== null && opaqueHex === swatch && active.a > 0;
          return (
            <button
              key={swatch}
              type="button"
              aria-label={swatch}
              aria-pressed={isCurrent}
              onClick={() => {
                const p = hexToHsva(swatch);
                commit({ h: p.s === 0 ? active.h : p.h, s: p.s, v: p.v, a: active.a > 0 ? active.a : 1 });
              }}
              className={cn(
                "h-4.5 w-full cursor-pointer rounded-[2px] transition-transform hover:scale-110",
                FOCUS_RING,
                isCurrent && "ring-1 ring-white ring-offset-1 ring-offset-surface-dialog",
              )}
              style={{ backgroundColor: swatch }}
            />
          );
        })}
      </div>
    </div>
  );
}

export function ColorPickerField({
  inputId,
  label,
  value,
  mixed,
  pickerFallback,
  allowClear = false,
  surfaceClassName = "rounded-[2px] bg-surface-hover hover:bg-surface-active",
  onChange,
}: {
  inputId: string;
  label: string;
  value: string | null;
  mixed: boolean;
  pickerFallback: string;
  allowClear?: boolean;
  surfaceClassName?: string;
  onChange: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  const commitDraft = () => {
    if (draft !== null && allowClear && draft.trim() === "") onChange("");
    setDraft(null);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <div
        className={cn(
          surfaceClassName,
          "flex h-7 w-full min-w-0 items-center gap-2 px-1.5 focus-within:outline-1 focus-within:outline-neutral-400",
        )}
      >
        <Popover.Trigger
          aria-label={`Pick ${label.toLowerCase()}`}
          className={cn("relative size-4 shrink-0 cursor-pointer overflow-hidden rounded-[2px]", FOCUS_RING)}
          style={value && !mixed ? CHECKER_STYLE : { backgroundColor: "#151515" }}
        >
          <span
            aria-hidden="true"
            className="absolute inset-0"
            style={
              mixed
                ? { background: MIXED_SWATCH }
                : value
                  ? { backgroundColor: value }
                  : { backgroundImage: NONE_SWATCH }
            }
          />
        </Popover.Trigger>

        <input
          id={inputId}
          type="text"
          spellCheck={false}
          autoComplete="off"
          value={draft ?? (mixed ? "" : (value ?? ""))}
          placeholder={mixed ? "Mixed" : allowClear ? "None" : pickerFallback}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (allowClear && raw.trim() === "") {
              onChange("");
              return;
            }
            const normalized = normalizeHexColor(raw);
            if (normalized) onChange(normalized);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") { commitDraft(); e.currentTarget.blur(); }
            else if (e.key === "Escape") { setDraft(null); e.currentTarget.blur(); }
          }}
          className="w-full min-w-0 bg-transparent font-mono text-[13px] text-neutral-100 placeholder:font-sans placeholder:text-neutral-500 focus:outline-none"
        />

        {allowClear && (value !== null || mixed) && (
          <button
            type="button"
            aria-label={`Clear ${label.toLowerCase()}`}
            onClick={() => { setDraft(null); onChange(""); }}
            className={cn(
              "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-neutral-400 hover:text-neutral-100",
              FOCUS_RING,
            )}
          >
            <Close size={12} />
          </button>
        )}
      </div>

      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} className="z-50 outline-none">
          <Popover.Popup className={cn("w-61 rounded-[2px] bg-surface-dialog p-2.5 shadow-xl shadow-black/50 outline-none", POPUP_MOTION)}>
            <ColorPickerContent
              value={mixed ? null : value}
              pickerFallback={pickerFallback}
              onChange={(hex) => { setDraft(null); onChange(hex); }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
