import { checkStressResult, type Shock, type Snapshot, StressResultSchema } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, marketBadDebt, runStress, StressInputError } from "../src/index.ts";
import { DEMO_AS_OF, deepDiff, demoInputs, demoPresets, demoResult, EMPTY_REGISTRY } from "./helpers.ts";

const snap: Snapshot = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);
const YUSD = "asset:1:0x3333333333333333333333333333333333333333";
const WSTETH = "asset:1:0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0";

/** usd fields within 0.01, everything else within 1e-6; formula text is not compared (C-08). */
const tol = (path: string) =>
  /lossUsd|totalLossUsd|inputs\.(B|S|V|allocationUsd|tvlUsd|valueUsd)/.test(path) ? 0.01 : 1e-6;
const skipFormula = (path: string) => path.endsWith(".formula");

describe("presets (E3)", () => {
  for (const preset of demoPresets()) {
    it(`${preset.id} matches fixtures/demo/stress/${preset.id}.json`, () => {
      const result = runStress(snap, preset.request);
      expect(() => StressResultSchema.parse(result)).not.toThrow();
      expect(checkStressResult(snap, result)).toEqual([]);
      expect(deepDiff(result, demoResult(preset.id), tol, skipFormula)).toEqual([]);
    });
  }

  it("yusd-collapse gives exactly 5536.00 / 8000.00", () => {
    const r = runStress(snap, demoPresets()[0]?.request ?? { snapshotId: "demo", shocks: [] });
    expect(r.totalLossUsd).toEqual({ v: 5536, low: 5536, high: 8000 });
  });

  it("eth-crash-40 bounds the shared Aave pool and lists what the bound leaves out (C-25)", () => {
    const preset = demoPresets().find((p) => p.id === "eth-crash-40");
    const r = runStress(snap, preset?.request ?? { snapshotId: "demo", shocks: [] });
    const aave = r.positions.find((p) => p.positionId === "aave-usdc");
    expect(aave?.lossUsd.v).toBe(0);
    expect(aave?.lossUsd.high).toBeCloseTo(3393, 6);
    expect(r.notModelled.find((n) => n.code === "pooled-borrowers")?.nodeId).toBe(
      "venue:1:0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c",
    );
    expect(r.notModelledUsd).toBe(0);
  });
});

describe("shock types", () => {
  it("oracle_failure drains every non-pooled market priced by the oracle", () => {
    const r = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "oracle_failure", oracleId: "oracle:1:0x9999999999999999999999999999999999999999" }],
    });
    expect(r.totalLossUsd.v).toBeCloseTo(800, 6);
    expect(r.totalLossUsd.high).toBeCloseTo(8000, 6);
    expect(r.trace.map((s) => s.rule)).toEqual([
      "shock_origin",
      "market_drain_bound",
      "vault_socialization",
      "position_loss",
    ]);
    expect(checkStressResult(snap, r)).toEqual([]);
  });

  it("oracle_failure on the shared Aave oracle is not modelled", () => {
    const r = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "oracle_failure", oracleId: "oracle:1:0x6666666666666666666666666666666666666666" }],
    });
    expect(r.totalLossUsd.v).toBe(0);
    expect(r.notModelled.filter((n) => n.nodeId.includes("aave-v3"))).toHaveLength(2);
  });

  it("venue_failure on a protocol hits every venue and direct holding through it", () => {
    const morpho = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "venue_failure", nodeId: "protocol:morpho", lossPct: 0.5 }],
    });
    expect(morpho.totalLossUsd.v).toBeCloseTo(22_500, 6);
    const erc20 = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "venue_failure", nodeId: "protocol:erc20", lossPct: 1 }],
    });
    expect(erc20.totalLossUsd.v).toBeCloseTo(10_000, 6);
    expect(erc20.positions.find((p) => p.positionId === "wsteth")?.rules).toEqual(["venue_failure", "position_loss"]);
  });

  it("venue_failure on a market socializes through the vault", () => {
    const r = runStress(snap, {
      snapshotId: "demo",
      shocks: [
        {
          type: "venue_failure",
          nodeId: "market:1:0xb1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1",
          lossPct: 1,
        },
      ],
    });
    expect(r.totalLossUsd.v).toBeCloseTo(8000, 6);
  });

  it("explicit oracleFollows overrides the oracle kind", () => {
    const fixed = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "asset_price", assetId: YUSD, dropPct: 0.8, oracleFollows: false }],
    });
    const live = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "asset_price", assetId: YUSD, dropPct: 0.8, oracleFollows: true }],
    });
    expect(fixed.totalLossUsd.v).toBeCloseTo(5536, 6);
    expect(live.totalLossUsd.v).not.toBeCloseTo(fixed.totalLossUsd.v, 2);
    expect(live.notModelled.some((n) => n.reason.startsWith("DEX depth"))).toBe(true);
    expect(fixed.notModelled.some((n) => n.reason.startsWith("DEX depth"))).toBe(false);
  });

  it("opaque backing nodes can be shocked and pass through backed_by", () => {
    const r = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "asset_price", assetId: "opaque:offchain-fund-demo", dropPct: 1, oracleFollows: "auto" }],
    });
    const yusd = r.trace.find((s) => s.nodeId === YUSD);
    expect(yusd?.rule).toBe("backing_passthrough");
    expect(yusd?.lossShare).toBeCloseTo(0.6, 12);
  });

  it("assumptions are echoed with defaults and at-lltv raises the estimate", () => {
    const base = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "asset_price", assetId: WSTETH, dropPct: 0.4, oracleFollows: "auto" }],
    });
    const atLltv = runStress(snap, {
      snapshotId: "demo",
      shocks: [{ type: "asset_price", assetId: WSTETH, dropPct: 0.4, oracleFollows: "auto" }],
      assumptions: { ltvProfile: "at-lltv" },
    });
    expect(base.assumptions).toEqual({ liquidationEfficiency: 0.9, ltvProfile: "market-average" });
    expect(atLltv.assumptions.ltvProfile).toBe("at-lltv");
    expect(atLltv.totalLossUsd.v).toBeGreaterThan(base.totalLossUsd.v);
  });

  it("rejects nodes the snapshot does not have", () => {
    expect(() =>
      runStress(snap, {
        snapshotId: "demo",
        shocks: [{ type: "asset_default", assetId: "asset:1:0xnope", recovery: 0.5 }],
      }),
    ).toThrow(StressInputError);
    expect(() =>
      runStress(snap, { snapshotId: "demo", shocks: [{ type: "venue_failure", nodeId: "chain:1", lossPct: 0.5 }] }),
    ).toThrow(StressInputError);
  });
});

