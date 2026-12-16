import { type Snapshot, StressPresetListSchema, StressResultSchema } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, runStress, suggestPresets } from "../src/index.ts";
import { DEMO_AS_OF, demoInputs, EMPTY_REGISTRY } from "./helpers.ts";
import { A, OWNER_AS_OF, ownerInputs } from "./owner-shaped.ts";

const owner = (opts?: Parameters<typeof ownerInputs>[0]): Snapshot =>
  buildSnapshot(ownerInputs(opts), EMPTY_REGISTRY, OWNER_AS_OF);
const asset = (a: string) => `asset:1:${a}`;

describe("suggestPresets v2 (C-25, R-7) on an owner-shaped lender portfolio", () => {
  const snap = owner();
  const presets = StressPresetListSchema.parse(suggestPresets(snap));
  const byId = Object.fromEntries(presets.map((p) => [p.id, p]));

  it("returns the families in the fixed order, at most six, every one with a rationale and targets", () => {
    // BTC is 6% of the pool's collateral: a 40% fall leaves every borrower above the threshold, so the bound is 0
    // and the BTC preset is dropped; the oracle preset takes the sixth place
    expect(presets.map((p) => p.id)).toEqual([
      "eth-collateral-drop",
      "weak-collateral-break",
      "stable-depeg",
      "stable-depeg-2",
      "venue-failure",
      "oracle-failure",
    ]);
    for (const p of presets) {
      expect(p.rationale).toBeTruthy();
      expect(p.targets?.length).toBeGreaterThan(0);
      expect(p.title).not.toMatch(/0x[0-9a-f]{4}/);
      expect(p.request.snapshotId).toBe(snap.id);
    }
  });

  it("never shocks a deposit asset as collateral, even when the shared pool lends against it (USDT)", () => {
    for (const p of presets.filter((x) => x.family === "collateral-drop" || x.family === "collateral-break")) {
      for (const s of p.request.shocks) {
        expect("assetId" in s && [asset(A.usdc), asset(A.usdt)].includes(s.assetId)).toBe(false);
      }
    }
    expect(snap.exposure.find((a) => a.axis === "collateral")?.rows.some((r) => r.nodeId === asset(A.usdt))).toBe(true);
  });

  it("groups ETH-linked collateral into one 40% drop and names the group in plain words", () => {
    const eth = byId["eth-collateral-drop"];
    expect(eth?.title).toBe("ETH falls 40%");
    expect(eth?.request.shocks.map((s) => ("assetId" in s ? s.assetId : "")).sort()).toEqual(
      [asset(A.weth), asset(A.wsteth)].sort(),
    );
    expect(eth?.request.shocks.every((s) => s.type === "asset_price" && s.dropPct === 0.4)).toBe(true);
    const r = runStress(snap, eth?.request ?? { snapshotId: snap.id, shocks: [] });
    expect(r.totalLossUsd.v).toBeLessThan(r.totalLossUsd.high);
    expect(r.totalLossUsd.high).toBeGreaterThan(0);
  });

  it("prefers a weak collateral outside the shared pool; depegs the deposit families; fails the largest venue", () => {
    expect(byId["weak-collateral-break"]?.request.shocks).toEqual([
      { type: "asset_price", assetId: asset(A.susds), dropPct: 0.8, oracleFollows: "auto" },
    ]);
    expect(byId["stable-depeg"]?.title).toBe("USDC trades at $0.90");
    expect(byId["stable-depeg-2"]?.title).toBe("USDT trades at $0.90");
    expect(byId["venue-failure"]?.request.shocks).toEqual([
      { type: "venue_failure", nodeId: `venue:1:${A.aUsdc}`, lossPct: 1 },
    ]);
  });

  it("drops a preset that moves nothing", () => {
    const tiny = owner({ aaveUsd: 0 });
    for (const p of suggestPresets(tiny)) {
      const r = runStress(tiny, p.request);
      expect(r.totalLossUsd.high > 0 || (r.notModelledUsd ?? 0) > 0).toBe(true);
    }
  });

  it("the demo snapshot still gets presets that run; an empty graph gives none", () => {
    const demo = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);
    const live = { ...demo, id: "2026-12-01T120000Z", synthetic: false };
    for (const p of suggestPresets(live)) expect(() => runStress(live, p.request)).not.toThrow();
    expect(suggestPresets({ ...live, graph: { nodes: [], edges: [] }, positions: [] })).toEqual([]);
  });
});

