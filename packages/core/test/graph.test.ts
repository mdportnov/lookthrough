import {
  type CollectInputs,
  checkSnapshotConsistency,
  checkSnapshotInvariants,
  type Registry,
  SnapshotSchema,
} from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot, computeExposure } from "../src/index.ts";
import { DEMO_AS_OF, deepDiff, demoInputs, demoSnapshot, EMPTY_REGISTRY } from "./helpers.ts";

const YUSD = "asset:1:0x3333333333333333333333333333333333333333";
const RUSD = "asset:1:0x4444444444444444444444444444444444444444";

describe("buildSnapshot (E1)", () => {
  const built = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);

  it("reproduces fixtures/demo/snapshot.json (numbers within 1e-6)", () => {
    expect(deepDiff(built, demoSnapshot())).toEqual([]);
  });

  it("is a valid Snapshot satisfying invariants 1–7 and C-10 consistency", () => {
    expect(() => SnapshotSchema.parse(built)).not.toThrow();
    expect(checkSnapshotInvariants(built)).toEqual([]);
    expect(checkSnapshotConsistency(built)).toEqual([]);
  });

  it("marks the yUSD↔rUSD loop as a back edge and flags both ends", () => {
    const back = built.graph.edges.filter((e) => e.backEdge).map((e) => e.id);
    expect(back).toEqual([`backed_by:${RUSD}>${YUSD}`]);
    for (const id of [YUSD, RUSD]) expect(built.graph.nodes.find((n) => n.id === id)?.flags).toContain("loop");
  });

  it("takes asOf from the parameter", () => {
    const other = buildSnapshot(demoInputs(), EMPTY_REGISTRY, "2026-12-02T00:00:00Z");
    expect(other.asOf).toBe("2026-12-02T00:00:00Z");
    expect(other.facts["totals.valueUsd"]?.asOf).toBe("2026-12-02T00:00:00Z");
    expect(other.facts["pos:aave-usdc.valueUsd"]?.asOf).toBe(DEMO_AS_OF);
  });

  it("computeExposure on the snapshot graph matches the snapshot axes", () => {
    expect(deepDiff(computeExposure(built), built.exposure)).toEqual([]);
  });

  it("uses the repository registry when inputs carry none", () => {
    const inputs = demoInputs();
    const registry = inputs.registry as Registry;
    const { registry: _drop, ...rest } = inputs;
    const viaArg = buildSnapshot(rest as CollectInputs, registry, DEMO_AS_OF);
    expect(deepDiff(viaArg, built)).toEqual([]);
  });
});

describe("idle allocation edges (P-W1)", () => {
  const snap = buildSnapshot(demoInputs(), EMPTY_REGISTRY, DEMO_AS_OF);
  const USDC = "asset:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
  const idle = snap.graph.edges.filter((e) => e.attrs.role === "idle" && e.to.startsWith("asset:"));

  it("draws the unallocated part of every venue into its denomination asset", () => {
    const byVenue = Object.fromEntries(idle.map((e) => [e.from, { to: e.to, share: e.share?.v, usd: e.usd.v }]));
    expect(byVenue).toEqual({
      "venue:1:0x2222222222222222222222222222222222222222": { to: USDC, share: 0.1, usd: 2000 },
      "venue:1:0xbeef01735c132ada46aa9aa4c54623caa92a64cb": { to: USDC, share: 0.2, usd: 5000 },
      "venue:1:0xa3931d71877c0e7a3148cb7eb4463524fec27fbd": {
        to: "asset:1:0xdc035d45d973e3ec169d2276ddab16f1e407384f",
        share: 1,
        usd: 15000,
      },
    });
  });

  it("venue outflow (markets + idle) equals the venue usd, and the pooled Aave venue has none", () => {
    for (const v of snap.graph.nodes.filter((n) => n.type === "venue")) {
      const out = snap.graph.edges.filter((e) => e.from === v.id && e.kind === "allocates_to");
      const sum = out.reduce((a, e) => a + (e.usd.v ?? 0), 0);
      expect(sum).toBeCloseTo(v.usd.v ?? 0, 6);
    }
    expect(idle.some((e) => e.from === "venue:1:0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c")).toBe(false);
  });

  it("does not change look-through dollars of the denomination asset", () => {
    expect(snap.graph.nodes.find((n) => n.id === USDC)?.usd.v).toBe(
      demoSnapshot().graph.nodes.find((n) => n.id === USDC)?.usd.v,
    );
  });
});