describe("marketBadDebt", () => {
  const m = { S: 50, B: 45, V: 52, L: 0.915 };
  const a = { liquidationEfficiency: 0.9, ltvProfile: "market-average" as const };
  it("fixed oracle reference numbers (§10)", () => {
    const t = marketBadDebt(0.8, false, m, a)?.tri;
    expect(t?.v).toBeCloseTo(0.692, 12);
    expect(t?.low).toBeCloseTo(0.692, 12);
    expect(t?.high).toBe(1);
  });
  it("small drift does not trigger the drain bound (C-07)", () => {
    expect(marketBadDebt(0.02, false, m, a)?.tri.high).toBe(0);
  });
  it("returns null without supply or borrow", () => {
    expect(marketBadDebt(0.5, true, { ...m, S: null }, a)).toBeNull();
    expect(marketBadDebt(0.5, true, { ...m, V: null, L: null }, a)).toBeNull();
  });
});

describe("properties", () => {
  let seed = 42;
  const rand = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const assets = snap.graph.nodes.filter((n) => n.type === "asset" || n.type === "opaque").map((n) => n.id);
  const venues = snap.graph.nodes
    .filter((n) => ["venue", "market", "protocol", "curator"].includes(n.type))
    .map((n) => n.id);
  const oracles = snap.graph.nodes.filter((n) => n.type === "oracle").map((n) => n.id);
  const randomShock = (): Shock => {
    const r = rand();
    if (r < 0.45)
      return {
        type: "asset_price",
        assetId: pick(assets),
        dropPct: rand(),
        oracleFollows: pick([true, false, "auto" as const]),
      };
    if (r < 0.7) return { type: "asset_default", assetId: pick(assets), recovery: rand() };
    if (r < 0.85) return { type: "venue_failure", nodeId: pick(venues), lossPct: rand() };
    return { type: "oracle_failure", oracleId: pick(oracles) };
  };

  it("loss is monotone in dropPct for every asset", () => {
    for (const assetId of assets) {
      for (const oracleFollows of [true, false, "auto" as const]) {
        let prev = { v: 0, low: 0, high: 0 };
        for (let i = 0; i <= 20; i++) {
          const r = runStress(snap, {
            snapshotId: "demo",
            shocks: [{ type: "asset_price", assetId, dropPct: i / 20, oracleFollows }],
          });
          for (const k of ["v", "low", "high"] as const)
            expect(r.totalLossUsd[k]).toBeGreaterThanOrEqual(prev[k] - 1e-6);
          prev = r.totalLossUsd;
        }
      }
    }
  });

  it("random shock sets: low ≤ v ≤ high, Σ positions = total, loss ≤ value, valid schema", () => {
    for (let i = 0; i < 300; i++) {
      const shocks = Array.from({ length: 1 + Math.floor(rand() * 4) }, randomShock);
      const r = runStress(snap, {
        snapshotId: "demo",
        shocks,
        assumptions: { liquidationEfficiency: rand(), ltvProfile: pick(["market-average", "at-lltv"] as const) },
      });
      expect(() => StressResultSchema.parse(r)).not.toThrow();
      expect(checkStressResult(snap, r)).toEqual([]);
      expect(r.totalLossUsd.low).toBeLessThanOrEqual(r.totalLossUsd.v + 1e-9);
      expect(r.totalLossUsd.v).toBeLessThanOrEqual(r.totalLossUsd.high + 1e-9);
      const sum = r.positions.reduce((a, p) => a + p.lossUsd.v, 0);
      expect(Math.abs(sum - r.totalLossUsd.v)).toBeLessThan(0.01);
      for (const p of r.positions) {
        const value = snap.positions.find((x) => x.id === p.positionId)?.valueUsd.v ?? 0;
        expect(p.lossUsd.high).toBeLessThanOrEqual(value + 1e-6);
        expect(p.lossUsd.low).toBeLessThanOrEqual(p.lossUsd.v + 1e-9);
        expect(p.lossUsd.v).toBeLessThanOrEqual(p.lossUsd.high + 1e-9);
      }
    }
  });
});
