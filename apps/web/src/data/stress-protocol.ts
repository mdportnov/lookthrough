import { breakEven, runStress, StressInputError } from "@lookthrough/core";
import {
  type BreakEvenRequest,
  BreakEvenRequestSchema,
  type BreakEvenResult,
  type Snapshot,
  StressRequestSchema,
  type StressResult,
} from "@lookthrough/schema";

export type WorkerOp = "stress" | "breakeven";

export type WorkerRequest =
  | { type: "init"; snapshot: Snapshot }
  | { type: "run"; id: number; request: unknown; op?: WorkerOp };

export type WorkerResponse =
  | { id: number; ok: true; result: StressResult | BreakEvenResult }
  | { id: number; ok: false; code: string; message: string };

/** A core export that the engine stream has not built yet throws this; the UI reports it as not available. */
export function isNotImplemented(e: unknown): boolean {
  return e instanceof Error && /not implemented/.test(e.message);
}

/**
 * Message handler of the stress worker. The only place the web app produces financial numbers,
 * and it does so by calling `runStress` and `breakEven` from `@lookthrough/core` (§11.4).
 */
export function createStressHandler() {
  let snapshot: Snapshot | null = null;
  return (msg: WorkerRequest): WorkerResponse | null => {
    if (msg.type === "init") {
      snapshot = msg.snapshot;
      return null;
    }
    const fail = (code: string, message: string): WorkerResponse => ({ id: msg.id, ok: false, code, message });
    if (!snapshot) return fail("no_snapshot", "The stress worker has no snapshot yet.");
    const op = msg.op ?? "stress";
    const parsed =
      op === "breakeven" ? BreakEvenRequestSchema.safeParse(msg.request) : StressRequestSchema.safeParse(msg.request);
    if (!parsed.success) return fail("invalid_request", parsed.error.issues.map((i) => i.message).join("; "));
    const req = parsed.data;
    if (req.snapshotId !== "latest" && req.snapshotId !== snapshot.id) {
      return fail("not_found", `Snapshot ${req.snapshotId} is not loaded in the browser.`);
    }
    try {
      const result =
        op === "breakeven"
          ? breakEven(snapshot, req as BreakEvenRequest)
          : runStress(snapshot, StressRequestSchema.parse(req));
      return { id: msg.id, ok: true, result };
    } catch (e) {
      if (e instanceof StressInputError) return fail("invalid_request", e.message);
      if (isNotImplemented(e)) return fail("not_available", "This calculation is not built into the engine yet.");
      return fail("engine_error", e instanceof Error ? e.message : String(e));
    }
  };
}
