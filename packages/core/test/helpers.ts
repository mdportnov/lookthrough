import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CollectInputs,
  CollectInputsSchema,
  type Registry,
  type Snapshot,
  SnapshotSchema,
  type StressPreset,
  StressPresetListSchema,
  type StressResult,
  StressResultSchema,
} from "@lookthrough/schema";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DEMO = join(ROOT, "fixtures", "demo");
const read = (rel: string): unknown => JSON.parse(readFileSync(join(DEMO, rel), "utf8"));

export const DEMO_AS_OF = "2026-12-01T12:00:00Z";
export const EMPTY_REGISTRY: Registry = { assets: [], oracles: [], curators: [] };
export const demoInputs = (): CollectInputs => CollectInputsSchema.parse(read("inputs.json"));
export const demoSnapshot = (): Snapshot => SnapshotSchema.parse(read("snapshot.json"));
export const demoPresets = (): StressPreset[] => StressPresetListSchema.parse(read("presets.json"));
export const demoResult = (id: string): StressResult => StressResultSchema.parse(read(`stress/${id}.json`));

/** Deep comparison with a numeric tolerance; returns the list of differing paths. */
export function deepDiff(
  actual: unknown,
  expected: unknown,
  tol: (path: string) => number = () => 1e-6,
  skip: (path: string) => boolean = () => false,
  path = "",
): string[] {
  if (skip(path)) return [];
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= tol(path) ? [] : [`${path}: ${actual} != ${expected}`];
  }
  if (actual === null || expected === null || typeof actual !== "object" || typeof expected !== "object") {
    return actual === expected ? [] : [`${path}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`];
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return [`${path}: array vs object`];
  if (Array.isArray(actual) && Array.isArray(expected) && actual.length !== expected.length) {
    return [`${path}: length ${actual.length} != ${expected.length}`];
  }
  const a = actual as Record<string, unknown>;
  const e = expected as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(e)]);
  return [...keys].flatMap((k) => deepDiff(a[k], e[k], tol, skip, `${path}.${k}`));
}
