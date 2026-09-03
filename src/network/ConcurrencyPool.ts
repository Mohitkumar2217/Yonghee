/**
 * A bounded worker pool: at most `maxConcurrent` tasks submitted via
 * {@link run} are ever executing at once, regardless of how many are
 * submitted. Extra submissions queue (FIFO) and start as running ones
 * finish. See ARCHITECTURE.md §9.1 / §18.
 *
 * Used to bound both metadata-fetch concurrency and tarball-download
 * concurrency during install — two separate `ConcurrencyPool` instances
 * with independently configurable limits, since metadata calls are
 * cheap/small and tarballs are heavy (see the architecture doc's
 * networking section for the reasoning).
 */
export class ConcurrencyPool {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  public constructor(private readonly maxConcurrent: number) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent <= 0) {
      throw new Error(
        `ConcurrencyPool requires a positive integer maxConcurrent, got ${maxConcurrent}`,
      );
    }
  }

  /**
   * Runs `fn`, waiting for a free slot first if the pool is already at
   * capacity. The slot is released as soon as `fn`'s promise settles
   * (resolves OR rejects) — a failing task must not permanently occupy
   * a slot.
   */
  public async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active -= 1;
    const next = this.queue.shift();
    if (next) next();
  }

  /** How many tasks are currently executing. Exposed for tests and diagnostics (`mypm doctor`-style). */
  public get activeCount(): number {
    return this.active;
  }

  /** How many tasks are waiting for a free slot. */
  public get queuedCount(): number {
    return this.queue.length;
  }
}
