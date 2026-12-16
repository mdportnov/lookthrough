import type { BreakEvenRequest, StressPreset } from "@lookthrough/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import breakEvenRequest from "../../../fixtures/demo/breakeven/yusd-collapse.request.json";
import presetsJson from "../../../fixtures/demo/presets.json";
import { FixtureSnapshotClient, FixtureStressClient } from "../src/data/fixture.ts";
import { HttpHistoryClient, StaticHistoryClient, timelineOf, yesterdayOf } from "../src/data/history.ts";
import { HttpStressClient } from "../src/data/http.ts";
import { SourceError } from "../src/data/types.ts";

const statics = () => new StaticHistoryClient(() => new FixtureSnapshotClient().latest());

describe("StaticHistoryClient (local and fixture sources)", () => {
  it("reads the seven demo days into a timeline without arithmetic", async () => {
    const t = await statics().timeline({ positions: true });
    expect(t.points).toHaveLength(7);
    expect(t.points[0]?.asOf).toBe("2026-11-25T12:00:00Z");
    expect(t.points.at(-1)?.valueUsd).toBe(100000);
    expect(t.positions?.["steakhouse-usdc"]?.map((p) => p.valueUsd)).toContain(24989.59);
    expect(Object.keys(t.exposure?.collateral ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(t.exposure?.collateral ?? {}).length).toBeLessThanOrEqual(10);
  });

  it("limits the timeline to the asked number of days", async () => {
    const t = await statics().timeline({ days: 2 });
    expect(t.points.map((p) => p.snapshotId)).toEqual(["demo-day-5", "demo-day-6", "demo-day-7"]);
    expect(t.positions).toBeUndefined();
  });

  it("finds yesterday as the latest snapshot at least 20 hours older", () => {
    const list = [
      { asOf: "2026-11-29T12:00:00Z", id: "a" },
      { asOf: "2026-11-30T12:00:00Z", id: "b" },
      { asOf: "2026-12-01T00:00:00Z", id: "c" },
    ];
    expect(yesterdayOf(list, { asOf: "2026-12-01T12:00:00Z" })?.id).toBe("b");
    expect(yesterdayOf(list, { asOf: "2026-11-30T07:59:00Z" })).toBeNull();
  });

  it("answers a missing base with not_enough_history, unknown ids with not_found", async () => {
    await expect(statics().diff("nope", "latest")).rejects.toMatchObject({ code: "not_found" });
    await expect(statics().diff("yesterday", "demo-day-1")).rejects.toMatchObject({ code: "not_enough_history" });
  });

  it("lists the replay datasets and loads the synthetic example", async () => {
    const c = statics();
    const list = await c.replays();
    const ids = list.items.map((i) => i.id);
    expect(ids).toContain("_example");
    expect(ids).toContain("stream-xusd-2025-11");
    expect(list.items.find((i) => i.id === "_example")).toMatchObject({ ready: true, synthetic: true });
    const d = await c.replay("_example");
    expect(d.result?.frames.length).toBeGreaterThan(0);
    expect(d.result?.misses.length).toBeGreaterThan(0);
    await expect(c.replay("missing")).rejects.toMatchObject({ code: "not_found" });
  });

  it("builds an empty-safe timeline from no snapshots", () => {
    expect(timelineOf([]).points).toEqual([]);
  });
});

describe("FixtureStressClient.breakEven", () => {
  const presets = presetsJson as StressPreset[];
  const yusd = presets.find((p) => p.id === "yusd-collapse") as StressPreset;
  it("answers the frozen yusd-collapse rows, narrowed to the months asked", async () => {
    const req: BreakEvenRequest = {
      snapshotId: "demo",
      scenario: { ...yusd.request, snapshotId: "demo" },
      positionIds: ["hightide-usdc"],
      months: [12],
    };
    const r = await new FixtureStressClient().breakEven(req);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.thresholds.map((t) => t.months)).toEqual([12]);
    expect(r.rows[0]?.breakEvenYears?.v).toBeCloseTo(10.646, 3);
  });

  it("answers no_fixture for a scenario without a frozen result", async () => {
    const req = { ...(breakEvenRequest as BreakEvenRequest), scenario: { ...yusd.request, shocks: [] } };
    await expect(new FixtureStressClient().breakEven(req)).rejects.toMatchObject({ code: "no_fixture" });
  });
});

describe("http clients against an older server", () => {
  afterEach(() => vi.unstubAllGlobals());
  const notFound = () =>
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: "not_found", message: "No such route." } }), { status: 404 }),
    );

  it("turns an unknown route into not_available", async () => {
    vi.stubGlobal("fetch", notFound());
    await expect(new HttpHistoryClient("").timeline()).rejects.toMatchObject({ code: "not_available" });
    await expect(new HttpStressClient("").breakEven(breakEvenRequest as BreakEvenRequest)).rejects.toBeInstanceOf(
      SourceError,
    );
  });

  it("asks the C-33 routes with their query", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            points: [
              { snapshotId: "a", asOf: "2026-12-01T00:00:00Z", valueUsd: 1, withdrawableUsd: 1, statedApy: null },
            ],
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const t = await new HttpHistoryClient("http://x").timeline({ days: 30, positions: true });
    expect(t.points).toHaveLength(1);
    expect(String(fetchMock.mock.calls[0]?.[0 as never])).toBe("http://x/api/timeline?days=30&positions=1");
  });
});
