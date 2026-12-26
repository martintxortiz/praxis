/** Saves one version at a time. Versions that arrive meanwhile wait, and only the latest of them is saved. */
export class Saver<T, R> {
  private waiting: { readonly value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isSaving = false;
  private readonly save: (value: T) => Promise<R>;
  private readonly onSaved: (result: R) => void;

  /** `save` must not throw. `onSaved` is not called for versions that already have a successor waiting. */
  constructor(save: (value: T) => Promise<R>, onSaved: (result: R) => void) {
    this.save = save;
    this.onSaved = onSaved;
  }

  get isBusy() {
    return this.isSaving || this.waiting !== null;
  }

  schedule(value: T, delayMs = 0) {
    this.waiting = { value };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delayMs);
  }

  /** Saves what is waiting now instead of after its delay. */
  async flush() {
    clearTimeout(this.timer);
    if (this.isSaving) return;
    this.isSaving = true;
    try {
      while (this.waiting) {
        const { value } = this.waiting;
        this.waiting = null;
        const result = await this.save(value);
        if (!this.waiting) this.onSaved(result);
      }
    } finally {
      this.isSaving = false; // Also after an unexpected error, or nothing would ever be saved again.
    }
  }
}
