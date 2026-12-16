import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/index.ts";
import { DEMO_AS_OF, demoInputs, EMPTY_REGISTRY } from "./helpers.ts";

const build = (inputs = demoInputs()) => buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);

describe("totals, coverage and position status (C-23, R-4, R-5, R-13)", () => {
  it("an unpriced or failed position is excluded from the total, counted, and never zero", () => {
    const inputs = demoInputs();
    const wst = inputs.positions.find((p) => p.id === "wsteth");
    const steak = inputs.positions.find((p) => p.id === "steakhouse-usdc");
    if (!wst || !steak) throw new Error("demo changed");
    wst.valueUsd = { v: null, f: wst.valueUsd.f };
    steak.valueUsd = { v: null, f: steak.valueUsd.f };
    inputs.sources.push({
      id: `morpho-vault:1:${steak.venueAddress}`,
      label: "Steakhouse",
      ok: false,
      fetchedAt: null,
      error: "503",
    });
    const snap = build(inputs);
    expect(snap.totals.valueUsd.v).toBe(68_000);
    expect(snap.facts["totals.valueUsd"]?.confidence).not.toBe("unknown");
    expect(snap.totals).toMatchObject({
      positionsActive: 4,
      positionsUnpriced: 1,
      positionsFailed: 1,
      positionsEmpty: 0,
    });
    expect(snap.positions.map((p) => [p.id, p.status])).toEqual([
      ["aave-usdc", "active"],
      ["hightide-usdc", "active"],
      ["sky-susds", "active"],
      ["usdc-idle-base", "active"],
      ["wsteth", "unpriced"],
      ["steakhouse-usdc", "failed"],
    ]);
    const failed = snap.positions.find((p) => p.id === "steakhouse-usdc");
    expect(failed?.valueUsd.v).toBeNull();
    expect(failed?.exit.steps.every((s) => s.usd.v === null)).toBe(true);
    const sum = snap.positions.filter((p) => p.status === "active").reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
    expect(Math.abs(sum - (snap.totals.valueUsd.v ?? 0))).toBeLessThan(0.01);
    expect(snap.status.signals.find((s) => s.code === "unpriced-position")?.positionIds).toEqual(["wsteth"]);
  });

  it("a position under $1 is empty and sorts last; ERC-20 positions have no pool", () => {
    const inputs = demoInputs();
    const base = inputs.positions.find((p) => p.id === "usdc-idle-base");
    if (!base) throw new Error("demo changed");
    base.valueUsd = { v: 0.4, f: base.valueUsd.f };
    const snap = build(inputs);
    expect(snap.positions.at(-1)).toMatchObject({ id: "usdc-idle-base", status: "empty" });
    expect(snap.positions.at(-1)?.exit.poolFreeUsd).toBeNull();
    expect(snap.totals.positionsEmpty).toBe(1);
  });

  it("stated APY is averaged over positions with a known APY, with the covered share", () => {
    const snap = build();
    const known = snap.positions.filter((p) => p.apy.stated?.v != null);
    const base = known.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
    const apy = known.reduce((a, p) => a + (p.valueUsd.v ?? 0) * (p.apy.stated?.v ?? 0), 0) / base;
    expect(snap.totals.statedApy.v).toBeCloseTo(apy, 12);
    // C-36: the denominator is the value of yield-bearing positions (the idle USDC on Base earns nothing)
    const bearing = snap.positions.filter((p) => p.apy.kind !== "none").reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
    expect(bearing).toBe(97_000);
    expect(snap.totals.apyCoverageShare?.v).toBeCloseTo(base / bearing, 12);
    // organic: Steakhouse 4.9% (25k) and Hightide 7.1% (20k) realised over 30 days
    expect(snap.totals.realizedApy?.v).toBeCloseTo((25_000 * 0.049 + 20_000 * 0.071) / 45_000, 12);
    expect(snap.totals.realizedCoverageShare?.v).toBeCloseTo(45_000 / 97_000, 12);
  });

  it("pooled pseudo-markets get a poolId and one display group; pooled rows carry yourUsd", () => {
    const snap = build();
    expect(snap.graph.groups).toEqual([
      expect.objectContaining({
        id: "aave-v3:1",
        kind: "pooled-collateral",
        memberNodeIds: ["market:1:aave-v3-usdc-cbbtc", "market:1:aave-v3-usdc-wsteth"],
      }),
    ]);
    for (const id of snap.graph.groups?.[0]?.memberNodeIds ?? []) {
      expect(snap.graph.nodes.find((n) => n.id === id)?.attrs.poolId).toBe("aave-v3:1");
    }
    const aave = snap.positions.find((p) => p.id === "aave-usdc");
    expect(aave?.composition.reduce((a, r) => a + (r.yourUsd?.v ?? 0), 0)).toBeCloseTo(30_000, 6);
    expect(snap.positions.find((p) => p.id === "steakhouse-usdc")?.composition[0]?.yourUsd).toBeUndefined();
    expect(snap.coverage?.estimatedShare).toBeCloseTo(0.3, 12);
  });

  it("every axis reports the share of the portfolio it covers; short labels never carry an address", () => {
    const snap = build();
    for (const a of snap.exposure) expect(a.coverageShare?.v ?? -1).toBeGreaterThanOrEqual(0);
    expect(snap.exposure.find((a) => a.axis === "venue")?.coverageShare?.v).toBeCloseTo(1, 9);
    for (const n of snap.graph.nodes) {
      expect(n.label).not.toMatch(/0x[0-9a-f]{4}|unregistered|\?/);
      if (n.shortLabel) expect(n.shortLabel).not.toMatch(/0x[0-9a-f]{4}/);
    }
    const inputs = demoInputs();
    for (const p of inputs.positions) {
      const v = inputs.venues.find((x) => x.address === p.venueAddress);
      if (v) p.label = v.label;
    }
    const plain = build(inputs);
    for (const p of plain.positions) {
      if (p.venueId) expect(p.label).toBe(plain.graph.nodes.find((n) => n.id === p.venueId)?.label);
    }
  });
});
