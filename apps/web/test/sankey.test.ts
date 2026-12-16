import { describe, expect, it } from "vitest";
import { FixtureSnapshotClient } from "../src/data/fixture.ts";
import { compactLabel } from "../src/viz/ExposureMap.tsx";
import {
  axisLinkColors,
  axisNodeGroups,
  buildMapModel,
  connectedLinks,
  selectLayoutEdges,
} from "../src/viz/sankeyModel.ts";

const snapshot = await new FixtureSnapshotClient().latest();

describe("map model", () => {
  it("keeps back edges out of the layout and draws them as arcs", () => {
    const { links, arcs } = selectLayoutEdges(snapshot);
    const back = snapshot.graph.edges.filter((e) => e.backEdge);
    expect(back.length).toBeGreaterThan(0);
    for (const e of back) {
      expect(links.some((l) => l.id === e.id)).toBe(false);
      expect(arcs.find((a) => a.id === e.id)?.back).toBe(true);
    }
  });

  it("takes ribbon widths from edges, including explicit idle edges (no subtraction)", () => {
    const { links } = selectLayoutEdges(snapshot);
    const byId = new Map(snapshot.graph.edges.map((e) => [e.id, e]));
    for (const l of links) expect(l.value).toBe(byId.get(l.id)?.usd.v);
    const idle = links.filter((l) => l.idle).map((l) => [l.source, l.value]);
    expect(idle).toEqual(
      expect.arrayContaining([
        ["venue:1:0xbeef01735c132ada46aa9aa4c54623caa92a64cb", 5000],
        ["venue:1:0x2222222222222222222222222222222222222222", 2000],
      ]),
    );
    const direct = links.filter((l) => l.edge.kind === "denominated_in").map((l) => l.source);
    expect(direct.sort()).toEqual(["position:usdc-idle-base", "position:wsteth"]);
  });

  it("lays columns out by depth and includes opaque backing nodes", () => {
    const model = buildMapModel(snapshot, { width: 1200, height: 600 });
    const opaque = model.nodes.filter((n) => n.node.type === "opaque");
    expect(opaque.length).toBe(2);
    for (const n of model.nodes) expect(n.node.depth).toBeGreaterThanOrEqual(0);
    const wallet = model.nodes.find((n) => n.node.type === "wallet");
    const position = model.nodes.find((n) => n.node.type === "position");
    expect(wallet?.x0).toBeLessThan(position?.x0 ?? 0);
    expect(model.nodes.some((n) => n.node.type === "issuer" || n.node.type === "oracle")).toBe(false);
  });

  it("only draws ribbons forward, left to right", () => {
    const model = buildMapModel(snapshot, { width: 1200, height: 600 });
    for (const l of model.links) {
      const s = l.source as { x1?: number };
      const t = l.target as { x0?: number };
      expect(t.x0 ?? 0).toBeGreaterThan(s.x1 ?? 0);
    }
  });

  it("colours links by axis rows and finds a node's flow-through", () => {
    const model = buildMapModel(snapshot, { width: 1200, height: 600 });
    const colors = axisLinkColors(
      snapshot.exposure.find((a) => a.axis === "collateral"),
      model.links,
    );
    expect(colors.size).toBeGreaterThan(0);
    const yusd = model.nodes.find((n) => n.node.label === "yUSD-demo");
    const flow = connectedLinks(yusd?.id ?? "", model.links);
    expect(flow.nodes.has("wallet:demo")).toBe(true);
    expect(flow.nodes.has("position:hightide-usdc")).toBe(true);
    expect(flow.nodes.has("position:aave-usdc")).toBe(false);
  });
});

describe("axis regrouping", () => {
  it("re-sorts columns by the axis group of each node", () => {
    const base = buildMapModel(snapshot, { width: 1200, height: 600 });
    const axis = snapshot.exposure.find((a) => a.axis === "collateral");
    const colors = axisLinkColors(axis, base.links);
    const rows = new Map((axis?.rows ?? []).map((r, i) => [r.nodeId, i] as const));
    const groups = axisNodeGroups(colors, base.links, rows);
    const grouped = buildMapModel(snapshot, { width: 1200, height: 600 }, groups);
    const byCol = new Map<number, typeof grouped.nodes>();
    for (const n of grouped.nodes) byCol.set(n.col, [...(byCol.get(n.col) ?? []), n]);
    for (const list of byCol.values()) {
      const ranks = list
        .filter((n) => n.node.type !== "opaque")
        .sort((a, b) => (a.y0 ?? 0) - (b.y0 ?? 0))
        .map((n) => groups.get(n.id) ?? 99);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
    expect(groups.get("asset:1:0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0")).toBe(0);
  });
});

describe("map labels", () => {
  it("compacts market names but keeps honesty markers on other nodes", () => {
    expect(compactLabel({ type: "market", label: "yUSD-demo / USDC (91.5%)" })).toBe("yUSD-demo / USDC");
    expect(compactLabel({ type: "market", label: "wstETH / USDC (86%) · Hightide" })).toBe("wstETH / USDC · Hightide");
    expect(compactLabel({ type: "position", label: "Hightide USDC (fictional)" })).toBe("Hightide USDC (fictional)");
  });
});

describe("propagateLinkColors", () => {
  it("carries axis colours through every column of the map", async () => {
    const { buildMapModel, axisLinkColors, propagateLinkColors } = await import("../src/viz/sankeyModel.ts");
    const { buildIndex } = await import("../src/lib/snapshot-index.ts");
    const model = buildMapModel(snapshot, { width: 1200, height: 600 });
    const base = axisLinkColors(buildIndex(snapshot).axis("protocol"), model.links);
    const { colors, inherited } = propagateLinkColors(base, model.links);
    expect(base.size).toBeLessThan(model.links.length);
    expect(colors.size).toBe(model.links.length);
    for (const id of base.keys()) expect(inherited.has(id)).toBe(false);
    for (const id of inherited) expect(base.has(id)).toBe(false);
  });
});