describe("registry edge cases (E5)", () => {
  it("an asset without a registry record gets one backed_by edge to opaque and unknown-backing", () => {
    const inputs = demoInputs();
    const registry = inputs.registry as Registry;
    registry.assets = registry.assets.filter((a) => a.symbol !== "yUSD-demo");
    const snap = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
    const node = snap.graph.nodes.find((n) => n.id === YUSD);
    expect(node?.flags).toContain("unknown-backing");
    const out = snap.graph.edges.filter((e) => e.from === YUSD && e.kind === "backed_by");
    expect(out).toHaveLength(1);
    expect(out[0]?.to.startsWith("opaque:unknown-")).toBe(true);
    expect(out[0]?.share?.v).toBe(1);
    expect(snap.facts[out[0]?.share?.f ?? ""]?.confidence).toBe("unknown");
    // C-22 (R-2): unknown backing is a coverage signal; 8% of the portfolio outside a shared pool → severity 3
    const unknown = snap.status.signals.find((x) => x.code === "unknown-backing");
    expect(unknown).toMatchObject({ category: "coverage", severity: 3, level: "alarm", usd: 8000 });
    expect(snap.coverage?.unknownBackingShare).toBeCloseTo(0.08, 9);
    expect(snap.graph.nodes.find((n) => n.id === out[0]?.to)?.attrs.synthetic).toBe(true);
    expect(checkSnapshotInvariants(snap)).toEqual([]);
    expect(checkSnapshotConsistency(snap)).toEqual([]);
  });

  describe("on-chain symbols of unregistered assets (C-16)", () => {
    const OPAQUE = "opaque:unknown-1-0x3333333333333333333333333333333333333333";
    const build = (symbol: string | null) => {
      const inputs = demoInputs();
      const registry = inputs.registry as Registry;
      registry.assets = registry.assets.filter((a) => a.symbol !== "yUSD-demo");
      if (symbol !== null) inputs.tokens = { "1:0x3333333333333333333333333333333333333333": { symbol, decimals: 18 } };
      const snap = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
      return {
        node: snap.graph.nodes.find((n) => n.id === YUSD),
        opaque: snap.graph.nodes.find((n) => n.id === OPAQUE)?.label,
      };
    };

    it("labels by the bare symbol, marks the node unverified, never sets node.symbol (C-24)", () => {
      const { node, opaque } = build("yUSD");
      expect(node?.label).toBe("yUSD");
      expect(node?.attrs.unverified).toBe(true);
      expect(node?.address).toBe("0x3333333333333333333333333333333333333333");
      expect(node?.symbol).toBeUndefined();
      expect(node?.flags).toContain("unknown-backing");
      expect(opaque).toBe("Unknown backing of yUSD");
    });

    it("drops a homoglyph symbol (Cyrillic С)", () => {
      const { node, opaque } = build("USD\u0421");
      expect(node?.label).toBe("Unknown token");
      expect(opaque).toBe("Unknown backing of an unknown token");
    });

    it("drops a symbol that collides case-insensitively with a registry symbol", () => {
      expect(build("USDC").node?.label).toBe("Unknown token");
      expect(build("usdc").node?.label).toBe("Unknown token");
      expect(build("wstETH").node?.symbol).toBeUndefined();
    });

    it("strips control and bidi characters and caps overlong symbols at 16 chars", () => {
      expect(build("yUSD\u0000").node?.label).toBe("yUSD");
      expect(build("\u202EyUSD").node?.label).toBe("yUSD");
      expect(build("ABCDEFGHIJKLMNOPQRSTUVWXYZ").node?.label).toBe("ABCDEFGHIJKLMNOP");
      expect(build(null).node?.label).toBe("Unknown token");
    });
  });

  it("terminal registry assets (backing: []) produce no backed_by edges and no unknown-backing", () => {
    const snap = demoSnapshot();
    const usdc = "asset:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
    expect(snap.graph.edges.some((e) => e.from === usdc && e.kind === "backed_by")).toBe(false);
    expect(snap.graph.nodes.find((n) => n.id === usdc)?.flags).not.toContain("unknown-backing");
  });

  it("stale-registry is relative to asOf", () => {
    const early = buildSnapshot(demoInputs(), EMPTY_REGISTRY, "2026-09-01T00:00:00Z");
    expect(early.graph.nodes.find((n) => n.id === RUSD)?.flags).not.toContain("stale-registry");
  });
});

