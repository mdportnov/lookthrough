import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BreakEvenRequest, BreakEvenResultSchema } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { breakEven, buildSnapshot } from "../src/index.ts";
import { DEMO, demoInputs, demoPresets } from "./helpers.ts";

const snap = () => {
  const i = demoInputs();
  return buildSnapshot(i, { assets: [], oracles: [], curators: [] }, i.collectedAt);
};
const request = (): BreakEvenRequest =>
  JSON.parse(readFileSync(join(DEMO, "breakeven", "yusd-collapse.request.json"), "utf8")) as BreakEvenRequest;

describe("breakEven (A3, spec §3)", () => {
  it("reproduces the §3.3 reference on Hightide (realised 30d basis)", () => {
    const r = BreakEvenResultSchema.parse(breakEven(snap(), request()));
    const row = r.rows[0];
    expect(row).toMatchObject({
      positionId: "hightide-usdc",
      apyUsed: { v: 0.071, basis: "realized30d" },
      apyRef: 0.045,
    });
    expect(row?.lgd.v).toBeCloseTo(0.2768, 12);
    expect(row?.lgd.high).toBeCloseTo(0.4, 12);
    expect(row?.monthsOfYield?.v).toBeCloseTo(46.7831, 3);
    expect(row?.monthsOfYield?.high).toBeCloseTo(67.6056, 3);
    expect(row?.breakEvenYears?.v).toBeCloseTo(10.6462, 3);
    expect(row?.breakEvenYears?.high).toBeCloseTo(15.3846, 3);
    const t12 = row?.thresholds.find((t) => t.months === 12);
    expect(t12?.v).toBeCloseTo(0.3053, 4);
    expect(t12?.high).toBeCloseTo(0.0851, 4);
  });

  it("matches fixtures/demo/breakeven/yusd-collapse.json within 1e-4", () => {
    const expected = JSON.parse(readFileSync(join(DEMO, "breakeven", "yusd-collapse.json"), "utf8"));
    const got = breakEven(snap(), request());
    expect(got.rows.length).toBe(expected.rows.length);
    const flat = (o: unknown, p = ""): [string, unknown][] =>
      o !== null && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => flat(v, `${p}.${k}`)) : [[p, o]];
    const e = new Map(flat(expected.rows));
    for (const [path, v] of flat(got.rows)) {
      const x = e.get(path);
      if (typeof v === "number" && typeof x === "number") expect(Math.abs(v - x), path).toBeLessThanOrEqual(1e-4);
      else expect(v, path).toEqual(x);
    }
  });

  it("the stated basis gives the 28 months / 3.8 years of the stated-APY reading", () => {
    const s = snap();
    const ht = s.positions.find((p) => p.id === "hightide-usdc");
    if (ht) ht.apy = { ...ht.apy, realized30d: null };
    const row = breakEven(s, request()).rows[0];
    expect(row?.apyUsed.basis).toBe("stated");
    expect(row?.monthsOfYield?.v).toBeCloseTo(28.15, 2);
    expect(row?.breakEvenYears?.v).toBeCloseTo(3.79, 2);
  });

  it("the threshold falls (or stays) as N falls: monotone in months", () => {
    const row = breakEven(snap(), request()).rows[0];
    const v = row?.thresholds.map((t) => t.v ?? 2) ?? [];
    for (let i = 1; i < v.length; i++) expect(v[i] as number).toBeGreaterThanOrEqual(v[i - 1] as number);
  });

  it("empty states: no-loss, no-yield, no-premium, never, not-modelled", () => {
    const all = breakEven(snap(), { ...request(), positionIds: undefined });
    const by = (id: string) => all.rows.find((r) => r.positionId === id);
    expect(by("aave-usdc")?.reason).toBe("no-loss");
    expect(by("aave-usdc")?.breakEvenYears).toBeNull();
    expect(by("aave-usdc")?.thresholds.every((t) => t.reason === "never")).toBe(true);
    expect(by("wsteth")?.reason).toBe("no-yield");
    expect(by("wsteth")?.monthsOfYield).toBeNull();
    const low = breakEven(snap(), request(), { apyRef: 0.2 }).rows[0];
    expect(low?.reason).toBe("no-premium");
    expect(low?.breakEvenYears).toBeNull();
    const freeze = demoPresets().find((p) => p.id === "aave-oracle-freeze");
    if (!freeze) throw new Error("preset missing");
    const nm = breakEven(snap(), { ...request(), scenario: freeze.request, positionIds: ["aave-usdc"] });
    expect(nm.rows[0]?.reason).toBe("not-modelled");
    expect(nm.rows[0]?.thresholds.every((t) => t.v === null)).toBe(true);
  });

  it("runs under 200 ms on the demo for every position", () => {
    const s = snap();
    const t = performance.now();
    breakEven(s, { ...request(), positionIds: undefined });
    expect(performance.now() - t).toBeLessThan(200);
  });
});
