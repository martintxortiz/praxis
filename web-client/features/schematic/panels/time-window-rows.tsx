import { createMemo, Show } from "solid-js";
import { editableMoment, parseMoment } from "@/features/timeline/labels";
import { timeline } from "@/features/timeline/timeline";
import { follow } from "@/lib/follow";
import { clamp, formatDuration, nextStep, parseDuration } from "@/lib/values";
import { LIMITS } from "../model/style";
import type { TimeWindow } from "../widgets/chart-time";
import { ChoiceRow, commonValue, NumberRow } from "./fields";
import { TIME_WINDOWS } from "./options";

// The arrows go through these sizes, in seconds. Any other size can be typed.
const USUAL_SIZES = [30, 60, 300, 900, 3600];

const whole = (value: number, [min, max]: readonly [number, number]) => clamp(Math.round(value), min, max);

// The time that charts show. The same rows are in the chart settings and in the channel details.
export function TimeWindowRows(props: { values: readonly TimeWindow[]; onChange: (values: readonly TimeWindow[]) => void }) {
  const clock = follow(timeline.subscribe, () => timeline.clock);
  const mode = createMemo(() => commonValue(props.values.map(({ timeWindow }) => timeWindow)));
  const formatMoment = (time: number) => editableMoment(time, clock());

  const setMode = (timeWindow: TimeWindow["timeWindow"]) => {
    // A window that becomes fixed for the first time stays at the time it shows.
    const end = Math.floor((timeline.at ?? timeline.now()) / 1000) * 1000;
    props.onChange(
      props.values.map((window) => ({
        ...window,
        timeWindow,
        ...(timeWindow === "fixed" && window.endTime === 0 && { startTime: end - window.timeRange * 1000, endTime: end }),
      })),
    );
  };

  const MomentRow = (own: { label: string; edge: "startTime" | "endTime" }) => (
    <NumberRow
      label={own.label}
      step={1000}
      fastStep={60_000}
      values={props.values.map((window) => window[own.edge])}
      format={formatMoment}
      parse={(text) => parseMoment(text, clock(), commonValue(props.values.map((window) => window[own.edge])) ?? timeline.now())}
      onChange={(times) => props.onChange(props.values.map((window, i) => ({ ...window, [own.edge]: whole(times[i], LIMITS.moment) })))}
    />
  );

  return (
    <>
      <ChoiceRow label="Time window" options={TIME_WINDOWS} values={[mode() ?? null]} onChange={setMode} />
      <Show when={mode() === "sliding"}>
        <NumberRow
          label="Window size"
          fastStep={10}
          values={props.values.map(({ timeRange }) => timeRange)}
          format={formatDuration}
          parse={parseDuration}
          next={(size, direction) => nextStep(USUAL_SIZES, size, direction)}
          onChange={(sizes) => props.onChange(props.values.map((window, i) => ({ ...window, timeRange: whole(sizes[i], LIMITS.timeRange) })))}
        />
      </Show>
      <Show when={mode() === "fixed"}>
        <MomentRow label="Start" edge="startTime" />
        <MomentRow label="End" edge="endTime" />
      </Show>
    </>
  );
}
