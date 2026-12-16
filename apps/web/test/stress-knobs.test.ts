import type { Shock, StressPreset } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import presetsJson from "../../../fixtures/demo/presets.json";
import { applyKnobs, encodeKnobs, pctText, requestFor, sameScenario, usablePresets } from "../src/lib/stress-knobs.ts";
import { easeInOut, easeOut, lerpRange } from "../src/viz/AnimatedNumber.tsx";

const presets = presetsJson as StressPreset[];
const depeg = presets.find((p) => p.id === "usdc-depeg-10") as StressPreset;
const yusd = presets.find((p) => p.id === "yusd-collapse") as StressPreset;

describe("stress knobs", () => {
  it("re-points preset requests at the snapshot on screen, never a hardcoded id", () => {
    const r = requestFor(yusd, "20261201T120000Z", yusd.request.shocks);
    expect(r.snapshotId).toBe("20261201T120000Z");
    expect(r.shocks).toEqual(yusd.request.shocks);
  });

  it("drops presets that shock nodes the snapshot does not have", () => {
    const known = new Set(yusd.request.shocks.map((s) => (s.type === "asset_price" ? s.assetId : "")));
    expect(usablePresets(presets, (id) => known.has(id)).map((p) => p.id)).toEqual(["yusd-collapse"]);
  });

  it("round-trips knob values through the URL and ignores malformed input", () => {
    const moved: Shock[] = depeg.request.shocks.map((s) =>
      s.type === "asset_default" ? { ...s, recovery: 0.375 } : s,
    );
    const enc = encodeKnobs(moved);
    expect(enc).toBe("0.375~0.375");
    expect(applyKnobs(depeg.request.shocks, enc)).toEqual(moved);
    expect(applyKnobs(depeg.request.shocks, "2~x")).toEqual(depeg.request.shocks);
    expect(applyKnobs(depeg.request.shocks, "0.5")).toEqual(depeg.request.shocks);
    const y = applyKnobs(yusd.request.shocks, "0.5:f");
    expect(y[0]).toMatchObject({ dropPct: 0.5, oracleFollows: false });
  });

  it("compares scenarios by shock targets, not knob values", () => {
    expect(sameScenario(yusd.request, { shocks: applyKnobs(yusd.request.shocks, "0.1:t") })).toBe(true);
    expect(sameScenario(yusd.request, depeg.request)).toBe(false);
  });

  it("prints slider values with the precision the engine used", () => {
    expect(pctText(0.125)).toBe("12.5");
    expect(pctText(0.5)).toBe("50");
    expect(pctText(0)).toBe("0");
  });
});

describe("counter animation (bug 4)", () => {
  it("keeps low ≤ v ≤ high at every frame and never overshoots", () => {
    const from = { low: 5536, v: 5536, high: 8000 };
    const to = { low: 3360, v: 3624, high: 7130 };
    for (const ease of [easeOut, easeInOut]) {
      for (let t = 0; t <= 1.0001; t += 0.01) {
        for (const start of [from, { low: 0, v: 0, high: 0 }]) {
          const r = lerpRange(start, to, ease(t));
          expect(r.low).toBeLessThanOrEqual(r.v + 1e-9);
          expect(r.v).toBeLessThanOrEqual(r.high + 1e-9);
          expect(r.v).toBeLessThanOrEqual(Math.max(start.v, to.v) + 1e-9);
          expect(r.v).toBeGreaterThanOrEqual(Math.min(start.v, to.v) - 1e-9);
        }
      }
    }
  });
});
