import type { StressPreset } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import presetsJson from "../../../fixtures/demo/presets.json";
import { FixtureSnapshotClient, FixtureStressClient } from "../src/data/fixture.ts";
import { matchPreset } from "../src/data/match.ts";
import { ContractError } from "../src/data/types.ts";

const presets = presetsJson as StressPreset[];
const yusd = presets.find((p) => p.id === "yusd-collapse") as StressPreset;

describe("fixture clients", () => {
  it("loads and validates the demo snapshot", async () => {
    const snap = await new FixtureSnapshotClient().latest();
    expect(snap.synthetic).toBe(true);
    expect(snap.totals.valueUsd.v).toBe(100000);
    expect(snap.exposure).toHaveLength(8);
  });

  it("returns the preset result for an exact request", async () => {
    const r = await new FixtureStressClient().run(yusd.request);
    expect(r.totalLossUsd).toEqual({ v: 5536, low: 5536, high: 8000 });
    expect(r.approximate).toBeUndefined();
  });

  it("returns the nearest preset with approximate: true for a moved slider", async () => {
    const shock = yusd.request.shocks[0];
    if (shock?.type !== "asset_price") throw new Error("fixture changed");
    const req = { ...yusd.request, shocks: [{ ...shock, dropPct: 0.5, oracleFollows: true }] };
    const r = await new FixtureStressClient().run(req);
    expect(r.approximate).toBe(true);
    expect(r.basedOnPreset).toBe("yusd-collapse");
  });

  it("treats key order and default assumptions as the same request", () => {
    const shock = yusd.request.shocks[0];
    if (shock?.type !== "asset_price") throw new Error("fixture changed");
    const reordered = {
      snapshotId: "demo",
      assumptions: { ltvProfile: "market-average" as const, liquidationEfficiency: 0.9 },
      shocks: [
        { oracleFollows: shock.oracleFollows, dropPct: shock.dropPct, assetId: shock.assetId, type: shock.type },
      ],
    };
    expect(matchPreset(reordered, presets)).toEqual({ preset: yusd, exact: true });
  });

  it("refuses a scenario that shares no shocks with any preset", async () => {
    await expect(
      new FixtureStressClient().run({
        snapshotId: "demo",
        shocks: [{ type: "venue_failure", nodeId: "protocol:sky", lossPct: 1 }],
      }),
    ).rejects.toThrow(/preset/);
  });

  it("rejects an invalid snapshot with a ContractError naming the path", async () => {
    const client = new FixtureSnapshotClient({ snapshot: { schemaVersion: "1.0", id: 7 }, presets: [], stress: {} });
    const err = await client.latest().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContractError);
    expect((err as ContractError).issues).toMatch(/id/);
  });
});