describe("live (non-synthetic) provenance", () => {
  it("derived facts carry kind=derived with formula and inputs that exist", () => {
    const inputs = demoInputs();
    inputs.synthetic = false;
    const snap = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
    expect(snap.id).toBe("2026-12-01T120000Z");
    const total = snap.facts["totals.valueUsd"];
    expect(total?.source.kind).toBe("derived");
    for (const fact of Object.values(snap.facts)) {
      if (fact.source.kind !== "derived") continue;
      for (const input of fact.source.inputs) expect(snap.facts, `${fact.id} ← ${input}`).toHaveProperty([input]);
    }
    const share = Object.values(snap.facts).find((f) => f.id.startsWith("backed_by:") && f.id.endsWith(".share"));
    expect(share?.source.kind).toBe("registry");
  });
});

describe("source errors (E4 contract)", () => {
  it("a failed source flags its venue and is a data signal that never drives the status", () => {
    const inputs: CollectInputs = demoInputs();
    inputs.sources.push({
      id: "morpho-vault:1:0xbeef01735c132ada46aa9aa4c54623caa92a64cb",
      label: "Morpho REST · Steakhouse USDC",
      ok: false,
      fetchedAt: null,
      error: "HTTP 503",
    });
    const snap = buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF);
    const venue = snap.graph.nodes.find((n) => n.id === "venue:1:0xbeef01735c132ada46aa9aa4c54623caa92a64cb");
    expect(venue?.flags).toContain("source-error");
    expect(snap.status.level).toBe("attention");
    const err = snap.status.signals.find((x) => x.code === "source-error");
    expect(err).toMatchObject({ category: "data", severity: 2, positionIds: ["steakhouse-usdc"] });
    expect(snap.positions).toHaveLength(6);
  });
});

describe("curator names reported by a protocol API (C-22)", () => {
  const HIGHTIDE = "0xdddddddddddddddddddddddddddddddddddddddd";
  const build = (name: string, slug = "acme-risk") => {
    const inputs = demoInputs();
    const registry = inputs.registry as Registry;
    inputs.registry = { ...registry, curators: registry.curators.filter((c) => c.address !== HIGHTIDE) };
    inputs.curators = { [`1:${HIGHTIDE}`]: { slug, name } };
    return buildSnapshot(inputs, EMPTY_REGISTRY, DEMO_AS_OF).graph.nodes.filter((n) => n.type === "curator");
  };

  it("labels the curator with the sanitized name under its slug", () => {
    const node = build("Acme‮ Risk").find((n) => n.id === "curator:acme-risk");
    expect(node?.label).toBe("Acme Risk");
  });

  it("a homoglyph name or a bad slug falls back to an unverified curator", () => {
    for (const [name, slug] of [
      ["SteСkhouse", "acme-risk"],
      ["Acme", "Bad Slug"],
    ] as const) {
      const node = build(name, slug).find((n) => n.id === `curator:${HIGHTIDE}`);
      expect(node?.label).toBe("Unknown curator");
      expect(node?.attrs.unverified).toBe(true);
    }
  });
});
