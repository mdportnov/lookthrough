import type { CollectInputs, MarketInput, Signal, Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/index.ts";
import { DEMO_AS_OF, demoInputs, EMPTY_REGISTRY } from "./helpers.ts";

const AAVE = "0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c";
const UNKNOWN = "0x6666666666666666666666666666666666666666";
const STEAKHOUSE = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";

const build = (inputs: CollectInputs, previous?: Snapshot) =>
  buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF, previous ? { previous } : {});
const find = (s: Snapshot, code: string): Signal[] => s.status.signals.filter((x) => x.code === code);

/** Demo inputs with one more Aave pseudo-market whose collateral has no registry record. */
function withPooledUnknown(allocationUsd: number): CollectInputs {
  const inputs = demoInputs();
  const venue = inputs.venues.find((v) => v.address === AAVE);
  const template = inputs.markets.find((m) => m.pooled) as MarketInput;
  if (!venue) throw new Error("no Aave venue");
  inputs.markets.push({ ...template, key: "aave-v3-usdc-unknown", collateralAssetAddress: UNKNOWN, label: "unknown" });
  const f = venue.allocations[0]?.allocationUsd.f as string;
  venue.allocations.push({ market: "aave-v3-usdc-unknown", allocationUsd: { v: allocationUsd, f } });
  return inputs;
}

