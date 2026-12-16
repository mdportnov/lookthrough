// Scheduled refresh (spec §5.1, C-33): off by default; one collect per due time, through the caller's queue.
import { SCHEDULE_MAX_MINUTES, SCHEDULE_MIN_MINUTES, type Schedule } from "@lookthrough/schema";

export type SchedulerOptions = {
  everyMinutes: number | null;
  /** collect and store a snapshot (the wallet queue: never two collects at once) */
  run: () => Promise<unknown>;
  now?: () => number;
  log?: (line: string) => void;
  /** called after set() so the caller can persist the setting */
  onChange?: (everyMinutes: number | null) => void;
};

const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

/** "30m", "6h", "1d", or plain minutes → minutes within 30 min … 24 h. */
export function parseEvery(text: string): number {
  const m = /^(\d+)\s*(m|min|h|d)?$/i.exec(text.trim());
  if (!m) throw new Error(`"${text}" is not a duration such as 30m, 6h or 24h`);
  const n = Number(m[1]);
  const unit = (m[2] ?? "m").toLowerCase();
  const minutes = unit === "h" ? n * 60 : unit === "d" ? n * 1440 : n;
  if (minutes < SCHEDULE_MIN_MINUTES || minutes > SCHEDULE_MAX_MINUTES) {
    throw new Error(`the refresh interval must be between ${SCHEDULE_MIN_MINUTES} minutes and 24 hours`);
  }
  return minutes;
}

/**
 * A due run starts at most once per tick; a run missed while the machine slept runs once on the next tick, then the
 * next run is `everyMinutes` after that one (no catch-up of every missed slot).
 */
export class Scheduler {
  private every: number | null;
  private next: number | null = null;
  private last: number | null = null;
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly now: () => number;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: SchedulerOptions) {
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((l) => console.error(l));
    this.every = opts.everyMinutes;
    if (this.every !== null) this.next = this.now() + this.every * 60_000;
  }

  get(): Schedule {
    return {
      everyMinutes: this.every,
      nextRunAt: this.next === null ? null : iso(this.next),
      lastRunAt: this.last === null ? null : iso(this.last),
    };
  }

  set(everyMinutes: number | null): Schedule {
    this.every = everyMinutes;
    this.next = everyMinutes === null ? null : this.now() + everyMinutes * 60_000;
    this.opts.onChange?.(everyMinutes);
    return this.get();
  }

  /** Run once if due. Resolves when that run (if any) has finished. */
  tick(): Promise<void> {
    if (this.running) return this.running;
    if (this.every === null || this.next === null || this.now() < this.next) return Promise.resolve();
    const started = this.now();
    this.last = started;
    this.next = started + this.every * 60_000;
    this.running = this.opts
      .run()
      .then(
        () => undefined,
        (e: unknown) => this.log(`schedule: refresh failed: ${e instanceof Error ? e.message : String(e)}`),
      )
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  start(intervalMs = 60_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
