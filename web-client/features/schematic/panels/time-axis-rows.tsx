import { createMemo, Show } from "solid-js";
import { PANEL_FIELD } from "@/components/ui/styles";
import { clock } from "@/features/timeline/clock";
import { MomentRow } from "@/features/timeline/moment-row";
import { timeline } from "@/features/timeline/timeline";
import { follow } from "@/lib/follow";
import { clamp, formatDuration, nextStep, parseDuration } from "@/lib/values";
import { LIMITS } from "../model/style";
import { chartWidget } from "../widgets/chart";
import type { TimeWindow } from "../widgets/chart-time";
import { ChoiceRow, commonValue, NumberRow } from "./fields";
import { PLAYHEADS, TIME_WINDOWS } from "./options";

// The arrows go through these, in seconds. Any other duration can be typed.
const USUAL_DURATIONS = [10, 30, 60, 300, 900, 3600];

const whole = (value: number, [min, max]: readonly [number, number]) => clamp(Math.round(value), min, max);

// The time that charts show until the user zooms them.
export function TimeAxisRows(props: { values: readonly TimeWindow[]; onChange: (values: readonly TimeWindow[]) => void }) {
  const kind = createMemo(() => commonValue(props.values.map(({ timeWindow }) => timeWindow)));
  const shownClock = follow(clock.subscribe, () => clock.current);

  const choose = (timeWindow: TimeWindow["timeWindow"]) => {
    // An axis that becomes fixed for the first time stays at the time it shows.
    const end = Math.floor((timeline.at ?? timeline.now()) / 1000) * 1000;
    props.onChange(
      props.values.map((window) => ({
        ...window,
        timeWindow,
        // Only a sliding window has a size, so an automatic one does not keep an old one.
        ...(timeWindow === "automatic" && { timeRange: chartWidget.fields.timeRange.fallback }),
        ...(timeWindow === "fixed" && window.endTime === 0 && { startTime: end - window.timeRange * 1000, endTime: end }),
      })),
    );
  };

  const EdgeRow = (own: { label: string; edge: "startTime" | "endTime" }) => (
    <MomentRow
      label={own.label}
      times={props.values.map((window) => window[own.edge])}
      clock={shownClock()}
      surface={PANEL_FIELD}
      onChange={(time) => props.onChange(props.values.map((window) => ({ ...window, [own.edge]: whole(time, LIMITS.moment) })))}
    />
  );

  return (
    <>
      <ChoiceRow label="Time window" options={TIME_WINDOWS} values={[kind() ?? null]} onChange={choose} />
      <Show when={kind() === "sliding"}>
        <NumberRow
          label="Window size"
          fastStep={10}
          values={props.values.map(({ timeRange }) => timeRange)}
          format={formatDuration}
          parse={parseDuration}
          next={(duration, direction) => nextStep(USUAL_DURATIONS, duration, direction)}
          onChange={(durations) =>
            props.onChange(props.values.map((window, i) => ({ ...window, timeRange: whole(durations[i], LIMITS.timeRange) })))
          }
        />
        <ChoiceRow
          label="Playhead position"
          options={PLAYHEADS}
          values={props.values.map(({ playhead }) => playhead)}
          onChange={(playhead) => props.onChange(props.values.map((window) => ({ ...window, playhead })))}
        />
      </Show>
      <Show when={kind() === "fixed"}>
        <EdgeRow label="Start" edge="startTime" />
        <EdgeRow label="End" edge="endTime" />
      </Show>
    </>
  );
}
