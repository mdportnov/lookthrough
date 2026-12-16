import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ApiErrorSchema,
  BreakEvenResultSchema,
  FutureViewSchema,
  ReplayDatasetSchema,
  ReplayListResponseSchema,
  ScheduleSchema,
  type Snapshot,
  SnapshotDiffSchema,
  TimelineResponseSchema,
} from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { demoStoreParts, loadPresets } from "../src/demo.ts";
import { isPublicRpc } from "../src/rpc.ts";
import { parseEvery, Scheduler } from "../src/schedule.ts";
import { fixedStore, openStore } from "../src/store.ts";

const demo = demoStoreParts();
const registry = demo.inputs.registry ?? { assets: [], oracles: [], curators: [] };
const demoApp = () =>
  createApp({
    mode: "demo",
    version: "0",
    store: fixedStore(demo.snapshot, { history: demo.history, inputs: demo.inputs }),
    presets: loadPresets(),
    registry: () => registry,
    log: () => {},
  });
const get = (app: ReturnType<typeof createApp>, path: string) => app.request(`http://127.0.0.1:8787${path}`);
const send = (app: ReturnType<typeof createApp>, method: string, path: string, body: unknown) =>
  app.request(`http://127.0.0.1:8787${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("phase 2 routes in demo mode (C-33, C-34, C-37)", () => {
  it("GET /api/timeline: seven demo days, ascending; positions on request", async () => {
    const t = TimelineResponseSchema.parse(await (await get(demoApp(), "/api/timeline?positions=1")).json());
    expect(t.points).toHaveLength(7);
    expect(t.points.map((p) => p.asOf)).toEqual([...t.points.map((p) => p.asOf)].sort());
    expect(t.positions?.["steakhouse-usdc"]).toHaveLength(7);
    expect(Object.keys(t.exposure?.collateral ?? {}).length).toBeGreaterThan(0);
    const bad = await get(demoApp(), "/api/timeline?days=0");
    expect(bad.status).toBe(400);
  });

  it("GET /api/diff?from=yesterday&to=latest: day 6 → demo, ΔV splits exactly", async () => {
    const d = SnapshotDiffSchema.parse(await (await get(demoApp(), "/api/diff?from=yesterday&to=latest")).json());
    expect(d.from.id).toBe("demo-day-6");
    expect(d.to.id).toBe("demo");
    const v = d.totals.value;
    const sum = (v.flowUsd ?? 0) + (v.yieldUsd ?? 0) + (v.priceUsd ?? 0) + d.totals.unattributedUsd;
    expect(sum).toBeCloseTo(v.deltaUsd ?? 0, 6);
    const missing = await get(demoApp(), "/api/diff?from=nope&to=latest");
    expect(missing.status).toBe(404);
  });

  it("GET /api/future: the Hightide cap raise as an upper bound; the future snapshot can be stressed", async () => {
    const app = demoApp();
    const f = FutureViewSchema.parse(await (await get(app, "/api/future?until=2026-12-31T00:00:00Z")).json());
    expect(f.applied).toHaveLength(1);
    expect(f.diffV.exposure).toEqual([]);
    expect(f.diffHigh.exposure.find((r) => r.label.startsWith("yUSD"))?.toUsd).toBeCloseTo(15000, 2);
    const preset = loadPresets()[0];
    if (!preset) throw new Error("no preset");
    const res = await send(app, "POST", "/api/stress", { ...preset.request, snapshotId: f.future.high.id });
    expect(res.status).toBe(200);
    expect((await get(app, "/api/future?until=tomorrow")).status).toBe(400);
  });

  it("POST /api/breakeven: the §3.3 reference; bad bodies are 400", async () => {
    const preset = loadPresets()[0];
    const res = await send(demoApp(), "POST", "/api/breakeven", {
      snapshotId: "latest",
      scenario: preset?.request,
      positionIds: ["hightide-usdc"],
      months: [12],
    });
    const r = BreakEvenResultSchema.parse(await res.json());
    expect(r.rows[0]?.monthsOfYield?.v).toBeCloseTo(46.78, 2);
    expect(r.rows[0]?.thresholds[0]?.v).toBeCloseTo(0.3053, 4);
    const bad = await send(demoApp(), "POST", "/api/breakeven", { snapshotId: "latest", months: [99] });
    expect(bad.status).toBe(400);
    ApiErrorSchema.parse(await bad.json());
  });

  it("schedule: GET off in demo, PUT refused", async () => {
    expect(ScheduleSchema.parse(await (await get(demoApp(), "/api/schedule")).json()).everyMinutes).toBeNull();
    const res = await send(demoApp(), "PUT", "/api/schedule", { everyMinutes: 360 });
    expect(res.status).toBe(400);
  });

  it("replays: the synthetic example is listed and served", async () => {
    const list = ReplayListResponseSchema.parse(await (await get(demoApp(), "/api/replays")).json());
    expect(list.items.map((i) => i.id)).toContain("_example");
    const d = ReplayDatasetSchema.parse(await (await get(demoApp(), "/api/replays/_example")).json());
    expect(d.manifest.synthetic).toBe(true);
    expect((await get(demoApp(), "/api/replays/..%2Fdemo")).status).toBe(404);
  });
});

describe("points table and live routes (spec §5.2)", () => {
  const at = (s: Snapshot, iso: string): Snapshot => ({ ...s, id: iso.replace(/:/g, ""), asOf: iso, synthetic: false });

  it("points are written with the snapshot and backfilled for older rows; own-history share price lookup", () => {
    const path = join(mkdtempSync(join(tmpdir(), "lookthrough-")), "p.db");
    const store = openStore(path);
    for (const [i, s] of demo.history.entries()) store.save(at(s, s.asOf), i === 0 ? demo.inputs : undefined);
    const t = store.timeline(3650, true);
    expect(t.points).toHaveLength(6);
    const first = demo.history[0] as Snapshot;
    const hit = store.sharePriceAt("steakhouse-usdc", "2026-11-01T00:00:00Z", first.asOf);
    expect(hit?.sharePrice).toBe(first.positions.find((p) => p.id === "steakhouse-usdc")?.sharePrice?.v);
    expect(store.inputs(first.asOf.replace(/:/g, ""))?.positions.length).toBe(demo.inputs.positions.length);
    expect(store.atOrBefore("2026-11-27T00:00:00Z")?.asOf).toBe("2026-11-26T12:00:00Z");
    store.close();
    const again = openStore(path);
    expect(again.timeline(3650, false).points).toHaveLength(6);
    again.close();
  });

  it("PUT /api/schedule in live mode; a missed run after sleep runs once", async () => {
    let now = Date.parse("2026-12-12T00:00:00Z");
    let runs = 0;
    const saved: (number | null)[] = [];
    const scheduler = new Scheduler({
      everyMinutes: null,
      run: async () => {
        runs++;
      },
      now: () => now,
      onChange: (m) => saved.push(m),
    });
    const app = createApp({ mode: "live", version: "0", store: openStore(":memory:"), scheduler, log: () => {} });
    const res = await send(app, "PUT", "/api/schedule", { everyMinutes: 360 });
    const s = ScheduleSchema.parse(await res.json());
    expect(s).toEqual({ everyMinutes: 360, nextRunAt: "2026-12-12T06:00:00Z", lastRunAt: null });
    expect(saved).toEqual([360]);
    expect((await send(app, "PUT", "/api/schedule", { everyMinutes: 5 })).status).toBe(400);
    await scheduler.tick();
    expect(runs).toBe(0);
    now += 3 * 24 * 3_600_000; // the laptop slept three days
    await scheduler.tick();
    await scheduler.tick();
    expect(runs).toBe(1);
    expect(scheduler.get().nextRunAt).toBe("2026-12-15T06:00:00Z");
    scheduler.set(null);
    now += 7 * 3_600_000;
    await scheduler.tick();
    expect(runs).toBe(1);
  });

  it("parseEvery accepts 30m…24h only", () => {
    expect(parseEvery("6h")).toBe(360);
    expect(parseEvery("30m")).toBe(30);
    expect(parseEvery("1d")).toBe(1440);
    expect(() => parseEvery("10m")).toThrow();
    expect(() => parseEvery("2d")).toThrow();
  });

  it("public RPC hosts are public even when set through the env variable (T4)", () => {
    expect(isPublicRpc("https://ethereum-rpc.publicnode.com")).toBe(true);
    expect(isPublicRpc("https://rpc.ankr.com/eth")).toBe(true);
    expect(isPublicRpc("https://rpc.ankr.com/eth/0123abcd")).toBe(false);
    expect(isPublicRpc("https://eth-mainnet.g.alchemy.com/v2/KEY")).toBe(false);
  });
});
