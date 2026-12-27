import { channelHistory } from "../../channels/history.ts";
import { telemetry } from "../../channels/telemetry.ts";
import { TIME_RANGES } from "../widgets/chart.ts";
import type { Widget } from "../widgets/registry.ts";
import { sourcesOf, staleMs } from "../widgets/source.ts";

/** Calls `redraw` whenever a channel that the widgets show has a new value or becomes stale. */
export class ChannelWatch {
  private readonly subscriptions = new Map<string, () => void>();
  private readonly redraw: () => void;

  constructor(redraw: () => void) {
    this.redraw = redraw;
  }

  update(widgets: readonly Widget[]) {
    const shown = new Map<string, () => () => void>();
    for (const w of widgets) {
      for (const source of sourcesOf(w)) {
        const { channel } = source;
        if (w.kind === "chart") {
          const range = TIME_RANGES[w.timeRange]; // Charts redraw all the time, so they do not have to hear about staleness.
          shown.set(`${channel} ${range}`, () => channelHistory.subscribe(channel, range, this.redraw));
        } else {
          shown.set(`${channel} stale ${source.staleAfter}`, () => telemetry.subscribe(channel, this.redraw, staleMs(source)));
        }
      }
    }
    // The new ones first, because the value of a channel is forgotten as soon as nobody listens to it.
    for (const [key, subscribe] of shown) {
      if (!this.subscriptions.has(key)) this.subscriptions.set(key, subscribe());
    }
    for (const [key, unsubscribe] of this.subscriptions) {
      if (shown.has(key)) continue;
      unsubscribe();
      this.subscriptions.delete(key);
    }
  }

  stop() {
    this.update([]);
  }
}
