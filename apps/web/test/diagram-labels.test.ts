import type { GraphNode, Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { FixtureSnapshotClient } from "../src/data/fixture.ts";
import { fitName, type LabelNode, placeLabels } from "../src/viz/diagramLabels.ts";
import { buildExposureModel } from "../src/viz/exposureModel.ts";

const measure = (t: string) => t.length * 7;
const snapshot = await new FixtureSnapshotClient().latest();

describe("diagram labels (rule 7)", () => {
  it("wraps a long name onto two lines before shortening it", () => {
    const f = fitName("Sky reserves: RWA, PSM and crypto vaults", "Sky reserves", 170, 2, measure);
    expect(f.lines).toEqual(["Sky reserves: RWA, PSM", "and crypto vaults"]);
    expect(f.shortened).toBe(false);
  });

  it("falls back to the short name, then ellipsizes keeping at least 6 characters", () => {
    expect(fitName("Hightide USDC (fictional)", "Hightide USDC", 100, 1, measure)).toEqual({
      lines: ["Hightide USDC"],
      shortened: true,
    });
    const tiny = fitName("Off-chain fund manager", "Off-chain fund manager", 20, 1, measure);
    expect(tiny.lines[0]?.replace("…", "").length).toBeGreaterThanOrEqual(6);
  });

  it("never drops a prefix that leaves a lower-case fragment", () => {
    const f = fitName(
      "Sky reserves: RWA, PSM and crypto vaults",
      "Sky reserves: RWA, PSM and crypto vaults",
      60,
      1,
      measure,
    );
    expect(f.lines[0]?.startsWith("Sky")).toBe(true);
  });

  it("keeps labels of one column apart; the smaller node yields", () => {
    const nodes: LabelNode[] = Array.from({ length: 10 }, (_, i) => ({
      id: `n${i}`,
      col: 1,
      y: 40 + i * 14,
      h: 8,
      usd: 100 - i,
      name: `Node number ${i}`,
      short: `N${i}`,
      value: "$1k",
      compact: "$1k",
      maxWidth: 140,
    }));
    const out = [...placeLabels(nodes, { top: 20, bottom: 400 }, measure).values()].sort((a, b) => a.top - b.top);
    expect(out.length).toBeGreaterThan(3);
    for (let i = 1; i < out.length; i++) {
      const prev = out[i - 1] as (typeof out)[number];
      expect((out[i] as (typeof out)[number]).top).toBeGreaterThanOrEqual(prev.top + prev.height);
    }
    expect(out.find((p) => p.id === "n0")).toBeDefined();
  });
});

describe("exposure model: groups, minor, detail", () => {
  it("names the shared-pool group from graph.groups and keeps it as one node", () => {
    const m = buildExposureModel(snapshot, { columns: 5, height: 600 });
    const group = m.nodes.find((n) => n.kind === "group");
    expect(group?.name).toBe("Aave v3 shared pool collateral");
    expect(group?.members.length).toBe(snapshot.graph.groups?.[0]?.memberNodeIds.length);
  });

  it("folds minor nodes into one 'others' node in Summary, and draws them all in Full", () => {
    const marked = structuredClone(snapshot) as Snapshot;
    const small = marked.graph.nodes.filter((n) => n.type === "asset" && ["USDS", "USDC"].includes(n.symbol ?? ""));
    for (const n of small) (n.attrs as GraphNode["attrs"] & { minor?: boolean }).minor = true;
    const summary = buildExposureModel(marked, { columns: 5, height: 600 });
    expect(summary.nodes.some((n) => n.kind === "others")).toBe(true);
    const full = buildExposureModel(marked, { columns: 5, height: 600, detail: "full" });
    expect(full.nodes.some((n) => n.kind === "others")).toBe(false);
    expect(full.nodes.length).toBeGreaterThan(summary.nodes.length);
  });

  it("Full detail draws backing hops as their own column", () => {
    const full = buildExposureModel(snapshot, { columns: 5, height: 600, detail: "full" });
    expect(full.columns).toContain(5);
    const summary = buildExposureModel(snapshot, { columns: 5, height: 600 });
    expect(summary.columns).not.toContain(5);
  });
});
