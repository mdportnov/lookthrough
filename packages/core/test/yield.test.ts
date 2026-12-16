import { describe, expect, it } from "vitest";
import { applyYield, buildSnapshot, realizedApy, SECONDS_PER_YEAR, yieldKind } from "../src/index.ts";
import { demoInputs } from "./helpers.ts";

describe("realizedApy (A8, spec §2.5)", () => {
  it("is 0 when the price did not move", () => {
    expect(realizedApy(1.02, 1.02, 30 * 86_400, "30d")).toEqual({ v: 0, reason: null });
  });
  it("one year at ×1.05 is 5%", () => {
    const r = realizedApy(1, 1.05, SECONDS_PER_YEAR, "30d");
    expect(r.v).toBeCloseTo(0.05, 12);
  });
  it("annualises over the actual window", () => {
    const r = realizedApy(1, 1.001, 7 * 86_400, "7d");
    expect(r.v).toBeCloseTo(1.001 ** (365 / 7) - 1, 10);
  });
  it("a falling price gives a negative yield", () => {
    expect(realizedApy(1, 0.99, 30 * 86_400, "30d").v).toBeLessThan(0);
  });
  it("a window shorter than 80% of nominal is null", () => {
    expect(realizedApy(1, 1.01, 0.79 * 30 * 86_400, "30d")).toEqual({ v: null, reason: "window-too-short" });
    expect(realizedApy(1, 1.01, 0.8 * 7 * 86_400, "7d").v).not.toBeNull();
  });
  it("a missing or non-positive price is null", () => {
    expect(realizedApy(0, 1, 30 * 86_400, "30d").reason).toBe("no-price");
    expect(realizedApy(Number.NaN, 1, 30 * 86_400, "30d").reason).toBe("no-price");
  });
});

describe("applyYield and yield kinds (C-27, C-36)", () => {
  it("a plain token earns nothing, a vault without a source is unknown, a known APY is yield", () => {
    const base = { stated: null, base: null, reward: null };
    expect(yieldKind({ protocol: "erc20", apy: base })).toBe("none");
    expect(yieldKind({ protocol: "erc4626", apy: base })).toBe("unknown");
    expect(yieldKind({ protocol: "erc20", apy: { ...base, kind: "unknown" } })).toBe("unknown");
    expect(yieldKind({ protocol: "erc20", apy: { ...base, realized7d: { v: 0.03, f: "x" } } })).toBe("yield");
  });
  it("withRewards = organic + reward, only when both are known", () => {
    const snap = buildSnapshot(demoInputs(), { assets: [], oracles: [], curators: [] }, "2026-12-01T12:00:00Z");
    const ht = snap.positions.find((p) => p.id === "hightide-usdc");
    expect(ht?.apy.withRewards?.v).toBeCloseTo(0.071 + 0.028, 12);
    expect(snap.facts[ht?.apy.withRewards?.f ?? ""]).toBeDefined();
    const aave = snap.positions.find((p) => p.id === "aave-usdc");
    expect(aave?.apy.withRewards).toBeNull();
    expect(aave?.apy.realized30d).toBeNull();
    const again = applyYield(snap.positions, demoInputs());
    expect(again.map((p) => p.apy.kind)).toEqual(snap.positions.map((p) => p.apy.kind));
  });
});

describe("A8 signals (spec §2.4)", () => {
  const build = (mut: (i: ReturnType<typeof demoInputs>) => void) => {
    const inputs = demoInputs();
    mut(inputs);
    return buildSnapshot(inputs, { assets: [], oracles: [], curators: [] }, inputs.collectedAt);
  };
  it("negative-yield when the 7d realised APY is below −0.1%", () => {
    const s = build((i) => {
      const p = i.positions.find((x) => x.id === "steakhouse-usdc");
      if (p) p.apy = { ...p.apy, realized7d: { v: -0.02, f: "pos:steakhouse-usdc.apy.stated" } };
    });
    expect(s.status.signals.find((x) => x.code === "negative-yield")).toMatchObject({ severity: 3, category: "risk" });
  });
  it("no yield-gap when the gap is within max(1%, 30% of stated)", () => {
    const s = build((i) => {
      const p = i.positions.find((x) => x.id === "hightide-usdc");
      if (p) p.apy = { ...p.apy, realized30d: { v: 0.11, f: "pos:hightide-usdc.apy.realized30d" } };
    });
    expect(s.status.signals.some((x) => x.code === "yield-gap")).toBe(false);
  });
  it("yield-source-mismatch when the source TVL is off by more than 25%", () => {
    const s = build((i) => {
      const id = "pos:sky-susds.apy.sourceTvlUsd";
      i.facts[id] = {
        id,
        value: 1,
        unit: "usd",
        asOf: i.collectedAt,
        confidence: "estimate",
        source: { kind: "fixture", note: "test" },
      };
    });
    expect(s.status.signals.find((x) => x.code === "yield-source-mismatch")).toMatchObject({
      category: "coverage",
      severity: 1,
      positionIds: ["sky-susds"],
    });
  });
});
