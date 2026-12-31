import { Show, untrack } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { CursorIcon, LegendIcon, ZoomAreaIcon, ZoomFitIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import type { ChartGestures } from "./widgets/chart-gestures";
import type { ChartTime, TimedChart } from "./widgets/chart-time";

// The buttons of a chart, at its top right. They are there while the pointer is on the chart, and a button stays as long as it is in use.
export function ChartToolbar(props: {
  chart: TimedChart & { readonly showLegend: boolean };
  chartTime: ChartTime;
  gestures: ChartGestures;
  onLegend?: (show: boolean) => void;
}) {
  const chartTime = untrack(() => props.chartTime);
  const changed = follow(chartTime.subscribe, () => ({}));
  const tool = () => {
    changed();
    return chartTime.toolOf(props.chart.id);
  };
  const canReset = () => {
    changed();
    return chartTime.canReset(props.chart);
  };
  const quiet = "bg-surface-hover aria-[pressed=false]:not-group-hover/chart:not-group-focus-within/tools:opacity-0";
  return (
    <div class="group/tools absolute top-0.5 right-0.5 z-10 flex [--color-accent-light:var(--color-neutral-50)]">
      <Show when={props.onLegend}>
        {(onLegend) => (
          <IconButton
            icon={LegendIcon}
            label="Legend"
            active={props.chart.showLegend}
            class="bg-surface-hover not-group-hover/chart:not-group-focus-within/tools:opacity-0"
            onClick={() => onLegend()(!props.chart.showLegend)}
          />
        )}
      </Show>
      <IconButton
        icon={CursorIcon}
        label="Inspect"
        active={tool() === "inspect"}
        class={quiet}
        onClick={() => props.gestures.toggleTool(props.chart, "inspect")}
      />
      <IconButton
        icon={ZoomAreaIcon}
        label="Zoom"
        title="Zoom (Z)"
        active={tool() === "zoom"}
        class={quiet}
        onClick={() => props.gestures.toggleTool(props.chart, "zoom")}
      />
      <IconButton
        icon={ZoomFitIcon}
        label="Reset view"
        title="Reset view (R)"
        disabled={!canReset()}
        class={cn("bg-surface-hover", !canReset() && "not-group-hover/chart:not-group-focus-within/tools:opacity-0")}
        onClick={() => chartTime.reset(props.chart)}
      />
    </div>
  );
}
