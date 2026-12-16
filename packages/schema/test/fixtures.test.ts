import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BreakEvenRequestSchema,
  BreakEvenResultSchema,
  type CollectInputs,
  CollectInputsSchema,
  checkSnapshotConsistency,
  checkSnapshotInvariants,
  checkStressResult,
  type Snapshot,
  SnapshotDiffSchema,
  SnapshotSchema,
  type StressPreset,
  StressPresetListSchema,
  StressRequestSchema,
  type StressResult,
  StressResultSchema,
  toJsonSchemas,
} from "../src/index.ts";

const DEMO = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "fixtures", "demo");
const read = (rel: string): unknown => JSON.parse(readFileSync(join(DEMO, rel), "utf8"));

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? listFiles(join(dir, d.name)) : [relative(DEMO, join(dir, d.name))],
  );
}

const snapshot: Snapshot = SnapshotSchema.parse(read("snapshot.json"));
const presets: StressPreset[] = StressPresetListSchema.parse(read("presets.json"));
const results = new Map<string, StressResult>(
  presets.map((p) => [p.id, StressResultSchema.parse(read(`stress/${p.id}.json`))]),
);
const clone = <T>(x: T): T => structuredClone(x);

describe("fixtures/demo", () => {
  it("contains only files this test validates", () => {
    const expected = [
      "inputs.json",
      "presets.json",
      "presets.yusd-collapse.request.json",
      "snapshot.json",
      ...presets.map((p) => `stress/${p.id}.json`),
      ...[1, 2, 3, 4, 5, 6, 7].map((d) => `history/day-${d}.json`),
      "future/v.json",
      "future/high.json",
      "future/diff-high.json",
      "breakeven/yusd-collapse.json",
      "breakeven/yusd-collapse.request.json",
    ].sort();
    expect(listFiles(DEMO).sort()).toEqual(expected);
  });

  it("inputs.json is valid CollectInputs and self-contained", () => {
    const inputs: CollectInputs = CollectInputsSchema.parse(read("inputs.json"));
    expect(inputs.synthetic).toBe(true);
    expect(inputs.registry).toBeDefined();
    const refs = new Set<string>();
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") {
        const o = v as Record<string, unknown>;
        if (typeof o.f === "string") refs.add(o.f);
        Object.values(o).forEach(walk);
      }
    };
    walk({ ...inputs, facts: undefined });
    for (const f of refs) expect(inputs.facts, f).toHaveProperty([f]);
    const total = inputs.positions.reduce((s, p) => s + (p.valueUsd.v ?? 0), 0);
    expect(total).toBe(100_000);
  });

  it("snapshot.json satisfies invariants 1–7", () => {
    expect(checkSnapshotInvariants(snapshot)).toEqual([]);
  });

  it("snapshot.json is internally consistent", () => {
    expect(checkSnapshotConsistency(snapshot)).toEqual([]);
  });

  it("snapshot.json follows the §10 demo plan", () => {
    expect(snapshot.synthetic).toBe(true);
    expect(snapshot.totals.valueUsd.v).toBe(100_000);
    expect(snapshot.wallets).toEqual([
      { id: "wallet:demo", label: "Demo wallet", address: "0x1111111111111111111111111111111111111111" },
    ]);
    for (const fact of Object.values(snapshot.facts)) expect(fact.source.kind).toBe("fixture");
    expect(snapshot.positions.map((p) => [p.id, p.valueUsd.v])).toEqual([
      ["aave-usdc", 30_000],
      ["steakhouse-usdc", 25_000],
      ["hightide-usdc", 20_000],
      ["sky-susds", 15_000],
      ["wsteth", 7_000],
      ["usdc-idle-base", 3_000],
    ]);
    const yusd = snapshot.graph.nodes.find((n) => n.label === "yUSD-demo");
    expect(yusd?.flags).toEqual(expect.arrayContaining(["loop", "fixed-oracle"]));
    const back = snapshot.graph.edges.filter((e) => e.backEdge);
    expect(back.map((e) => e.id)).toEqual([
      "backed_by:asset:1:0x4444444444444444444444444444444444444444>asset:1:0x3333333333333333333333333333333333333333",
    ]);
    const hightide = snapshot.positions.find((p) => p.id === "hightide-usdc");
    expect(hightide?.pending).toHaveLength(1);
    expect(hightide?.pending[0]?.executableAt).toBe("2026-12-04T12:00:00Z");
  });

  it("exposure: partition axes carry nEff, overlapping axes do not", () => {
    for (const axis of snapshot.exposure) {
      expect(axis.nEff === null, axis.axis).toBe(!axis.partition);
      const usd = axis.rows.map((r) => r.usd.v ?? 0);
      expect(usd, axis.axis).toEqual([...usd].sort((a, b) => b - a));
    }
  });

  it("presets: valid, one result file each, request file mirrors yusd-collapse", () => {
    expect(presets.map((p) => p.id)).toEqual([
      "yusd-collapse",
      "usdc-depeg-10",
      "eth-crash-40",
      "hightide-exploit",
      "cbbtc-drop-20",
      "aave-oracle-freeze",
    ]);
    const request = StressRequestSchema.parse(read("presets.yusd-collapse.request.json"));
    expect(request).toEqual(presets[0]?.request);
  });

  for (const preset of presets) {
    it(`stress/${preset.id}.json is consistent with its preset and the snapshot`, () => {
      const result = results.get(preset.id);
      expect(result).toBeDefined();
      if (!result) return;
      expect(result.snapshotId).toBe(snapshot.id);
      expect(result.shocks).toEqual(preset.request.shocks);
      expect(checkStressResult(snapshot, result)).toEqual([]);
    });
  }

  it("yusd-collapse matches the PRD §10 reference calculation to the cent", () => {
    const r = results.get("yusd-collapse");
    expect(r?.totalLossUsd).toEqual({ v: 5536, low: 5536, high: 8000 });
    expect(r?.totalLossShare.v).toBeCloseTo(0.05536, 12);
    const pos = r?.positions.find((p) => p.positionId === "hightide-usdc");
    expect(pos?.lossShare).toEqual({ v: 0.2768, low: 0.2768, high: 0.4 });
    expect(r?.trace.map((s) => [s.rule, s.lossShare, s.lossUsd])).toEqual([
      ["shock_origin", 0.8, 5536],
      ["backing_passthrough", 0.4, 0],
      ["market_bad_debt", 0.692, 5536],
      ["vault_socialization", 0.2768, 5536],
      ["position_loss", 0.2768, 5536],
    ]);
  });

  it("eth-crash-40 bounds the shared Aave pool and lists what the bound leaves out (C-25)", () => {
    const r = results.get("eth-crash-40");
    expect(r?.notModelled.some((n) => n.code === "pooled-borrowers")).toBe(true);
    expect(r?.resultKind).toBe("range");
  });
});

