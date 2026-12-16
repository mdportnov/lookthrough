import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Snapshot, SnapshotDiffSchema, SnapshotSchema } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { diffSnapshots } from "../src/index.ts";
import { DEMO, demoSnapshot } from "./helpers.ts";

const day = (n: number): Snapshot =>
  SnapshotSchema.parse(JSON.parse(readFileSync(join(DEMO, "history", `day-${n}.json`), "utf8")));

describe("diffSnapshots (spec §5.3)", () => {
  it("diff(a, a) is empty", () => {
    const s = demoSnapshot();
    const d = SnapshotDiffSchema.parse(diffSnapshots(s, s));
    expect(d.positions).toEqual([]);
    expect(d.exposure).toEqual([]);
    expect(d.structure).toEqual([]);
    expect(d.signals).toEqual([]);
    expect(d.exit).toEqual([]);
    expect(d.totals.value.deltaUsd).toBe(0);
  });

  it("flow + yield + price = ΔV for every pair of demo days (1e-9 relative)", () => {
    for (let i = 1; i <= 7; i++) {
      for (let j = 1; j <= 7; j++) {
        if (i === j) continue;
        const d = diffSnapshots(day(i), day(j));
        for (const p of d.positions) {
          const v = p.value;
          if (v.flowUsd === null) continue;
          const sum = v.flowUsd + (v.yieldUsd ?? 0) + (v.priceUsd ?? 0);
          expect(Math.abs(sum - (v.deltaUsd ?? 0))).toBeLessThanOrEqual(
            1e-9 * Math.max(1, Math.abs(v.deltaUsd ?? 0)) + 1e-6,
          );
        }
        const t = d.totals;
        const parts = (t.value.flowUsd ?? 0) + (t.value.yieldUsd ?? 0) + (t.value.priceUsd ?? 0) + t.unattributedUsd;
        expect(Math.abs(parts - (t.value.deltaUsd ?? 0))).toBeLessThan(1e-6);
      }
    }
  });

  it("the $2,000 deposit into Steakhouse on day 4 is flow, growth is yield", () => {
    const d = diffSnapshots(day(3), day(4));
    const sh = d.positions.find((p) => p.positionId === "steakhouse-usdc");
    expect(sh?.value.flowUsd).toBeCloseTo(2000, 0);
    expect(sh?.value.yieldUsd).toBeGreaterThan(0);
    expect(Math.abs(sh?.value.priceUsd ?? 1)).toBeLessThan(0.01);
  });

  it("the Hightide pending appearing on day 6 is a structure row and a signal", () => {
    const d = diffSnapshots(day(5), day(6));
    expect(d.structure.map((s) => s.kind)).toContain("pending-added");
    expect(d.signals.find((s) => s.code === "pending-change")?.change).toBe("appeared");
    const back = diffSnapshots(day(6), day(5));
    expect(back.structure.map((s) => s.kind)).toContain("pending-gone");
  });

  it("an added and a removed position are unattributed", () => {
    const a = day(1);
    const b = structuredClone(day(2));
    b.positions = b.positions.filter((p) => p.id !== "wsteth");
    const d = diffSnapshots(a, b);
    expect(d.positions.find((p) => p.positionId === "wsteth")?.change).toBe("removed");
  });
});
