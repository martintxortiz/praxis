import { createMemo, createSignal, For, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { AddIcon, ChevronRightIcon, TrashCanIcon, ViewIcon, ViewOffIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { FOCUS_RING, SECTION_HEADER } from "@/components/ui/styles";
import { channelKey } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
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
export function CurveSections(props: { editor: SchematicEditor; charts: readonly Extract<SchematicItem, { kind: "chart" }>[] }) {
  /** For each section, the curve at its position of every selected chart. */
  const sections = createMemo(() => {
    const [first, ...others] = props.charts.map(({ curves }) => curves);
    return (first ?? [])
      .slice(0, Math.min(...others.map((curves) => curves.length), MAX_CURVES))
      .map((curve, index) => [curve, ...others.map((curves) => curves[index])]);
  });
  /** Positions of the sections that are open. */
  const [open, setOpen] = createSignal<ReadonlySet<number>>(new Set([0]));

  const edit = (change: (curves: readonly ChartCurve[]) => readonly ChartCurve[]) =>
    props.editor.edit((item) => (item.kind === "chart" ? { curves: change(item.curves) } : {}));
  /** Closes the others, so that the new one is easy to find. */
  const add = () => {
    setOpen(new Set([sections().length]));
    edit(withNewCurve);
  };
  const remove = (index: number) => {
    edit((curves) => curves.filter((_, i) => i !== index));
    // The curves after it move up.
    setOpen((current) => new Set([...current].flatMap((i) => (i === index ? [] : [i > index ? i - 1 : i]))));
  };

  return (
    <>
      <div class={cn(SECTION_HEADER, "mt-2 justify-between bg-surface-section/50 pr-0")}>
        <h3>Curves</h3>
        <IconButton icon={AddIcon} label="Add curve" disabled={props.charts.some(({ curves }) => curves.length >= MAX_CURVES)} onClick={add} />
      </div>
      <For each={sections()} keyed={false}>
        {(curves, index) => (
          <CurveSection
            curves={curves()}
            title={`Curve ${index + 1}`}
            isOpen={open().has(index)}
            onToggle={() => setOpen((current) => toggled(current, index))}
            onEdit={(patch) => edit((all) => all.map((curve, i) => (i === index ? { ...curve, ...patch } : curve)))}
            onRemove={sections().length > 1 ? () => remove(index) : undefined}
          />
        )}
      </For>
    </>
  );
}

interface CurveProps {
  /** The curve at this position of every selected chart. */
  curves: readonly ChartCurve[];
  onEdit: (patch: Partial<ChartCurve>) => void;
}

function CurveSection(
  props: CurveProps & {
    title: string;
    isOpen: boolean;
    onToggle: () => void;
    /** Undefined for the last curve, because a chart always has one. */
    onRemove?: () => void;
  },
) {
  /** Connects a row to a property. */
  const bind = <K extends keyof ChartCurve>(key: K) => ({
    get values() {
      return props.curves.map((curve) => curve[key]);
    },
    onChange: (value: ChartCurve[K]) => props.onEdit({ [key]: value }),
  });
  const name = createMemo(
    () => commonValue(props.curves.map((curve) => (curve.channel || curve.name ? curveName(curve) : props.title))) ?? props.title,
  );
  const isVisible = createMemo(() => props.curves.some((curve) => curve.isVisible));

  return (
    <section aria-label={name()} class="flex flex-col gap-2">
      <div class="flex h-7 items-center rounded-[2px] hover:bg-surface-hover">
        <button
          type="button"
          aria-expanded={props.isOpen ? "true" : "false"}
          onClick={() => props.onToggle()}
          class={cn(FOCUS_RING, "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] px-1 text-[13px] text-neutral-200")}
        >
          <Icon icon={ChevronRightIcon} class={cn("text-neutral-400", props.isOpen && "rotate-90")} />
          <span
            aria-hidden="true"
            class="h-0.5 w-3 shrink-0 bg-neutral-500"
            style={{ "background-color": commonValue(props.curves.map(({ lineColor }) => lineColor)) }}
          />
          <OverflowText class={cn(!isVisible() && "text-neutral-500")}>{name()}</OverflowText>
        </button>
        <IconButton
          icon={isVisible() ? ViewIcon : ViewOffIcon}
          label={`${isVisible() ? "Hide" : "Show"} ${name()}`}
          onClick={() => props.onEdit({ isVisible: !isVisible() })}
        />
        <Show when={props.onRemove}>
          <IconButton icon={TrashCanIcon} label={`Remove ${name()}`} onClick={() => props.onRemove?.()} />
        </Show>
      </div>
      <Show when={props.isOpen}>
        <CurveChannelRow curves={props.curves} onEdit={props.onEdit} />
        <TextRow label="Name" placeholder={commonValue(props.curves.map(({ channel }) => channel))} {...bind("name")} />
        <Show when={props.curves.some(({ channel }) => channel)}>
          <NumberRow label="Stale after" unit="s" fastStep={10} {...bind("staleAfter")} />
        </Show>
        <ColorRow label="Line color" fallback={DEFAULT_COLOR} {...bind("lineColor")} />
        <NumberRow label="Line width" step={0.5} fastStep={2} {...bind("lineWidth")} />
        <ChoiceRow label="Line shape" options={CURVES} {...bind("curve")} />
      </Show>
    </section>
  );
}

/** Chooses the channel of a curve, which also names the curve unless the user gave it another name. */
function CurveChannelRow(props: CurveProps) {
  const nameOf = (channel: string) => nodesOf("Channels").find((other) => channelKey(other) === channel)?.name ?? "";
  const choose = (channel: string) => {
    const hasOwnName = props.curves.some((curve) => curve.name !== "" && curve.name !== nameOf(curve.channel));
    props.onEdit(hasOwnName ? { channel } : { channel, name: nameOf(channel) });
  };
  return <ChannelSelect label="Channel" channels={nodesOf("Channels")} values={props.curves.map(({ channel }) => channel)} onChange={choose} />;
}
