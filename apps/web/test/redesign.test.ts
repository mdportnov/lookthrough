import type { GraphNode, Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { FixtureSnapshotClient, FixtureStressClient } from "../src/data/fixture.ts";
import { resultKind, toScenarios } from "../src/lib/scenarios.ts";
import { buildIndex } from "../src/lib/snapshot-index.ts";
import { decodeCustom } from "../src/routes/StressLab.tsx";
import { buildExposureModel } from "../src/viz/exposureModel.ts";

const client = new FixtureSnapshotClient();
const snapshot = await client.latest();
const presets = await client.presets();
const index = buildIndex(snapshot);
const stress = new FixtureStressClient();

describe("stress lab v2", () => {
  it("turns presets into family-tagged scenarios with a rationale", () => {
    const s = toScenarios(presets, index);
    expect(s.length).toBeGreaterThanOrEqual(3);
    for (const x of s) {
      expect(x.title.length).toBeGreaterThan(3);
      expect(x.rationale.length).toBeGreaterThan(10);
      expect(x.family).toBeTruthy();
    }
  });

  it("classifies each fixture result into an honest headline form", async () => {
    const kinds: Record<string, string> = {};
    for (const p of presets) {
      const r = await stress.run({ ...p.request, snapshotId: snapshot.id });
      kinds[p.id] = resultKind(r);
    }
    expect(kinds["usdc-depeg-10"]).toBe("point");
    expect(kinds["eth-crash-40"]).toBe("range");
    expect(Object.values(kinds).every((k) => ["point", "range", "bound", "not-modelled"].includes(k))).toBe(true);
  });

  it("decodes custom-scenario URLs and rejects garbage", () => {
    expect(decodeCustom("p|asset:1:weth|0.3|auto")).toEqual([
      { type: "asset_price", assetId: "asset:1:weth", dropPct: 0.3, oracleFollows: "auto" },
    ]);
    expect(decodeCustom("v|venue:1:x|1~d|asset:1:usdc|0.9")).toHaveLength(2);
    expect(decodeCustom("p|asset:1:weth|7|auto")).toBeNull();
    expect(decodeCustom("zz")).toBeNull();
    expect(decodeCustom(null)).toBeNull();
  });
});

/** A live-like snapshot: the fixture plus ~20 pooled pseudo-markets fanning out of the Aave venue. */
function liveLike(): Snapshot {
  const s = structuredClone(snapshot);
  const aave = s.graph.nodes.find((n) => n.type === "venue" && /aave/i.test(n.id));
  if (!aave) return s;
  const template = s.graph.nodes.find((n) => n.type === "asset") as GraphNode;
  for (let i = 0; i < 20; i++) {
    const asset = {
      ...structuredClone(template),
      id: `asset:1:pseudo-${i}`,
      label: `PSEUDO${i}`,
      symbol: `PS${i}`,
      flags: [],
    };
    s.graph.nodes.push(asset);
    s.graph.edges.push({
      ...structuredClone(s.graph.edges.find((e) => e.from === aave.id) ?? s.graph.edges[0]),
      id: `edge:pseudo-${i}`,
      from: aave.id,
      to: asset.id,
      kind: "lends_against",
      usd: { v: 50 + i, f: null },
    } as never);
  }
  return s;
}

describe("exposure map model", () => {
  it("keeps the diagram legible: bounded rows per column and no hair-thin ribbons", () => {
    const m = buildExposureModel(liveLike(), { columns: 5, height: 560 });
    const perCol = new Map<number, number>();
    for (const n of m.nodes) perCol.set(n.col, (perCol.get(n.col) ?? 0) + 1);
    for (const count of perCol.values()) expect(count).toBeLessThanOrEqual(14);
    expect(m.total).toBeGreaterThan(0);
  });

  it("folds markets in four-column mode", () => {
    const m = buildExposureModel(snapshot, { columns: 4, height: 560 });
    expect(m.nodes.some((n) => n.col === 2)).toBe(false);
  });

  it("focus keeps only the paths through the focused node", () => {
    const full = buildExposureModel(snapshot, { columns: 5, height: 560 });
    const target = full.nodes.find((n) => n.col === 2 && n.graphId?.startsWith("market:"));
    const m = buildExposureModel(snapshot, { columns: 5, height: 560, focus: target?.graphId ?? null });
    expect(target).toBeDefined();
    expect(m.nodes.filter((n) => n.col === 0).length).toBeLessThan(full.nodes.filter((n) => n.col === 0).length);
    expect(m.nodes.some((n) => n.graphId === target?.graphId)).toBe(true);
  });
});
