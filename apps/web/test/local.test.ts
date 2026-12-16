import type { StressPreset, StressRequest } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import presetsJson from "../../../fixtures/demo/presets.json";
import yusdJson from "../../../fixtures/demo/stress/yusd-collapse.json";
import { FixtureSnapshotClient } from "../src/data/fixture.ts";
import { LocalStressClient, type StressWorker } from "../src/data/local.ts";
import { createStressHandler, type WorkerRequest, type WorkerResponse } from "../src/data/stress-protocol.ts";
import { SourceError } from "../src/data/types.ts";

/** Runs the real worker handler in-process (jsdom has no Worker). */
function fakeWorker(): StressWorker {
  const handle = createStressHandler();
  const listeners: ((e: MessageEvent<WorkerResponse>) => void)[] = [];
  return {
    postMessage(msg: WorkerRequest) {
      const res = handle(structuredClone(msg));
      if (!res) return;
      queueMicrotask(() => {
        for (const l of listeners) l({ data: structuredClone(res) } as MessageEvent<WorkerResponse>);
      });
    },
    addEventListener(type: string, l: (e: never) => void) {
      if (type === "message") listeners.push(l as (e: MessageEvent<WorkerResponse>) => void);
    },
    terminate() {},
  } as StressWorker;
}

const presets = presetsJson as StressPreset[];
const yusd = presets.find((p) => p.id === "yusd-collapse") as StressPreset;
const client = () => new LocalStressClient(() => new FixtureSnapshotClient().latest(), fakeWorker);

const withDrop = (dropPct: number): StressRequest => ({
  ...yusd.request,
  shocks: yusd.request.shocks.map((s) => (s.type === "asset_price" ? { ...s, dropPct } : s)),
});

describe("LocalStressClient (core in a worker)", () => {
  it("reproduces the frozen yusd-collapse result exactly", async () => {
    const r = await client().run(yusd.request);
    expect(r.totalLossUsd).toEqual({ v: 5536, low: 5536, high: 8000 });
    expect(r.approximate).toBeUndefined();
    expect(r.trace).toEqual(yusdJson.trace);
  });

  it("gives the exact result for an arbitrary slider position", async () => {
    const r = await client().run(withDrop(0.5));
    // V' = 52·0.5 = 26; bad debt 45 − 26 = 19 → 0.38 of S; vault 32·0.38/80 = 0.152; 20,000 × 0.152
    expect(r.totalLossUsd.v).toBeCloseTo(3040, 6);
    expect(r.totalLossUsd.high).toBeCloseTo(8000, 6);
    expect(r.approximate).toBeUndefined();
  });

  it("answers invalid requests with a SourceError", async () => {
    const c = client();
    const bad = { ...yusd.request, shocks: [{ type: "venue_failure", nodeId: "venue:1:nowhere", lossPct: 1 }] };
    await expect(c.run(bad as StressRequest)).rejects.toBeInstanceOf(SourceError);
    await expect(c.run({ ...yusd.request, snapshotId: "other" })).rejects.toMatchObject({ code: "not_found" });
  });
});

/** A worker whose events the test fires by hand. */
function manualWorker() {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const posted: WorkerRequest[] = [];
  let terminated = false;
  const w = {
    postMessage(msg: WorkerRequest) {
      posted.push(msg);
    },
    addEventListener(type: string, l: (e: unknown) => void) {
      listeners[type] = [...(listeners[type] ?? []), l];
    },
    terminate() {
      terminated = true;
    },
  } as unknown as StressWorker;
  const fire = (type: string, e: unknown) => {
    for (const l of listeners[type] ?? []) l(e);
  };
  const runs = () => posted.filter((m): m is Extract<WorkerRequest, { type: "run" }> => m.type === "run");
  return { w, fire, runs, isTerminated: () => terminated };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("LocalStressClient worker lifecycle", () => {
  const load = () => new FixtureSnapshotClient().latest();

  it("rejects in-flight requests on a worker error, terminates it and starts a fresh worker next time", async () => {
    const a = manualWorker();
    const b = manualWorker();
    const queue = [a, b];
    const c = new LocalStressClient(load, () => (queue.shift() as ReturnType<typeof manualWorker>).w);
    const first = c.run(yusd.request);
    await tick();
    await tick();
    a.fire("error", { message: "boom" });
    await expect(first).rejects.toMatchObject({ code: "worker_error" });
    expect(a.isTerminated()).toBe(true);
    const second = c.run(yusd.request);
    await tick();
    await tick();
    expect(b.runs()).toHaveLength(1);
    // a late error from the dead worker must not touch the new worker's requests
    a.fire("error", { message: "late" });
    expect(c.inFlight).toBe(1);
    const id = b.runs()[0]?.id as number;
    const res = createStressHandler();
    res({ type: "init", snapshot: await load() });
    b.fire("message", { data: res({ type: "run", id, request: yusd.request }) });
    await expect(second).resolves.toMatchObject({ totalLossUsd: { v: 5536 } });
  });

  it("fails requests on messageerror instead of leaving them pending", async () => {
    const a = manualWorker();
    const c = new LocalStressClient(load, () => a.w);
    const p = c.run(yusd.request);
    await tick();
    await tick();
    a.fire("messageerror", {});
    await expect(p).rejects.toMatchObject({ code: "worker_message_error" });
    expect(c.inFlight).toBe(0);
  });

  it("ignores responses with unknown ids and settles each request by its own id", async () => {
    const a = manualWorker();
    const c = new LocalStressClient(load, () => a.w);
    const p1 = c.run(yusd.request);
    const p2 = c.run(withDrop(0.5));
    await tick();
    await tick();
    const [r1, r2] = a.runs();
    const handle = createStressHandler();
    handle({ type: "init", snapshot: await load() });
    a.fire("message", { data: { id: 999, ok: false, code: "x", message: "stale" } });
    a.fire("message", { data: handle({ type: "run", id: r2?.id as number, request: r2?.request }) });
    a.fire("message", { data: handle({ type: "run", id: r1?.id as number, request: r1?.request }) });
    expect((await p1).totalLossUsd.v).toBe(5536);
    expect((await p2).totalLossUsd.v).toBeCloseTo(3040, 6);
  });

  it("dispose rejects pending requests and refuses new ones", async () => {
    const a = manualWorker();
    const c = new LocalStressClient(load, () => a.w);
    const p = c.run(yusd.request);
    await tick();
    await tick();
    c.dispose();
    await expect(p).rejects.toMatchObject({ code: "disposed" });
    expect(a.isTerminated()).toBe(true);
    await expect(c.run(yusd.request)).rejects.toMatchObject({ code: "disposed" });
  });
});
