import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CollectInputs,
  RegistrySchema,
  ReplayFrameSchema,
  ReplayManifestSchema,
  type ReplayResult,
  ReplayResultSchema,
  type ReplayRules,
  ReplayRulesSchema,
} from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { buildSnapshot } from "../src/graph.ts";
import { runReplay } from "../src/replay.ts";
import { oracleUsdFact, replayRuleSignals } from "../src/replay-rules.ts";

const DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "fixtures",
  "incidents",
  "stream-xusd-2025-11",
);
const json = (f: string) => JSON.parse(readFileSync(join(DIR, f), "utf8"));
const rules: ReplayRules = ReplayRulesSchema.parse(json("rules.json"));
const input = {
  manifest: ReplayManifestSchema.parse(json("manifest.json")),
  registry: RegistrySchema.parse(json("registry.json")),
  frames: readdirSync(join(DIR, "frames"))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ReplayFrameSchema.parse(json(`frames/${f}`))),
  misses: json("misses.json"),
};

describe("runReplay on stream-xusd-2025-11", () => {
  const result = runReplay(input, rules);

  it("is deterministic and matches the schema", () => {
    expect(JSON.stringify(runReplay(input, rules))).toBe(JSON.stringify(result));
    expect(ReplayResultSchema.safeParse(result).success).toBe(true);
  });

  it("matches the first flags, outcome and lead time frozen in expected.json", () => {
    const expected = json("expected.json") as ReplayResult;
    expect(result.firstFlags).toEqual(expected.firstFlags);
    expect(result.outcome).toEqual(expected.outcome);
    expect(result.leadTime).toEqual(expected.leadTime);
    expect(result.misses).toEqual(expected.misses);
  });

  it("puts case A's loss in the share price and case B's in lostAssets", () => {
    const [a, b] = input.manifest.vaults;
    const oa = result.outcome.find((o) => o.vault === a?.key);
    const ob = result.outcome.find((o) => o.vault === b?.key);
    expect(oa?.lossShare.v).toBeCloseTo(1 - 1.08414 / 1.124197, 3);
    expect(oa?.t.startsWith("2025-11-11T1")).toBe(true);
    expect(ob?.source).toContain("lostAssetsUsd");
    expect(result.firstFlags.some((f) => f.vault === a?.key && f.code === "share-price-drop")).toBe(true);
  });

  it("only counts listed codes at or above the minimum severity", () => {
    const codes = new Set(rules.rules.map((r) => r.code));
    for (const f of result.firstFlags) {
      expect(codes.has(f.code)).toBe(true);
      expect(f.severity).toBeGreaterThanOrEqual(rules.firstFlag.minSeverity);
    }
  });
});

describe("replayRuleSignals", () => {
  const frame = input.frames.find(
    (f) => f.inputs.markets.length > 0 && Object.keys(f.inputs.marketPrices ?? {}).length > 0,
  );
  if (!frame) throw new Error("no frame with a market price");
  const m = frame.inputs.markets.find((x) => frame.inputs.marketPrices?.[`${x.chainId}:${x.collateralAssetAddress}`]);
  if (!m) throw new Error("no market with a market price");
  const withOracle = (ratio: number): CollectInputs => {
    const market = frame.inputs.marketPrices?.[`${m.chainId}:${m.collateralAssetAddress}`]?.v as number;
    const id = oracleUsdFact(m.chainId, m.key);
    const base = frame.inputs.facts[id] ?? {
      id,
      unit: "usd",
      asOf: frame.t,
      confidence: "exact",
      source: { kind: "fixture", note: "test" },
    };
    return {
      ...frame.inputs,
      facts: { ...frame.inputs.facts, [id]: { ...base, value: market * ratio } } as CollectInputs["facts"],
    };
  };
  const signalsAt = (ratio: number) => {
    const inputs = withOracle(ratio);
    const snapshot = buildSnapshot(inputs, input.registry, frame.t);
    return replayRuleSignals(inputs, snapshot, rules).filter(
      (s) => s.code === "oracle-market-divergence" && s.nodeId === `market:${m.chainId}:${m.key}`,
    );
  };

  it("uses the pre-registered thresholds: silent at 5%, 3 above 5%, 4 above 50%", () => {
    expect(signalsAt(1.049)).toHaveLength(0);
    expect(signalsAt(1.06)[0]?.severity).toBe(3);
    expect(signalsAt(1.6)[0]?.severity).toBe(4);
  });

  it("stays silent without the second price source", () => {
    const inputs = { ...withOracle(2), marketPrices: {} };
    const snapshot = buildSnapshot(inputs, input.registry, frame.t);
    expect(
      replayRuleSignals(inputs, snapshot, rules).filter((s) => s.code === "oracle-market-divergence"),
    ).toHaveLength(0);
  });
});