describe("pooled bound (C-25, R-8)", () => {
  const snap = owner();
  const eth = (drop: number, assumptions?: { liquidationEfficiency: number }) =>
    runStress(snap, {
      snapshotId: snap.id,
      shocks: [
        { type: "asset_price", assetId: asset(A.weth), dropPct: drop, oracleFollows: "auto" },
        { type: "asset_price", assetId: asset(A.wsteth), dropPct: drop, oracleFollows: "auto" },
      ],
      ...(assumptions ? { assumptions } : {}),
    });

  it("is monotone in the drop, keeps low ≤ v ≤ high and never exceeds a position's value", () => {
    let prev = -1;
    for (const drop of [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1]) {
      const r = StressResultSchema.parse(eth(drop));
      const aave = r.positions.find((p) => p.positionId === "aave-usdc");
      expect(aave).toBeDefined();
      const l = aave?.lossUsd ?? { low: 0, v: 0, high: 0 };
      expect(l.low).toBeLessThanOrEqual(l.v + 1e-9);
      expect(l.v).toBeLessThanOrEqual(l.high + 1e-9);
      expect(l.high).toBeLessThanOrEqual(40_000 + 1e-9);
      expect(l.high).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = l.high;
    }
  });

  it("a 0% drop gives 0; a 40% ETH drop gives v = 0 and a positive bound with its basis", () => {
    expect(eth(0).totalLossUsd).toEqual({ v: 0, low: 0, high: 0 });
    const r = eth(0.4);
    const aave = r.positions.find((p) => p.positionId === "aave-usdc");
    expect(aave?.lossUsd.v).toBe(0);
    expect(aave?.lossUsd.high).toBeGreaterThan(0);
    expect(aave?.path?.at(-1)).toEqual({ rule: "position_loss", nodeId: "position:aave-usdc" });
    expect(r.basis?.high).toBe("every borrower in the pool at the liquidation threshold");
    expect(r.notModelled.find((n) => n.code === "pooled-borrowers")?.positionIds).toEqual(["aave-usdc"]);
    const step = r.trace.find((t) => t.nodeId === `venue:1:${A.aUsdc}`);
    expect(step?.lossUsdHigh).toBeGreaterThan(step?.lossUsd ?? 0);
  });

  it("without pool aggregates the pooled exposure is not modelled and counted in dollars", () => {
    const bare = owner({ withPool: false });
    const r = runStress(bare, {
      snapshotId: bare.id,
      shocks: [{ type: "asset_price", assetId: asset(A.weeth), dropPct: 0.8, oracleFollows: "auto" }],
    });
    expect(r.resultKind).toBe("not-modelled");
    expect(r.totalLossUsd.high).toBe(0);
    expect(r.notModelledUsd).toBeCloseTo(40_000 * 0.15, 6);
    expect(r.positions.find((p) => p.positionId === "aave-usdc")?.exposedNotModelledUsd).toBeCloseTo(6_000, 6);
  });

  it("result kinds: point, range and bound", () => {
    const point = runStress(snap, {
      snapshotId: snap.id,
      shocks: [{ type: "venue_failure", nodeId: `venue:1:${A.fluid}`, lossPct: 1 }],
    });
    expect(point.resultKind).toBe("point");
    expect(point.affectedUsd).toBe(25_000);
    expect((point.affectedUsd ?? 0) + (point.unaffectedUsd ?? 0)).toBeCloseTo(snap.totals.valueUsd.v ?? 0, 6);
    expect(eth(0.4).resultKind).toMatch(/range|bound/);
  });
});
