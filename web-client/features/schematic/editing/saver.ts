export class Saver<T, R> {
  private waiting: { readonly value: T } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private isSaving = false;
  private readonly save: (value: T) => Promise<R>;
  private readonly onSaved: (result: R) => void;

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
      this.isSaving = false;
    }
  }
}
