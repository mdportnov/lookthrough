import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ReplayDatasetSchema,
  ReplayExpectedSchema,
  ReplayManifestSchema,
  ReplayRulesSchema,
  ReplayViewSchema,
} from "../src/index.ts";

const INCIDENTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "fixtures", "incidents");
const read = (rel: string): unknown => JSON.parse(readFileSync(join(INCIDENTS, rel), "utf8"));

describe("fixtures/incidents", () => {
  it("stream-xusd-2025-11: rules and manifest are valid, rules pre-registered with their origin", () => {
    const rules = ReplayRulesSchema.parse(read("stream-xusd-2025-11/rules.json"));
    const manifest = ReplayManifestSchema.parse(read("stream-xusd-2025-11/manifest.json"));
    expect(rules.datasetId).toBe(manifest.id);
    expect(rules.depositor.depositUsd).toBe(100_000);
    const byOrigin = (o: string) =>
      rules.rules
        .filter((r) => r.origin === o)
        .map((r) => r.code)
        .sort();
    expect(byOrigin("phase-2")).toEqual(["oracle-market-divergence", "vault-lost-assets"]);
    expect(byOrigin("phase-1")).toEqual([
      "fixed-oracle-market",
      "low-exit",
      "nav-oracle-market",
      "share-price-drop",
      "unknown-backing",
    ]);
    expect(manifest.chains).toEqual([1, 42161]);
  });

  it("_example and stream-xusd-2025-11: expected.json and view.json make a dataset for the Replay page (C-37a)", () => {
    for (const id of ["_example", "stream-xusd-2025-11"]) {
      const expected = ReplayExpectedSchema.parse(read(`${id}/expected.json`));
      const view = ReplayViewSchema.parse(read(`${id}/view.json`));
      expect(view.resultSha256).toBe(expected.resultSha256);
      expect(view.frames.length).toBe(expected.frames);
      const { frames: _n, resultSha256: _h, ...outputs } = expected;
      const dataset = ReplayDatasetSchema.parse({
        manifest: read(`${id}/manifest.json`),
        rules: read(`${id}/rules.json`),
        events: read(`${id}/events.json`),
        result: { ...outputs, frames: view.frames },
      });
      expect(dataset.result?.frames.length).toBeGreaterThan(1);
    }
  });
});
