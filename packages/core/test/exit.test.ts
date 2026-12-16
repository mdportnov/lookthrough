import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/index.ts";
import { DEMO_AS_OF, deepDiff, demoInputs, demoSnapshot, EMPTY_REGISTRY } from "./helpers.ts";

describe("exit ladder (E2)", () => {
  const snap = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);

  it("matches the fixture ladders", () => {
    const expected = demoSnapshot().positions.map((p) => p.exit);
    expect(
      deepDiff(
        snap.positions.map((p) => p.exit),
        expected,
      ),
    ).toEqual([]);
  });

  it("positionToFree = valueUsd / poolFreeUsd", () => {
    for (const p of snap.positions) {
      if (!p.exit.poolFreeUsd || p.exit.poolFreeUsd.v === null) {
        expect(p.exit.positionToFree).toBeNull();
        continue;
      }
      expect(p.exit.positionToFree?.v).toBeCloseTo((p.valueUsd.v ?? 0) / p.exit.poolFreeUsd.v, 12);
    }
  });

  it("missing free liquidity gives mechanism unknown and usd.v = null", () => {
    const inputs = demoInputs();
    const venue = inputs.venues.find((v) => v.kind === "morpho-vault-v2");
    if (venue) venue.freeUsd = null;
    const s = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
    const pos = s.positions.find((p) => p.id === "hightide-usdc");
    expect(pos?.exit.steps).toHaveLength(4);
    for (const step of pos?.exit.steps ?? []) {
      expect(step.mechanism).toBe("unknown");
      expect(step.usd.v).toBeNull();
      expect(s.facts[step.usd.f]?.confidence).toBe("unknown");
    }
    expect(pos?.exit.positionToFree).toBeNull();
    expect(s.totals.withdrawableNowUsd.v).toBe(80_000);
  });

  it("caps the ladder at free liquidity and pauses to zero", () => {
    const inputs = demoInputs();
    const venue = inputs.venues.find((v) => v.kind === "morpho-vault-v2");
    const fact = venue?.freeUsd ? inputs.facts[venue.freeUsd.f] : undefined;
    if (venue?.freeUsd && fact) {
      venue.freeUsd.v = 5_000;
      fact.value = 5_000;
    }
    const aave = inputs.venues.find((v) => v.kind === "aave-reserve");
    if (aave) aave.paused = true;
    const s = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
    const hightide = s.positions.find((p) => p.id === "hightide-usdc");
    expect(hightide?.exit.steps[0]?.usd.v).toBe(5_000);
    expect(hightide?.exit.steps[0]?.share.v).toBe(0.25);
    expect(hightide?.exit.positionToFree?.v).toBe(4);
    const pooled = s.positions.find((p) => p.id === "aave-usdc");
    expect(pooled?.exit.steps.every((st) => st.usd.v === 0 && st.mechanism === "unknown")).toBe(true);
    expect(s.graph.nodes.find((n) => n.id === pooled?.venueId)?.flags).toContain("paused");
  });
});
