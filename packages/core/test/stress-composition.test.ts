import { checkStressResult, type GraphEdge, type Shock, type Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, runStress } from "../src/index.ts";
import { DEMO_AS_OF, demoInputs, EMPTY_REGISTRY } from "./helpers.ts";

const snap: Snapshot = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);
const YUSD = "asset:1:0x3333333333333333333333333333333333333333";
const RUSD = "asset:1:0x4444444444444444444444444444444444444444";
const USDC = "asset:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const HIGHTIDE = "venue:1:0x2222222222222222222222222222222222222222";
const MARKET_B1 = "market:1:0xb1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1";
const FIXED_ORACLE = "oracle:1:0x9999999999999999999999999999999999999999";

const run = (shocks: Shock[], s: Snapshot = snap) => runStress(s, { snapshotId: s.id, shocks });
const lossOf = (r: ReturnType<typeof run>, id: string) => r.positions.find((p) => p.positionId === id)?.lossUsd;
const step = (r: ReturnType<typeof run>, nodeId: string, rule: string) =>
  r.trace.find((s) => s.nodeId === nodeId && s.rule === rule);

describe("market loss is clamped before vault scaling (H3)", () => {
  it("two 70% failures of one market never cost more than the allocation", () => {
    const r = run([
      { type: "venue_failure", nodeId: MARKET_B1, lossPct: 0.7 },
      { type: "venue_failure", nodeId: MARKET_B1, lossPct: 0.7 },
    ]);
    const loss = lossOf(r, "hightide-usdc");
    expect(loss?.high).toBeLessThanOrEqual(8000 + 1e-6);
    expect(loss?.v).toBeCloseTo(20_000 * 0.4 * (1 - 0.3 * 0.3), 6);
    expect(checkStressResult(snap, r)).toEqual([]);
  });

  it("asset_price plus venue_failure on the same market stays within the allocation", () => {
    const r = run([
      { type: "asset_price", assetId: YUSD, dropPct: 1, oracleFollows: false },
      { type: "venue_failure", nodeId: MARKET_B1, lossPct: 1 },
    ]);
    expect(lossOf(r, "hightide-usdc")?.high).toBeLessThanOrEqual(8000 + 1e-6);
  });

  it("property: multi-shock combos on overlapping nodes never lose more than a position's value", () => {
    let seed = 7;
    const rand = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    const targets = [MARKET_B1, HIGHTIDE, "curator:hightide-demo", "protocol:morpho", "protocol:erc20"];
    const assets = [YUSD, RUSD, USDC, "asset:1:0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0"];
    for (let i = 0; i < 400; i++) {
      const shocks: Shock[] = Array.from({ length: 2 + Math.floor(rand() * 6) }, (): Shock => {
        const k = rand();
        if (k < 0.35) return { type: "venue_failure", nodeId: pick(targets), lossPct: 0.5 + rand() / 2 };
        if (k < 0.6)
          return { type: "asset_price", assetId: pick(assets), dropPct: rand(), oracleFollows: pick([true, false]) };
        if (k < 0.85) return { type: "asset_default", assetId: pick(assets), recovery: rand() / 2 };
        return { type: "oracle_failure", oracleId: FIXED_ORACLE };
      });
      const r = run(shocks);
      expect(checkStressResult(snap, r)).toEqual([]);
      for (const p of r.positions) {
        const value = snap.positions.find((x) => x.id === p.positionId)?.valueUsd.v ?? 0;
        expect(p.lossUsd.high).toBeLessThanOrEqual(value + 1e-6);
        expect(p.lossUsd.low).toBeLessThanOrEqual(p.lossUsd.v + 1e-9);
        expect(p.lossUsd.v).toBeLessThanOrEqual(p.lossUsd.high + 1e-9);
      }
      for (const s of r.trace) expect(s.lossShare).toBeLessThanOrEqual(1);
    }
  });
});

describe("backing pass-through sums all paths (M1)", () => {
  const extra: GraphEdge = {
    id: `backed_by:${YUSD}>${USDC}`,
    from: YUSD,
    to: USDC,
    kind: "backed_by",
    mode: "allocation",
    share: { v: 0.3, f: "test.share" },
    usd: { v: 0, f: "test.usd" },
    backEdge: false,
    attrs: {},
  };
  const withEdge = (edges: GraphEdge[]): Snapshot => ({ ...snap, graph: { ...snap.graph, edges } });

  it("a diamond adds the shock of every distinct path, independent of edge order", () => {
    const forward = withEdge([...snap.graph.edges, extra]);
    const reversed = withEdge([extra, ...snap.graph.edges].reverse());
    for (const s of [forward, reversed]) {
      const r = run([{ type: "asset_default", assetId: USDC, recovery: 0.9 }], s);
      expect(step(r, YUSD, "backing_passthrough")?.lossShare).toBeCloseTo(0.03 + 0.02, 12);
    }
  });

  it("without the extra edge the single path is unchanged", () => {
    const r = run([{ type: "asset_default", assetId: USDC, recovery: 0.9 }]);
    expect(step(r, YUSD, "backing_passthrough")?.lossShare).toBeCloseTo(0.02, 12);
  });
});

describe("one composition rule 1 − Π(1 − dᵢ) (M2)", () => {
  it("two 50% shocks of an asset equal one 75% shock, and the trace shows 0.75", () => {
    const twice = run([
      { type: "asset_price", assetId: YUSD, dropPct: 0.5, oracleFollows: "auto" },
      { type: "asset_price", assetId: YUSD, dropPct: 0.5, oracleFollows: "auto" },
    ]);
    const once = run([{ type: "asset_price", assetId: YUSD, dropPct: 0.75, oracleFollows: "auto" }]);
    expect(twice.totalLossUsd).toEqual(once.totalLossUsd);
    expect(step(twice, YUSD, "shock_origin")?.lossShare).toBeCloseTo(0.75, 12);
  });

  it("venue and curator failures compound instead of adding", () => {
    const r = run([
      { type: "venue_failure", nodeId: HIGHTIDE, lossPct: 0.6 },
      { type: "venue_failure", nodeId: "curator:hightide-demo", lossPct: 0.6 },
    ]);
    expect(lossOf(r, "hightide-usdc")?.v).toBeCloseTo(20_000 * 0.84, 6);
    expect(step(r, HIGHTIDE, "venue_failure")?.lossShare).toBeCloseTo(0.84, 12);
    expect(step(r, "position:hightide-usdc", "position_loss")?.lossShare).toBeCloseTo(0.84, 12);
  });

  it("protocol failures on a direct holding compound", () => {
    const r = run([
      { type: "venue_failure", nodeId: "protocol:erc20", lossPct: 0.5 },
      { type: "venue_failure", nodeId: "protocol:erc20", lossPct: 0.5 },
    ]);
    expect(lossOf(r, "wsteth")?.v).toBeCloseTo(7000 * 0.75, 6);
    expect(step(r, "position:wsteth", "position_loss")?.lossShare).toBeCloseTo(0.75, 12);
  });
});

describe("oracle_failure range (M3)", () => {
  it("is a range: borrowable liquidity as the estimate, whole supply as the bound", () => {
    const r = run([{ type: "oracle_failure", oracleId: FIXED_ORACLE }]);
    const loss = lossOf(r, "hightide-usdc");
    expect(loss?.high).toBeCloseTo(8000, 6);
    expect(loss?.v).toBeCloseTo(8000 * (1 - 45 / 50), 6);
    expect(loss?.low).toBeLessThan(loss?.high ?? 0);
  });
});
