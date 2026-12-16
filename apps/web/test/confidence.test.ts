import { describe, expect, it } from "vitest";
import { FixtureSnapshotClient } from "../src/data/fixture.ts";
import { nodeConfidence, rowConfidence } from "../src/lib/confidence.ts";
import { buildIndex } from "../src/lib/snapshot-index.ts";

const index = buildIndex(await new FixtureSnapshotClient().latest());
const row = (axis: Parameters<typeof index.axis>[0], label: string) => {
  const r = index.axis(axis)?.rows.find((x) => index.label(x.nodeId) === label);
  if (!r) throw new Error(`${axis}/${label} missing`);
  return r;
};

describe("shown confidence (bug 5: ≈ only on estimates)", () => {
  it("sums of exact position values are exact", () => {
    expect(rowConfidence(index, row("chain", "Ethereum"))).toBe("exact");
    expect(rowConfidence(index, row("denomination", "USDC"))).toBe("exact");
    expect(rowConfidence(index, row("protocol", "Aave v3"))).toBe("exact");
  });

  it("rows that look through a pooled composition stay estimates", () => {
    expect(rowConfidence(index, row("collateral", "wstETH"))).toBe("estimate");
  });

  it("venue and wallet nodes are exact sums of their deposits; pooled markets are not", () => {
    const venue = index.snapshot.graph.nodes.find((n) => n.label === "Aave v3 USDC (Ethereum)");
    const market = index.snapshot.graph.nodes.find((n) => n.type === "market" && n.label.includes("pro-rata"));
    expect(nodeConfidence(index, venue?.id ?? "")).toBe("exact");
    expect(nodeConfidence(index, market?.id ?? "")).toBe("estimate");
  });
});
