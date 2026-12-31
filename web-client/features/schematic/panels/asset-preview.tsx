import type { JSX } from "@solidjs/web";
import { For, Show } from "solid-js";
import type { Asset } from "../assets";
import { readableOn } from "@/lib/color";
import { follow } from "@/lib/follow";
import { readTheme, subscribeTheme } from "@/lib/theme";
import { CORNER_RADIUS, FONT_FAMILY, lineOn } from "../model/style";
import { svgMatrix } from "../symbols/svg";
import type { SchematicSymbol } from "../symbols/symbol";
import { SEQUENCE_COLORS } from "../widgets/sequence";
import type { WidgetKind } from "../widgets/registry";

const LINE = "var(--color-neutral-50)";
const TEXT = "var(--color-neutral-100)";
const MUTED = "var(--color-neutral-500)";

const card = (y: number, height: number) => <rect y={y} width="44" height={height} rx={CORNER_RADIUS} fill="var(--color-surface-hover)" />;
const text = (x: number, y: number, size: number, color: string, content: string) => (
  <text x={x} y={y} text-anchor="middle" fill={color} font-family={FONT_FAMILY} font-size={`${size}`}>
    {content}
  </text>
);

const PREVIEWS: Record<Exclude<WidgetKind, "symbol">, () => JSX.Element> = {
  box: () => <rect x="12.5" y="-1.5" width="19" height="25" rx="1.5" fill="none" stroke={LINE} stroke-width="1.5" />,
  label: () => (
    <>
      {card(0, 22)}
      {text(22, 14.5, 10, TEXT, "ABC")}
    </>
  ),
  channel: () => (
    <>
      {card(0, 22)}
      {text(22, 14.5, 10, TEXT, "00.0")}
    </>
  ),
  chart: () => (
    <>
      {card(0, 22)}
      <path d="M4 15L11 9L17 13L25 5L32 11L40 7" fill="none" stroke="var(--color-accent-light)" stroke-width="1.5" stroke-linejoin="round" />
    </>
  ),
  toggle: () => (
    <>
      {card(3, 16)}
      <rect x="22" y="3" width="22" height="16" rx="2" fill="var(--color-surface-raised)" />
      {text(11, 13.5, 7, MUTED, "ON")}
      {text(33, 13.5, 7, TEXT, "OFF")}
    </>
  ),
  button: () => (
    <>
      {card(3, 16)}
      {text(22, 13.5, 7, TEXT, "PUSH")}
    </>
  ),
  sequence: () => (
    <>
      {card(2, 18)}
      <rect x="3" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.paused} />
      <rect x="16.5" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.running} />
      <rect x="30" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.stopped} />
      <path d="M6.5 8h1.5v6H6.5zM9 8h1.5v6H9zM20 8l4.5 3L20 14zM33 8.5h5v5h-5z" fill={readableOn(SEQUENCE_COLORS.running)} />
    </>
  ),
};

export const AssetPreview = (props: { asset: Asset }) => (
  <Show
    when={props.asset.symbol}
    fallback={
      <svg viewBox="0 0 44 22" aria-hidden="true" class="h-5.5 w-11 shrink-0 overflow-visible">
        {props.asset.kind !== "symbol" && PREVIEWS[props.asset.kind]()}
      </svg>
    }
  >
    {(symbol) => <SymbolPreview symbol={symbol()} class="size-7 shrink-0" />}
  </Show>
);

export function SymbolPreview(props: { symbol: SchematicSymbol; class: string }) {
  const theme = follow(subscribeTheme, readTheme);
  const stroke = (value: string) => (theme(), value === "currentColor" || value === "none" ? value : lineOn(value));
  return (
    <svg viewBox={props.symbol.previewViewBox} aria-hidden="true" class={props.class} color={LINE}>
      <For each={props.symbol.drawing.shapes}>
        {(shape) => (
          <path
            d={shape.d}
            transform={svgMatrix(shape.matrix)}
            fill={shape.fill}
            stroke={stroke(shape.stroke)}
            stroke-width={shape.strokeWidth ?? props.symbol.drawing.strokeWidth}
            stroke-dasharray={shape.dash.join(" ") || undefined}
            stroke-linecap={shape.cap}
            stroke-linejoin={shape.join}
          />
        )}
      </For>
    </svg>
  );
}
