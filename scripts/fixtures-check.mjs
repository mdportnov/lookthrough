#!/usr/bin/env node
// Rebuilds fixtures/demo/snapshot.json from inputs.json and every preset of presets.json with the engine,
// compares them with the frozen fixtures and runs the schema invariants. Exit code 1 on any difference.
// Tolerances (PRD §10): snapshot numbers 1e-6, stress numbers 0.01 USD; `formula` texts of stress facts are ignored.
// Phase 2 (E7): also history/day-{1..7}.json (7 synthetic days ending at inputs.json, spec §10.1),
// future/{v,high,diff-high}.json (spec §4.3) and breakeven/yusd-collapse.json (spec §3.3, tolerance 1e-4).
// `--write` regenerates all of them instead. Use it only for a change recorded in
// docs/contract-changes.md, then review the diff (yusd-collapse must stay 5536.00 / 8000.00).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { breakEven, buildFutureView, buildSnapshot, runStress } from "../packages/core/src/index.ts";
import {
  BreakEvenRequestSchema,
  BreakEvenResultSchema,
  CollectInputsSchema,
  checkSnapshotConsistency,
  checkSnapshotInvariants,
  checkStressResult,
  FutureViewSchema,
  SnapshotSchema,
  StressPresetSchema,
  StressResultSchema,
} from "../packages/schema/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const demo = (file) => JSON.parse(readFileSync(join(root, "fixtures", "demo", file), "utf8"));

