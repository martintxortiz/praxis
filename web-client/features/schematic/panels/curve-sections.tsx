"use client";

import { Add, ChevronRight, TrashCan, View, ViewOff } from "@carbon/icons-react";
import { Suspense, useState } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowText } from "@/components/ui/overflow-text";
import { FOCUS_RING, SECTION_HEADER } from "@/components/ui/styles";
import { channelKey } from "@/features/nodes/node";
import { useNodes } from "@/features/nodes/nodes-context";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";
import type { SchematicEditor } from "../editing/editor";
import type { SchematicItem } from "../model/document";
import { MAX_CURVES, chartWidget, curveName, withNewCurve, type ChartCurve } from "../widgets/chart";
import { ChannelSelect } from "./channel-select";
import { ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import { CURVES } from "./options";

const DEFAULT_COLOR = chartWidget.fields.curves.fallback[0].lineColor;

/** One section for each curve of a chart. With several charts selected, these are the curves that all of them have. */
export function CurveSections({ editor, charts }: { editor: SchematicEditor; charts: readonly Extract<SchematicItem, { kind: "chart" }>[] }) {
  const count = Math.min(...charts.map(({ curves }) => curves.length));
  /** Positions of the sections that are open. */
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set([0]));

  const edit = (change: (curves: readonly ChartCurve[]) => readonly ChartCurve[]) =>
    editor.edit((item) => (item.kind === "chart" ? { curves: change(item.curves) } : {}));
  /** Closes the others, so that the new one is easy to find. */
  const add = () => {
    edit(withNewCurve);
    setOpen(new Set([count]));
  };
  const remove = (index: number) => {
    edit((curves) => curves.filter((_, i) => i !== index));
    // The curves after it move up.
    setOpen(new Set([...open].flatMap((i) => (i === index ? [] : [i > index ? i - 1 : i]))));
  };

  return (
    <>
      <div className={cn(SECTION_HEADER, "mt-2 justify-between bg-surface-section/50 pr-0")}>
        <h3>Curves</h3>
        <IconButton icon={Add} label="Add curve" disabled={charts.some(({ curves }) => curves.length >= MAX_CURVES)} onClick={add} />
      </div>
      {Array.from({ length: count }, (_, index) => (
        <CurveSection
          key={index}
          curves={charts.map(({ curves }) => curves[index])}
          title={`Curve ${index + 1}`}
          isOpen={open.has(index)}
          onToggle={() => setOpen(toggled(open, index))}
          onEdit={(patch) => edit((curves) => curves.map((curve, i) => (i === index ? { ...curve, ...patch } : curve)))}
          onRemove={count > 1 ? () => remove(index) : undefined}
        />
      ))}
    </>
  );
}

function CurveSection({
  curves,
  title,
  isOpen,
  onToggle,
  onEdit,
  onRemove,
}: {
  /** The curve at this position of every selected chart. */
  curves: readonly ChartCurve[];
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  onEdit: (patch: Partial<ChartCurve>) => void;
  /** Undefined for the last curve, because a chart always has one. */
  onRemove?: () => void;
}) {
  /** Connects a row to a property. */
  const bind = <K extends keyof ChartCurve>(key: K) => ({
    values: curves.map((curve) => curve[key]),
    onChange: (value: ChartCurve[K]) => onEdit({ [key]: value }),
  });
  const name = commonValue(curves.map((curve) => (curve.channel || curve.name ? curveName(curve) : title))) ?? title;
  const color = commonValue(curves.map(({ lineColor }) => lineColor));
  const isVisible = curves.some((curve) => curve.isVisible);

  return (
    <section aria-label={name} className="flex flex-col gap-2">
      <div className="flex h-7 items-center rounded-[2px] hover:bg-surface-hover">
        <button
          type="button"
          aria-expanded={isOpen}
          onClick={onToggle}
          className={cn(FOCUS_RING, "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] px-1 text-[13px] text-neutral-200")}
        >
          <ChevronRight size={16} className={cn("shrink-0 text-neutral-400", isOpen && "rotate-90")} />
          <span aria-hidden="true" className="h-0.5 w-3 shrink-0 bg-neutral-500" style={{ backgroundColor: color }} />
          <OverflowText className={cn(!isVisible && "text-neutral-500")}>{name}</OverflowText>
        </button>
        <IconButton
          icon={isVisible ? View : ViewOff}
          label={`${isVisible ? "Hide" : "Show"} ${name}`}
          onClick={() => onEdit({ isVisible: !isVisible })}
        />
        {onRemove && <IconButton icon={TrashCan} label={`Remove ${name}`} onClick={onRemove} />}
      </div>
      {isOpen && (
        <>
          <Suspense>
            <CurveChannelRow curves={curves} onEdit={onEdit} />
          </Suspense>
          <TextRow label="Name" placeholder={commonValue(curves.map(({ channel }) => channel))} {...bind("name")} />
          {curves.some(({ channel }) => channel) && <NumberRow label="Stale after" unit="s" fastStep={10} {...bind("staleAfter")} />}
          <ColorRow label="Line color" fallback={DEFAULT_COLOR} {...bind("lineColor")} />
          <NumberRow label="Line width" step={0.5} fastStep={2} {...bind("lineWidth")} />
          <ChoiceRow label="Line shape" options={CURVES} {...bind("curve")} />
        </>
      )}
    </section>
  );
}

/** Chooses the channel of a curve, which also names the curve unless the user gave it another name. */
function CurveChannelRow({ curves, onEdit }: { curves: readonly ChartCurve[]; onEdit: (patch: Partial<ChartCurve>) => void }) {
  const channels = useNodes("Channels");
  const nameOf = (channel: string) => channels.find((other) => channelKey(other) === channel)?.name ?? "";
  const choose = (channel: string) => {
    const hasOwnName = curves.some((curve) => curve.name !== "" && curve.name !== nameOf(curve.channel));
    onEdit(hasOwnName ? { channel } : { channel, name: nameOf(channel) });
  };
  return <ChannelSelect label="Channel" channels={channels} values={curves.map(({ channel }) => channel)} onChange={choose} />;
}
