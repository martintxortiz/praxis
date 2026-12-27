import type { ReactNode } from "react";
import type { Asset } from "../assets";
import { COLORS, CORNER_RADIUS, FONT_FAMILY } from "../model/style";
import { svgMatrix } from "../symbols/svg";
import type { SchematicSymbol } from "../symbols/symbol";
import { SEQUENCE_COLORS } from "../widgets/sequence";
import { TOGGLE_ACTIVE_COLOR } from "../widgets/toggle";
import type { WidgetKind } from "../widgets/registry";

/** Small pictures of the assets. */

const card = (y: number, height: number) => <rect y={y} width="44" height={height} rx={CORNER_RADIUS} fill={COLORS.card} />;
const text = (x: number, y: number, size: number, color: string, content: string) => (
  <text x={x} y={y} textAnchor="middle" fill={color} fontFamily={FONT_FAMILY} fontSize={size}>
    {content}
  </text>
);

/** One picture for each kind of widget. Symbols have their own drawing. */
const PREVIEWS: Record<Exclude<WidgetKind, "symbol">, ReactNode> = {
  box: <rect x="12.5" y="-1.5" width="19" height="25" rx="1.5" fill="none" stroke={COLORS.line} strokeWidth="1.5" />,
  label: (
    <>
      {card(0, 22)}
      {text(22, 14.5, 10, COLORS.text, "ABC")}
    </>
  ),
  channel: (
    <>
      {card(0, 22)}
      {text(22, 14.5, 10, COLORS.text, "00.0")}
    </>
  ),
  chart: (
    <>
      {card(0, 22)}
      <path d="M4 15L11 9L17 13L25 5L32 11L40 7" fill="none" stroke={COLORS.accent} strokeWidth="1.5" strokeLinejoin="round" />
    </>
  ),
  toggle: (
    <>
      {card(3, 16)}
      <rect x="22" y="3" width="22" height="16" rx="2" fill={TOGGLE_ACTIVE_COLOR} />
      {text(11, 13.5, 7, COLORS.muted, "ON")}
      {text(33, 13.5, 7, COLORS.text, "OFF")}
    </>
  ),
  button: (
    <>
      {card(3, 16)}
      {text(22, 13.5, 7, COLORS.text, "PUSH")}
    </>
  ),
  sequence: (
    <>
      {card(2, 18)}
      <rect x="3" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.paused} />
      <rect x="16.5" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.running} />
      <rect x="30" y="5" width="11" height="12" rx="2" fill={SEQUENCE_COLORS.stopped} />
      <path d="M6.5 8h1.5v6H6.5zM9 8h1.5v6H9zM20 8l4.5 3L20 14zM33 8.5h5v5h-5z" fill="#ffffff" />
    </>
  ),
};

/** The picture of an asset in the assets panel. */
export function AssetPreview({ asset }: { asset: Asset }) {
  if (asset.symbol) return <SymbolPreview symbol={asset.symbol} className="size-7 shrink-0" />;
  if (asset.kind === "symbol") return null;
  return (
    <svg viewBox="0 0 44 22" aria-hidden="true" className="h-5.5 w-11 shrink-0 overflow-visible">
      {PREVIEWS[asset.kind]}
    </svg>
  );
}

/** Draws a symbol as SVG. `currentColor` becomes the color of lines on the canvas. */
export function SymbolPreview({ symbol: { drawing, previewViewBox }, className }: { symbol: SchematicSymbol; className: string }) {
  const paint = (value: string) => (value === "currentColor" ? COLORS.line : value);
  return (
    <svg viewBox={previewViewBox} aria-hidden="true" className={className}>
      {drawing.shapes.map((shape, index) => (
        <path
          key={index}
          d={shape.d}
          transform={svgMatrix(shape.matrix)}
          fill={paint(shape.fill)}
          stroke={paint(shape.stroke)}
          strokeWidth={shape.strokeWidth ?? drawing.strokeWidth}
          strokeDasharray={shape.dash.join(" ") || undefined}
          strokeLinecap={shape.cap}
          strokeLinejoin={shape.join}
        />
      ))}
    </svg>
  );
}
