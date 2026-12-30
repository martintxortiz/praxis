import { Show } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { ViewIcon, ViewOffIcon } from "@/components/ui/icons";
import { channelKey } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
import { MAX_CURVES, chartWidget, curveName, withNewCurve, type ChartCurve } from "../widgets/chart";
import { ChannelSelect } from "./channel-select";
import { ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import { ListSections, type Section } from "./list-sections";
import { CURVES } from "./options";

const DEFAULT_COLOR = chartWidget.fields.curves.fallback[0].lineColor;

type CurveSection = Section<ChartCurve>;
const isVisible = ({ items }: CurveSection) => items.some((curve) => curve.isVisible);

export const CurveSections = (props: {
  isOpen: boolean;
  onToggle: () => void;
  onOpen: () => void;
  values: readonly (readonly ChartCurve[])[];
  onChange: (values: readonly (readonly ChartCurve[])[]) => void;
}) => (
  <ListSections
    heading="Curves"
    itemName="Curve"
    isOpen={props.isOpen}
    onToggle={props.onToggle}
    onOpen={props.onOpen}
    min={1}
    max={MAX_CURVES}
    values={props.values}
    onChange={props.onChange}
    withNew={withNewCurve}
    nameOf={(curve) => (curve.channel || curve.name ? curveName(curve) : "")}
    colorOf={({ lineColor }) => lineColor}
    isFaded={(section) => !isVisible(section)}
    actions={(section) => (
      <IconButton
        icon={isVisible(section) ? ViewIcon : ViewOffIcon}
        label={`${isVisible(section) ? "Hide" : "Show"} ${section.name}`}
        class="size-6.5!"
        onClick={() => section.edit({ isVisible: !isVisible(section) })}
      />
    )}
  >
    {(section) => (
      <>
        <CurveChannelRow section={section} />
        <TextRow label="Name" placeholder={commonValue(section.items.map(({ channel }) => channel))} {...section.bindEach("name")} />
        <Show when={section.items.some(({ channel }) => channel)}>
          <NumberRow label="Stale after" unit="s" fastStep={10} {...section.bindEach("staleAfter")} />
        </Show>
        <ColorRow label="Line color" fallback={DEFAULT_COLOR} {...section.bindEach("lineColor")} />
        <NumberRow label="Line width" step={0.5} fastStep={2} {...section.bindEach("lineWidth")} />
        <ChoiceRow label="Line shape" options={CURVES} {...section.bind("curve")} />
      </>
    )}
  </ListSections>
);

function CurveChannelRow(props: { section: CurveSection }) {
  const nameOf = (channel: string) => nodesOf("Channels").find((other) => channelKey(other) === channel)?.name ?? "";
  const choose = (channel: string) => {
    const hasOwnName = props.section.items.some((curve) => curve.name !== "" && curve.name !== nameOf(curve.channel));
    props.section.edit(hasOwnName ? { channel } : { channel, name: nameOf(channel) });
  };
  return (
    <ChannelSelect label="Channel" channels={nodesOf("Channels")} values={props.section.items.map(({ channel }) => channel)} onChange={choose} />
  );
}
