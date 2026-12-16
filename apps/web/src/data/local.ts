import type { BreakEvenRequest, BreakEvenResult, Snapshot, StressRequest } from "@lookthrough/schema";
import type { WorkerOp, WorkerRequest, WorkerResponse } from "./stress-protocol.ts";
import { type ClientStressResult, SourceError, type StressClient } from "./types.ts";
import { parseBreakEven, parseStressResult } from "./validate.ts";

/** The subset of `Worker` the client uses; tests pass an in-process fake. */
export type StressWorker = {
  postMessage(message: WorkerRequest): void;
  addEventListener(type: "message", listener: (e: MessageEvent<WorkerResponse>) => void): void;
  addEventListener(type: "messageerror", listener: (e: MessageEvent) => void): void;
  addEventListener(type: "error", listener: (e: ErrorEvent) => void): void;
  terminate(): void;
};

const defaultWorker = (): StressWorker =>
  new Worker(new URL("./stress.worker.ts", import.meta.url), { type: "module", name: "lookthrough-stress" });

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void };

/**
 * `runStress` from `@lookthrough/core` in a Web Worker over the loaded snapshot: exact results for any
 * slider position, no server (§11.4). Results are validated against the contract like any other source.
 *
 * Every request carries an id; a response is delivered only to the request with that id on the worker that
 * is current, so a late answer from a crashed or disposed worker can never settle a newer request. A worker
 * `error` or `messageerror` fails that worker's in-flight requests, terminates it, and the next request
 * starts a fresh one. `dispose()` rejects everything still in flight.
 */
export class LocalStressClient implements StressClient {
  private worker: StressWorker | null = null;
  private ready: Promise<StressWorker> | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private disposed = false;

  constructor(
    private readonly loadSnapshot: () => Promise<Snapshot>,
    private readonly createWorker: () => StressWorker = defaultWorker,
  ) {}

  private fail(worker: StressWorker, err: Error): void {
    if (worker !== this.worker) return;
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.worker = null;
    this.ready = null;
    try {
      worker.terminate();
    } catch {
      // already gone
    }
  }

  private start(): Promise<StressWorker> {
    this.ready ??= this.loadSnapshot().then((snapshot) => {
      if (this.disposed) throw new SourceError("disposed", "The stress engine was shut down.");
      const worker = this.createWorker();
      worker.addEventListener("message", (e: MessageEvent<WorkerResponse>) => {
        if (worker !== this.worker) return;
        const id = e.data?.id;
        const p = typeof id === "number" ? this.pending.get(id) : undefined;
        if (!p) return;
        this.pending.delete(id);
        p.resolve(e.data);
      });
      worker.addEventListener("messageerror", () => {
        this.fail(worker, new SourceError("worker_message_error", "The stress engine sent an unreadable answer."));
      });
      worker.addEventListener("error", (e: ErrorEvent) => {
        this.fail(worker, new SourceError("worker_error", `The stress engine stopped: ${e.message || "worker error"}`));
      });
      this.worker = worker;
      worker.postMessage({ type: "init", snapshot });
      return worker;
    });
    const ready = this.ready;
    ready.catch(() => {
      if (this.ready === ready) this.ready = null;
    });
    return ready;
  }

  private async call(op: WorkerOp, req: unknown): Promise<unknown> {
    if (this.disposed) throw new SourceError("disposed", "The stress engine was shut down.");
    const worker = await this.start();
    const id = this.nextId++;
    const response = await new Promise<WorkerResponse>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ type: "run", id, request: req, op });
      } catch (e) {
        this.pending.delete(id);
        reject(new SourceError("worker_error", `Cannot reach the stress engine: ${String(e)}`));
      }
    });
    if (!response.ok) throw new SourceError(response.code, response.message);
    return response.result;
  }

  async run(req: StressRequest): Promise<ClientStressResult> {
    return parseStressResult(await this.call("stress", req));
  }

  async breakEven(req: BreakEvenRequest): Promise<BreakEvenResult> {
    return parseBreakEven(await this.call("breakeven", req));
  }

  /** Number of requests still waiting for the worker (for tests and diagnostics). */
  get inFlight(): number {
    return this.pending.size;
  }

  dispose(): void {
    this.disposed = true;
    const err = new SourceError("disposed", "The stress engine was shut down.");
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }
}
