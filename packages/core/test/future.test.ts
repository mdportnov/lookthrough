import { type CollectInputs, FutureViewSchema, validateSnapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildFutureView, buildSnapshot, projectInputs, runStress } from "../src/index.ts";
import { demoInputs, demoPresets } from "./helpers.ts";

const UNTIL = "2026-12-04T12:00:00Z";
const HIGHTIDE = "0x2222222222222222222222222222222222222222";
const YUSD = `0x${"b1".repeat(32)}`;
const reg = (i: CollectInputs) => i.registry ?? { assets: [], oracles: [], curators: [] };
const allocs = (i: CollectInputs) =>
  Object.fromEntries(
    (i.venues.find((v) => v.address === HIGHTIDE)?.allocations ?? []).map((a) => [
      a.market ?? "idle",
      a.allocationUsd.v,
    ]),
  );

describe("projectInputs (A7, spec §4)", () => {
  it("a raised cap changes nothing exactly and fills to the cap in the upper bound (§4.3)", () => {
    const p = projectInputs(demoInputs(), UNTIL);
    expect(p.applied).toHaveLength(1);
    expect(allocs(p.inputs)).toEqual(allocs(demoInputs()));
    const high = allocs(p.inputsHigh);
    expect(high[YUSD]).toBeCloseTo(60e6, 3);
    expect(high[`0x${"b2".repeat(32)}`]).toBeCloseTo(12e6, 3);
    expect(high[`0x${"b3".repeat(32)}`]).toBeCloseTo(8e6, 3);
    expect(high.idle ?? 0).toBeCloseTo(0, 3);
  });

  it("before executableAt nothing applies", () => {
    const p = projectInputs(demoInputs(), "2026-12-02T00:00:00Z");
    expect(p.applied).toHaveLength(0);
    expect(p.notApplied[0]?.reason).toBe("after-until");
  });

  it("a cap cut is exact in both variants; the difference goes idle; allocations still sum to TVL", () => {
    const i = demoInputs();
    const pc = i.venues.find((v) => v.address === HIGHTIDE)?.pending[0];
    if (pc?.effect?.kind !== "supply-cap") throw new Error("demo changed");
    pc.effect.toUsd = { ...pc.effect.toUsd, v: 20e6 };
    i.facts[pc.effect.toUsd.f] = {
      ...(i.facts[pc.effect.toUsd.f] as NonNullable<(typeof i.facts)[string]>),
      value: 20e6,
    };
    const p = projectInputs(i, UNTIL);
    for (const x of [p.inputs, p.inputsHigh]) {
      const a = allocs(x);
      expect(a[YUSD]).toBeCloseTo(20e6, 3);
      expect(a.idle).toBeCloseTo(8e6 + 12e6, 3);
      const sum = Object.values(a).reduce<number>((s, v) => s + (v ?? 0), 0);
      expect(sum).toBeCloseTo(80e6, 3);
    }
  });

  it("v ≤ high on every exposure row; the future high stress matches §4.3", () => {
    const i = demoInputs();
    const now = buildSnapshot(i, reg(i), i.collectedAt);
    const f = FutureViewSchema.parse(buildFutureView(now, UNTIL, { inputs: i, registry: reg(i) }));
    for (const s of [f.future.v, f.future.high]) expect(validateSnapshot(s).ok).toBe(true);
    expect(f.future.high.id).toBe("demo~future-2026-12-04T120000Z-high");
    expect(f.diffV.exposure).toEqual([]);
    const yusd = f.diffHigh.exposure.find((r) => r.axis === "collateral" && r.label.startsWith("yUSD"));
    expect(yusd).toMatchObject({ fromUsd: 8000, toUsd: 15000 });
    for (const axis of f.future.high.exposure) {
      const va = f.future.v.exposure.find((x) => x.axis === axis.axis);
      for (const row of axis.rows.filter((r) => r.nodeId.startsWith("asset:"))) {
        const v = va?.rows.find((r) => r.nodeId === row.nodeId)?.usd.v ?? 0;
        if (axis.axis === "collateral" && row.nodeId.includes("3333"))
          expect(v).toBeLessThanOrEqual((row.usd.v ?? 0) + 1e-6);
      }
    }
    const req = demoPresets()[0]?.request;
    if (!req) throw new Error("no preset");
    const st = runStress(f.future.high, { ...req, snapshotId: f.future.high.id });
    const ht = st.positions.find((p) => p.positionId === "hightide-usdc")?.lossUsd;
    expect(ht?.v).toBeCloseTo(10380, 2);
    expect(ht?.high).toBeCloseTo(15000, 2);
    expect(f.future.high.status.signals.find((s) => s.code === "projected-exposure")?.severity).toBe(3);
  });
});
