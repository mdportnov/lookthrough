import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/index.ts";
import { A, OWNER_AS_OF, ownerInputs } from "./owner-shaped.ts";

const fact = (id: string, value: number) => ({
  id,
  value,
  unit: "usd" as const,
  asOf: OWNER_AS_OF,
  confidence: "exact" as const,
  source: { kind: "fixture" as const, note: "tails test" },
});
const build = (mut?: (i: ReturnType<typeof ownerInputs>) => void) => {
  const i = ownerInputs();
  mut?.(i);
  return buildSnapshot(i, i.registry ?? { assets: [], oracles: [], curators: [] }, OWNER_AS_OF);
};

describe("phase-1 tails (spec §7)", () => {
  it("T6: unmapped-venue carries the position of the Fluid vault", () => {
    const s = build();
    const sig = s.status.signals.find((x) => x.code === "unmapped-venue");
    expect(sig?.positionIds).toEqual(["fluid-usdc"]);
  });

  it("T3: a queue vault exits through the queue; later horizons are unknown, and low-exit says so", () => {
    const s = build((i) => {
      const v = i.venues.find((x) => x.address === A.fluid);
      if (!v) throw new Error("owner fixture changed");
      v.exitMechanism = "queue";
      i.facts["fluid.free"] = fact("fluid.free", 0);
      v.freeUsd = { v: 0, f: "fluid.free" };
    });
    const p = s.positions.find((x) => x.id === "fluid-usdc");
    expect(p?.exit.steps.map((x) => x.mechanism)).toEqual(["queue", "queue", "queue", "queue"]);
    expect(p?.exit.steps.slice(1).every((x) => x.usd.v === null)).toBe(true);
    const low = s.status.signals.find((x) => x.code === "low-exit" && x.positionIds?.includes("fluid-usdc"));
    expect(low?.title).toContain("queue");
    expect(low?.text).not.toMatch(/^Only/);
  });

  it("T3: Fluid's withdrawal limit expands over the horizons (estimate)", () => {
    const s = build((i) => {
      const v = i.venues.find((x) => x.address === A.fluid);
      if (!v) throw new Error("owner fixture changed");
      for (const [id, val] of [
        ["fl.w", 5_000],
        ["fl.l", 1_000_000],
        ["fl.e", 0.2],
        ["fl.s", 43_200],
      ] as const)
        i.facts[id] = fact(id, val);
      v.exitMechanism = "limit-expansion";
      v.exitLimits = {
        withdrawableUsd: { v: 5_000, f: "fl.w" },
        limitUsd: { v: 1_000_000, f: "fl.l" },
        expandShare: { v: 0.2, f: "fl.e" },
        expandSeconds: { v: 43_200, f: "fl.s" },
      };
    });
    const steps = s.positions.find((x) => x.id === "fluid-usdc")?.exit.steps ?? [];
    expect(steps[0]?.usd.v).toBe(5_000);
    expect(steps[0]?.mechanism).toBe("limit-expansion");
    expect(steps[1]?.usd.v).toBe(25_000);
    expect(s.facts[steps[1]?.usd.f ?? ""]?.confidence).toBe("estimate");
  });
});