function diff(actual, expected, tol, skip, path = "") {
  if (skip(path)) return [];
  if (typeof actual === "number" && typeof expected === "number") {
    return Math.abs(actual - expected) <= tol ? [] : [`${path}: ${actual} != ${expected}`];
  }
  if (actual === null || expected === null || typeof actual !== "object" || typeof expected !== "object") {
    return actual === expected ? [] : [`${path}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`];
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return [`${path}: array vs object`];
  if (Array.isArray(actual) && actual.length !== expected.length) {
    return [`${path}: length ${actual.length} != ${expected.length}`];
  }
  const keys = new Set([...Object.keys(actual), ...Object.keys(expected)]);
  return [...keys].sort().flatMap((k) => diff(actual[k], expected[k], tol, skip, `${path}.${k}`));
}

const failures = [];
const report = (name, problems) => {
  if (problems.length === 0) {
    console.log(`  ok    ${name}`);
    return;
  }
  failures.push(name);
  console.log(`  FAIL  ${name}`);
  for (const p of problems.slice(0, 20)) console.log(`        ${p}`);
  if (problems.length > 20) console.log(`        … ${problems.length - 20} more`);
};

console.log("fixtures:check");
const inputs = CollectInputsSchema.parse(demo("inputs.json"));
const expectedSnapshot = demo("snapshot.json");
const snapshot = buildSnapshot(
  inputs,
  inputs.registry ?? { assets: [], oracles: [], curators: [] },
  expectedSnapshot.asOf,
);
const parsed = SnapshotSchema.safeParse(snapshot);
report(
  "snapshot matches the schema",
  parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
);
report("snapshot invariants", [...checkSnapshotInvariants(snapshot), ...checkSnapshotConsistency(snapshot)]);
report(
  "snapshot.json = buildSnapshot(inputs.json)",
  diff(snapshot, expectedSnapshot, 1e-6, () => false),
);

const presets = demo("presets.json").map((p) => StressPresetSchema.parse(p));
const registry = inputs.registry ?? { assets: [], oracles: [], curators: [] };

// ── history: 7 daily snapshots ending at inputs.json (spec §10.1) ─────────────────────────────────────────────
// Share prices (Aave: the balance) grow at the stated rate; $2,000 enters Steakhouse on day 4; the Hightide pending
// cap change appears on day 6.
const DAY = 86_400_000;
const DEPOSIT_DAY = 4;
const PENDING_DAY = 6;
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const HIGHTIDE = "0x2222222222222222222222222222222222222222";
const setNum = (target, num, value) => {
  num.v = value;
  const fact = target.facts[num.f];
  if (fact) fact.value = value;
};
function historyInputs(day) {
  const out = structuredClone(inputs);
  const back = 7 - day;
  const asOf = new Date(Date.parse(inputs.collectedAt) - back * DAY).toISOString().replace(".000Z", "Z");
  out.collectedAt = asOf;
  for (const fact of Object.values(out.facts)) fact.asOf = asOf;
  out.blocks = { 1: inputs.blocks["1"] - 7200 * back, 8453: inputs.blocks["8453"] - 43_200 * back };
  for (const p of out.positions) {
    const rate = p.apy.stated?.v ?? 0;
    const growth = (1 + rate) ** (-back / 365);
    if (p.sharePrice?.v != null) {
      const price = round(p.sharePrice.v * growth, 9);
      let shares = p.balanceToken.v ?? 0;
      if (p.id === "steakhouse-usdc" && day < DEPOSIT_DAY) {
        const priceAtDeposit = (p.sharePrice.v ?? 0) * (1 + rate) ** (-(7 - DEPOSIT_DAY) / 365);
        shares = round(shares - 2000 / priceAtDeposit, 6);
      }
      setNum(out, p.sharePrice, price);
      setNum(out, p.balanceToken, shares);
      setNum(out, p.valueUsd, round(shares * price, 2));
    } else if (p.protocol === "aave-v3") {
      const value = round((p.valueUsd.v ?? 0) * growth, 2);
      setNum(out, p.balanceToken, value);
      setNum(out, p.valueUsd, value);
    }
  }
  if (day < PENDING_DAY) {
    const venue = out.venues.find((v) => v.address === HIGHTIDE);
    for (const pc of venue.pending) {
      delete out.facts[pc.f];
      if (pc.effect?.kind === "supply-cap") {
        delete out.facts[pc.effect.fromUsd.f];
        delete out.facts[pc.effect.toUsd.f];
      }
    }
    venue.pending = [];
  }
  return CollectInputsSchema.parse(out);
}
const history = [];
for (let day = 1; day <= 7; day++) {
  const dayInputs = historyInputs(day);
  const previous = history.at(-1);
  const s = buildSnapshot(dayInputs, registry, dayInputs.collectedAt, previous ? { previous } : undefined);
  s.id = `demo-day-${day}`;
  history.push(SnapshotSchema.parse(s));
}

// ── future: the Hightide yUSD-demo cap 40M → 60M (spec §4.3) and break-even (spec §3.3) ────────────────────────
const UNTIL = "2026-12-04T12:00:00Z";
const future = FutureViewSchema.parse(buildFutureView(snapshot, UNTIL, { inputs, registry }));
const breakevenRequest = BreakEvenRequestSchema.parse(demo(join("breakeven", "yusd-collapse.request.json")));
const breakeven = BreakEvenResultSchema.parse(breakEven(snapshot, breakevenRequest));

if (process.argv.includes("--write")) {
  const write = (file, value) =>
    writeFileSync(join(root, "fixtures", "demo", file), `${JSON.stringify(value, null, 2)}\n`);
  write("snapshot.json", SnapshotSchema.parse(snapshot));
  for (const preset of presets) {
    write(join("stress", `${preset.id}.json`), StressResultSchema.parse(runStress(snapshot, preset.request)));
  }
  for (const [i, s] of history.entries()) write(join("history", `day-${i + 1}.json`), s);
  write(join("future", "v.json"), future.future.v);
  write(join("future", "high.json"), future.future.high);
  write(join("future", "diff-high.json"), future.diffHigh);
  write(join("breakeven", "yusd-collapse.json"), breakeven);
  console.log("fixtures:check --write: regenerated snapshot, stress, history, future and breakeven fixtures");
  process.exit(0);
}

const checkSnapshot = (name, s, file) => {
  report(`${name} invariants`, [...checkSnapshotInvariants(s), ...checkSnapshotConsistency(s)]);
  report(
    `${file} = engine`,
    diff(s, demo(file), 1e-6, () => false),
  );
};
for (const [i, s] of history.entries()) checkSnapshot(`history day ${i + 1}`, s, join("history", `day-${i + 1}.json`));
checkSnapshot("future v", future.future.v, join("future", "v.json"));
checkSnapshot("future high", future.future.high, join("future", "high.json"));
report(
  "future/diff-high.json = engine",
  diff(future.diffHigh, demo(join("future", "diff-high.json")), 0.01, () => false),
);
const htHigh = runStress(future.future.high, {
  ...presets[0].request,
  snapshotId: future.future.high.id,
}).positions.find((p) => p.positionId === "hightide-usdc")?.lossUsd;
report(
  "future high, yusd-collapse on Hightide gives 10380 / 15000 (spec §4.3)",
  htHigh && Math.abs(htHigh.v - 10380) <= 0.01 && Math.abs(htHigh.high - 15000) <= 0.01
    ? []
    : [`lossUsd ${htHigh?.v} / ${htHigh?.high}`],
);
report(
  "breakeven/yusd-collapse.json = engine (1e-4)",
  diff(breakeven, demo(join("breakeven", "yusd-collapse.json")), 1e-4, () => false),
);
for (const preset of presets) {
  const result = runStress(snapshot, preset.request);
  const shape = StressResultSchema.safeParse(result);
  const problems = [
    ...(shape.success ? [] : shape.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)),
    ...checkStressResult(snapshot, result),
    ...diff(result, demo(join("stress", `${preset.id}.json`)), 0.01, (path) => path.endsWith(".formula")),
  ];
  report(`stress/${preset.id}.json`, problems);
}

const yusd = runStress(snapshot, demo("presets.yusd-collapse.request.json"));
report(
  "yusd-collapse request gives 5536.00 / 8000.00",
  yusd.totalLossUsd.v === 5536 && yusd.totalLossUsd.high === 8000
    ? []
    : [`totalLossUsd ${yusd.totalLossUsd.v} / ${yusd.totalLossUsd.high}`],
);

if (failures.length > 0) {
  console.error(`fixtures:check: ${failures.length} failed`);
  process.exit(1);
}
console.log("fixtures:check: ok");
