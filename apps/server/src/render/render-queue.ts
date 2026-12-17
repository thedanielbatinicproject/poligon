type Job = () => Promise<void>;

/**
 * A small in-process job queue with limited concurrency. Jobs share a key (one per document):
 * a new request for a key that is still waiting replaces the waiting job, and a request for a
 * key that is running is queued to run once more afterwards. So a burst of "compile" clicks
 * costs at most one running and one waiting compile per document.
 */
export class RenderQueue {
  private readonly waiting = new Map<string, Job>();
  private readonly running = new Set<string>();
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly concurrency: number,
    private readonly onError: (err: unknown, key: string) => void = () => {},
  ) {}

  enqueue(key: string, job: Job): void {
    this.waiting.delete(key); // re-insert at the end: the newest request wins
    this.waiting.set(key, job);
    this.pump();
  }

  isPending(key: string): boolean {
    return this.waiting.has(key) || this.running.has(key);
  }

  get stats() {
    return { queued: this.waiting.size, running: this.running.size, concurrency: this.concurrency };
  }

  /** Resolves when nothing is waiting or running (for tests and shutdown). */
  idle(): Promise<void> {
    if (this.waiting.size === 0 && this.running.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private pump(): void {
    for (const [key, job] of this.waiting) {
      if (this.running.size >= this.concurrency) break;
      if (this.running.has(key)) continue;
      this.waiting.delete(key);
      this.running.add(key);
      void job()
        .catch((err: unknown) => this.onError(err, key))
        .finally(() => {
          this.running.delete(key);
          this.pump();
          if (this.waiting.size === 0 && this.running.size === 0) {
            const waiters = this.idleWaiters;
            this.idleWaiters = [];
            waiters.forEach((w) => w());
          }
        });
    }
  }
}