describe("signals: category, severity, dollars (C-22, R-2)", () => {
  it("the demo: risk signals only, the looped fixed-oracle market is high, status attention", () => {
    const snap = build(demoInputs());
    expect(snap.status.level).toBe("attention");
    const [loop] = find(snap, "loop-fixed-oracle");
    expect(loop).toMatchObject({ category: "risk", severity: 3, level: "alarm", usd: 8000, share: 0.08 });
    expect(loop?.positionIds).toEqual(["hightide-usdc"]);
    expect(loop?.title?.length).toBeLessThanOrEqual(60);
    expect(loop?.helpId).toBe("flag-fixed-oracle");
    expect(find(snap, "fixed-oracle-market")[0]).toMatchObject({ severity: 2, level: "attention" });
    // A8: Hightide states 11.8% but realised 7.1% over 30 days (spec §10.1) → yield-gap, 20% of the portfolio → 2
    expect(find(snap, "yield-gap")).toHaveLength(1);
    expect(find(snap, "yield-gap")[0]).toMatchObject({ severity: 2, positionIds: ["hightide-usdc"] });
    expect(snap.status.counts).toEqual({ risk: 7, coverage: 1, data: 0 });
  });

  it("signals are ordered by category (risk, data, coverage), severity desc, usd desc", () => {
    const inputs = withPooledUnknown(30_000_000);
    inputs.sources.push({
      id: `morpho-vault:1:${STEAKHOUSE}`,
      label: "Steakhouse",
      ok: false,
      fetchedAt: null,
      error: "503",
    });
    const sig = build(inputs).status.signals;
    const rank = { risk: 0, data: 1, coverage: 2 };
    for (let i = 1; i < sig.length; i++) {
      const a = sig[i - 1] as Signal;
      const b = sig[i] as Signal;
      const ka = rank[a.category ?? "risk"];
      const kb = rank[b.category ?? "risk"];
      expect(ka < kb || (ka === kb && (a.severity ?? 0) >= (b.severity ?? 0))).toBe(true);
    }
  });

  it("unknown backing reached only through a shared pool is severity 0 under 1%, 1 above; never risk", () => {
    const small = build(withPooledUnknown(10_000_000));
    const [info] = find(small, "unknown-backing");
    expect(info).toMatchObject({ category: "coverage", severity: 0 });
    expect(info?.share ?? 1).toBeLessThan(0.01);
    expect(info?.text).toMatch(/shared pool/);
    const large = build(withPooledUnknown(1_500_000_000));
    expect(find(large, "unknown-backing")[0]).toMatchObject({ category: "coverage", severity: 1 });
  });

  it("coverage and data signals never raise the status", () => {
    const inputs = withPooledUnknown(1_500_000_000);
    inputs.markets = inputs.markets.filter((m) => !m.key.startsWith("0xb"));
    for (const p of inputs.positions) p.apy = { ...p.apy, realized30d: null };
    for (const v of inputs.venues) {
      v.pending = [];
      v.allocations = v.allocations.filter((a) => !a.market?.startsWith("0xb"));
    }
    inputs.sources.push({
      id: `morpho-vault:1:${STEAKHOUSE}`,
      label: "Steakhouse",
      ok: false,
      fetchedAt: null,
      error: "503",
    });
    const snap = build(inputs);
    expect(snap.status.signals.some((s) => s.category === "risk")).toBe(false);
    expect(snap.status.signals.length).toBeGreaterThan(0);
    expect(snap.status.level).toBe("ok");
  });

  it("a paused venue with money is critical (alarm); low withdrawable liquidity is a watch", () => {
    const inputs = demoInputs();
    const steak = inputs.venues.find((v) => v.address === STEAKHOUSE);
    if (!steak?.freeUsd) throw new Error("no venue");
    steak.paused = true;
    const snap = build(inputs);
    expect(find(snap, "paused")[0]).toMatchObject({ severity: 4, category: "risk" });
    expect(snap.status.level).toBe("alarm");
    const aave = inputs.venues.find((v) => v.address === AAVE);
    if (!aave?.freeUsd) throw new Error("no venue");
    steak.paused = false;
    aave.freeUsd = { v: 2_000, f: aave.freeUsd.f };
    const [low] = find(build(inputs), "low-exit");
    expect(low).toMatchObject({ nodeId: "position:aave-usdc", severity: 3, positionIds: ["aave-usdc"] });
  });

  it("a stablecoin priced off its peg: 1–3% watch, ≥3% critical; a par assumption never signals", () => {
    const priced = (value: number, kind: "rpc" | "assumption") => {
      const inputs = demoInputs();
      inputs.facts[`price:1:${USDC}`] = {
        id: `price:1:${USDC}`,
        value,
        unit: "usd",
        asOf: DEMO_AS_OF,
        confidence: "exact",
        source:
          kind === "rpc"
            ? { kind: "rpc", chainId: 1, block: 1, to: USDC, fn: "getAssetPrice(address)", selector: "0xb3596f07" }
            : { kind: "assumption", name: "stablecoin-par", note: "par" },
      };
      return build(inputs).status.signals.filter((s) => s.code === "depeg" || s.code === "peg-deviation");
    };
    expect(priced(0.995, "rpc")).toEqual([]);
    expect(priced(0.98, "rpc")[0]).toMatchObject({ severity: 2, code: "peg-deviation" });
    expect(priced(0.95, "rpc")[0]).toMatchObject({ severity: 4, code: "depeg" });
    expect(priced(0.5, "assumption")).toEqual([]);
  });

  it("a share price below the previous snapshot's is a signal (critical above 0.1%)", () => {
    const previous = build(demoInputs());
    const inputs = demoInputs();
    const p = inputs.positions.find((x) => x.id === "steakhouse-usdc");
    if (!p?.sharePrice?.v) throw new Error("no share price");
    p.sharePrice = { ...p.sharePrice, v: p.sharePrice.v * 0.99 };
    const [drop] = find(build(inputs, previous), "share-price-drop");
    expect(drop).toMatchObject({ severity: 4, nodeId: "position:steakhouse-usdc" });
    expect(find(build(demoInputs(), previous), "share-price-drop")).toEqual([]);
  });

  it("a generic ERC-4626 venue with no registry wrapper is unmapped (R-3)", () => {
    const inputs = demoInputs();
    const sky = inputs.venues.find((v) => v.kind === "erc4626");
    if (!sky) throw new Error("no erc4626 venue");
    const registry = inputs.registry;
    if (!registry) throw new Error("no registry");
    registry.assets = registry.assets.filter((a) => a.address !== sky.address);
    const snap = build(inputs);
    const node = snap.graph.nodes.find((n) => n.id === `venue:1:${sky.address}`);
    expect(node?.attrs.unmapped).toBe(true);
    const edge = snap.graph.edges.find((e) => e.from === node?.id && e.kind === "allocates_to");
    expect(edge?.attrs.role).toBe("unmapped");
    expect(find(snap, "unmapped-venue")[0]).toMatchObject({ category: "coverage", severity: 2, usd: 15000 });
    expect(snap.coverage?.unmappedShare).toBeCloseTo(0.15, 9);
    expect(build(demoInputs()).coverage?.unmappedShare).toBe(0);
  });
});