describe("fixtures/demo phase 2 (spec §10.1)", () => {
  it("cbbtc-drop-20 is a bound and aave-oracle-freeze is not modelled (T1, T2)", () => {
    const bound = results.get("cbbtc-drop-20");
    expect(bound?.resultKind).toBe("bound");
    expect(bound?.totalLossUsd.v).toBe(0);
    expect(bound?.totalLossUsd.high).toBeCloseTo(1139.53, 2);
    const frozen = results.get("aave-oracle-freeze");
    expect(frozen?.resultKind).toBe("not-modelled");
    expect(frozen?.totalLossUsd).toEqual({ v: 0, low: 0, high: 0 });
    expect(frozen?.notModelledUsd).toBe(30_000);
  });

  it("inputs carry the C-27/C-28/C-30 demo fields", () => {
    const inputs = CollectInputsSchema.parse(read("inputs.json"));
    expect(inputs.reference?.usd["1"]?.v).toBe(0.045);
    const pending = inputs.venues.flatMap((v) => v.pending);
    expect(pending[0]?.effect).toMatchObject({ kind: "supply-cap", fromUsd: { v: 40e6 }, toUsd: { v: 60e6 } });
    const ht = inputs.positions.find((p) => p.id === "hightide-usdc");
    expect(ht?.apy.realized30d?.v).toBe(0.071);
  });

  it("history: 7 daily valid snapshots ending at snapshot.json's asOf", () => {
    const days = [1, 2, 3, 4, 5, 6, 7].map((d) => SnapshotSchema.parse(read(`history/day-${d}.json`)));
    expect(days.map((s) => s.asOf.slice(0, 10))).toEqual([
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
    ]);
    for (const s of days) expect(checkSnapshotInvariants(s), s.id).toEqual([]);
    expect(days[6]?.totals.valueUsd.v).toBe(snapshot.totals.valueUsd.v);
    const pendingCount = days.map((s) => s.positions.find((p) => p.id === "hightide-usdc")?.pending.length);
    expect(pendingCount).toEqual([0, 0, 0, 0, 0, 1, 1]);
  });

  it("future: projected snapshots and the high diff of spec §4.3", () => {
    const v = SnapshotSchema.parse(read("future/v.json"));
    const high = SnapshotSchema.parse(read("future/high.json"));
    for (const s of [v, high]) {
      expect(s.projected?.baseId).toBe(snapshot.id);
      expect(checkSnapshotInvariants(s)).toEqual([]);
    }
    const diff = SnapshotDiffSchema.parse(read("future/diff-high.json"));
    const yusd = diff.exposure.find((r) => r.axis === "collateral" && r.label === "yUSD-demo");
    expect([yusd?.fromUsd, yusd?.toUsd]).toEqual([8000, 15000]);
  });

  it("breakeven/yusd-collapse.json follows spec §3.1 on the demo inputs", () => {
    BreakEvenRequestSchema.parse(read("breakeven/yusd-collapse.request.json"));
    const row = BreakEvenResultSchema.parse(read("breakeven/yusd-collapse.json")).rows[0];
    expect(row?.lgd).toEqual({ v: 0.2768, low: 0.2768, high: 0.4 });
    expect(row?.apyUsed).toEqual({ v: 0.071, basis: "realized30d" });
    expect(row?.breakEvenYears?.v).toBeCloseTo(0.2768 / 0.026, 6);
    expect(row?.thresholds.find((t) => t.months === 12)?.high).toBeCloseTo(0.085, 3);
  });

  it("a snapshot without the phase-2 fields still validates (all additive)", () => {
    const s = clone(snapshot) as Record<string, unknown> & Snapshot;
    for (const p of s.positions) {
      p.apy = { stated: p.apy.stated, base: p.apy.base, reward: p.apy.reward };
      for (const pc of p.pending) {
        delete pc.effect;
        delete pc.revocable;
      }
    }
    delete s.projected;
    delete s.reference;
    expect(SnapshotSchema.safeParse(s).success).toBe(true);
    expect(checkSnapshotInvariants(s)).toEqual([]);
  });

  it("a projected snapshot whose facts moved in time breaks invariant 8", () => {
    const s = SnapshotSchema.parse(read("future/high.json"));
    const fact = Object.values(s.facts)[0];
    if (fact) fact.asOf = "2026-12-04T12:00:00Z";
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv8"))).toBe(true);
  });
});

