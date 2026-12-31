import type { TimeSpan } from "./history.ts";

export interface Needed extends TimeSpan {
  readonly step: number;
}

// Loads recorded samples around a time that keeps moving. One request runs at a time, and the next one asks for the newest time.
// So a fast scrub never queues requests, and a slow server only makes the picture follow later.
export class SpanLoader {
  private loaded: Needed | null = null;
  private needed: Needed | null = null;
  private margin = 0;
  private renewAt = 0;
  private loading: AbortController | null = null;
  private readonly load: (span: Needed, signal: AbortSignal) => Promise<boolean | void>;
  private readonly onLoaded: (needed: Needed) => void;

  // `load` gets the span with its margin, and `onLoaded` the span that was needed when the request started.
  constructor(load: (span: Needed, signal: AbortSignal) => Promise<boolean | void>, onLoaded: (needed: Needed) => void) {
    this.load = load;
    this.onLoaded = onLoaded;
  }

  covers({ start, end }: TimeSpan) {
    return this.loaded !== null && start >= this.loaded.start && end <= this.loaded.end;
  }

  need(needed: Needed, margin: number) {
    this.needed = needed;
    this.margin = margin;
    if (!this.loading && !this.isReady(needed)) void this.run();
  }

  stop() {
    this.loading?.abort();
    this.loading = this.loaded = this.needed = null;
  }

  // Half of the margin is left when the next part is asked for, so a replay does not run out of samples.
  private isReady(needed: Needed) {
    const { loaded } = this;
    return loaded !== null && this.covers(needed) && needed.step >= loaded.step * 0.99 && needed.end <= this.renewAt;
  }

  private async run() {
    const loading = (this.loading = new AbortController());
    try {
      while (this.needed && !this.isReady(this.needed)) {
        const { needed } = this;
        const { start, end, step } = needed;
        const span = { start: start - this.margin, end: Math.max(end, Math.min(end + this.margin, Date.now())), step };
        let ok: boolean | void = false;
        try {
          ok = await this.load(span, loading.signal);
        } catch {
          ok = false;
        }
        if (loading.signal.aborted) return;
        if (ok === false) {
          this.onLoaded(needed);
          return;
        }
        this.loaded = span;
        this.renewAt = (end + span.end) / 2;
        this.onLoaded(needed);
      }
    } finally {
      if (this.loading === loading) this.loading = null;
    }
  }
}
