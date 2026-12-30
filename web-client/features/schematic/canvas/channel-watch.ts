import { channelHistory } from "../../channels/history.ts";
import { shown } from "../../channels/shown.ts";
import { timeline } from "../../timeline/timeline.ts";
import { fixedSpan, isOpen, openRange } from "../widgets/chart-time.ts";
import type { Widget } from "../widgets/registry.ts";
import { sourcesOf, staleMs } from "../widgets/source.ts";

export class ChannelWatch {
  private readonly subscriptions = new Map<string, () => void>();
  private readonly redraw: () => void;

  constructor(redraw: () => void) {
    this.redraw = redraw;
  }

  private readonly redrawLive = () => {
    if (timeline.isLive) this.redraw();
  };

  update(widgets: readonly Widget[], liveRanges: readonly number[] = []) {
    const wanted = new Map<string, () => () => void>();
    for (const w of widgets) {
      for (const source of sourcesOf(w)) {
        const { channel } = source;
        // Charts use the same freshness check as values, even when their plot loads a different range.
        wanted.set(`${channel} stale ${source.staleAfter}`, () => shown.subscribe(channel, this.redraw, staleMs(source)));
        if (w.kind === "chart") {
          const span = fixedSpan(w);
          const sliding = [w.timeRange * 1000, ...(w.hasFixedTime ? [] : liveRanges)];
          for (const range of !span ? sliding : isOpen(span) ? [openRange(span)] : []) {
            wanted.set(`${channel} ${range}`, () => channelHistory.subscribe(channel, range, this.redrawLive));
          }
        }
      }
    }
    for (const [key, subscribe] of wanted) {
      if (!this.subscriptions.has(key)) this.subscriptions.set(key, subscribe());
    }
    for (const [key, unsubscribe] of this.subscriptions) {
      if (wanted.has(key)) continue;
      unsubscribe();
      this.subscriptions.delete(key);
    }
  }

  stop() {
    this.update([]);
  }
}