describe("invariant checker rejects broken snapshots", () => {
  it("1: dangling FactId", () => {
    const s = clone(snapshot);
    s.totals.statedApy.f = "missing.fact";
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv1"))).toBe(true);
  });
  it("2: dangling NodeId", () => {
    const s = clone(snapshot);
    const edge = s.graph.edges[0];
    if (edge) edge.to = "venue:1:nowhere";
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv2"))).toBe(true);
  });
  it("3: allocation shares above 1", () => {
    const s = clone(snapshot);
    const edge = s.graph.edges.find((e) => e.kind === "allocates_to");
    if (edge?.share) edge.share.v = 5;
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv3"))).toBe(true);
  });
  it("4: totals mismatch", () => {
    const s = clone(snapshot);
    s.totals.valueUsd.v = 99_000;
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv4"))).toBe(true);
  });
  it("5: partition shares do not sum to 1", () => {
    const s = clone(snapshot);
    const row = s.exposure[0]?.rows[0];
    if (row) row.shareOfPortfolio.v = 0.9;
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv5"))).toBe(true);
  });
  it("6: allocation cycle without back edge", () => {
    const s = clone(snapshot);
    for (const e of s.graph.edges) e.backEdge = false;
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv6"))).toBe(true);
  });
  it("7: checksummed address", () => {
    const s = clone(snapshot);
    const w = s.wallets[0];
    if (w) w.label = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    expect(checkSnapshotInvariants(s).some((e) => e.startsWith("inv7"))).toBe(true);
  });
});

describe("JSON Schema export", () => {
  it("produces a JSON Schema for every public type", () => {
    const schemas = toJsonSchemas();
    for (const [name, schema] of Object.entries(schemas)) {
      expect(schema, name).toHaveProperty("$schema");
    }
    expect(Object.keys(schemas)).toContain("Snapshot");
    expect(Object.keys(schemas)).toContain("CollectInputs");
  });
});
