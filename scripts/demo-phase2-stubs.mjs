#!/usr/bin/env node
// Stage 0 of phase 2 (docs/phase2-spec.md §11.1, §10.1): writes the control versions of the new demo fixtures
// from fixtures/demo/inputs.json with the phase-1 engine — history/day-{1..7}.json, future/{v,high}.json,
// future/diff-high.json and breakeven/yusd-collapse.json. The projection, the diff and the break-even search here
// are the hand calculations of spec §3.3 and §4.3, not the engine's: once core/{future,diff,breakeven}.ts exist,
// `fixtures-check --write` (stream engine, E7) regenerates these files and a difference is settled by the spec's formulas.
// It also writes fixtures/incidents/_example/ — a synthetic replay dataset built from the demo Hightide vault, so the
// Replay page (stream web, W5) has data before the real dataset is recorded. Its numbers mean nothing.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSnapshot, runStress } from "../packages/core/src/index.ts";
import {
  BreakEvenRequestSchema,
  BreakEvenResultSchema,
  CollectInputsSchema,
  checkSnapshotInvariants,
  ReplayDatasetSchema,
  SnapshotDiffSchema,
  SnapshotSchema,
} from "../packages/schema/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEMO = join(root, "fixtures", "demo");
const read = (file) => JSON.parse(readFileSync(join(DEMO, file), "utf8"));
const write = (file, value) => {
  mkdirSync(dirname(join(DEMO, file)), { recursive: true });
  writeFileSync(join(DEMO, file), `${JSON.stringify(value, null, 2)}\n`);
};
const check = (name, snapshot) => {
  const errors = checkSnapshotInvariants(SnapshotSchema.parse(snapshot));
  if (errors.length > 0) throw new Error(`${name}: ${errors.join("; ")}`);
  return snapshot;
};

const base = CollectInputsSchema.parse(read("inputs.json"));
const registry = base.registry ?? { assets: [], oracles: [], curators: [] };
const now = buildSnapshot(base, registry, base.collectedAt);
const DAY = 86_400_000;
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const hightide = "0x2222222222222222222222222222222222222222";
const yusdMarket = "0xb1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1";
const setNum = (inputs, num, value) => {
  num.v = value;
  const fact = inputs.facts[num.f];
  if (fact) fact.value = value;
};

// ── history: 7 daily snapshots ending at inputs.json (spec §10.1) ─────────────────────────────────────────────
// Share prices (Aave: the balance) grow at the stated rate; $2,000 enters Steakhouse on day 4; the Hightide pending
// cap change appears on day 6.
const DEPOSIT_DAY = 4;
const PENDING_DAY = 6;
const historyInputs = (day) => {
  const inputs = structuredClone(base);
  const back = 7 - day;
  const asOf = new Date(Date.parse(base.collectedAt) - back * DAY).toISOString().replace(".000Z", "Z");
  inputs.collectedAt = asOf;
  for (const fact of Object.values(inputs.facts)) fact.asOf = asOf;
  inputs.blocks = { 1: base.blocks["1"] - 7200 * back, 8453: base.blocks["8453"] - 43_200 * back };
  for (const p of inputs.positions) {
    const rate = p.apy.stated?.v ?? 0;
    const growth = (1 + rate) ** (-back / 365);
    if (p.sharePrice?.v != null) {
      const price = round(p.sharePrice.v * growth, 9);
      let shares = p.balanceToken.v ?? 0;
      if (p.id === "steakhouse-usdc" && day < DEPOSIT_DAY) {
        const priceAtDeposit = (p.sharePrice.v ?? 0) * (1 + rate) ** (-(7 - DEPOSIT_DAY) / 365);
        shares = round(shares - 2000 / priceAtDeposit, 6);
      }
      setNum(inputs, p.sharePrice, price);
      setNum(inputs, p.balanceToken, shares);
      setNum(inputs, p.valueUsd, round(shares * price, 2));
    } else if (p.protocol === "aave-v3") {
      const value = round((p.valueUsd.v ?? 0) * growth, 2);
      setNum(inputs, p.balanceToken, value);
      setNum(inputs, p.valueUsd, value);
    }
  }
  if (day < PENDING_DAY) {
    const venue = inputs.venues.find((v) => v.address === hightide);
    for (const pc of venue.pending) {
      delete inputs.facts[pc.f];
      if (pc.effect?.kind === "supply-cap") {
        delete inputs.facts[pc.effect.fromUsd.f];
        delete inputs.facts[pc.effect.toUsd.f];
      }
    }
    venue.pending = [];
  }
  return CollectInputsSchema.parse(inputs);
};

let previous;
for (let day = 1; day <= 7; day++) {
  const inputs = historyInputs(day);
  const snapshot = buildSnapshot(inputs, registry, inputs.collectedAt, previous ? { previous } : undefined);
  snapshot.id = `demo-day-${day}`;
  write(`history/day-${day}.json`, check(`history/day-${day}`, snapshot));
  previous = snapshot;
}

// ── future: the Hightide yUSD-demo cap 40M → 60M applied (spec §4.3) ──────────────────────────────────────────
const UNTIL = "2026-12-04T12:00:00Z";
const pendingFact = base.venues.find((v) => v.address === hightide).pending[0].f;
const projectedId = `${now.id}~future-${UNTIL.replace(/:/g, "")}`;
const project = (variant) => {
  const inputs = structuredClone(base);
  if (variant === "high") {
    // yUSD fills to min(60M cap, 80M TVL) = 60M: 8M from idle, 20M pro-rata from sUSDS and wstETH (24:16)
    const venue = inputs.venues.find((v) => v.address === hightide);
    const target = { [yusdMarket]: 60e6, "0xb2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2": 12e6 };
    target["0xb3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3b3"] = 8e6;
    for (const a of venue.allocations) setNum(inputs, a.allocationUsd, a.market ? target[a.market] : 0);
  }
  const snapshot = buildSnapshot(inputs, registry, inputs.collectedAt);
  snapshot.id = `${projectedId}-${variant}`;
  snapshot.projected = {
    baseId: now.id,
    until: UNTIL,
    variant,
    applied: [pendingFact],
    notApplied: [],
    assumptions: ["future-market-supply-unchanged", "allocator-discretion"],
  };
  return check(`future/${variant}`, snapshot);
};
const futureV = project("v");
const futureHigh = project("high");
write("future/v.json", futureV);
write("future/high.json", futureHigh);

const nodeLabel = (s, id) => s.graph.nodes.find((n) => n.id === id)?.label ?? id;
const byDelta = (a, b) =>
  Math.abs(b.deltaUsd ?? 0) - Math.abs(a.deltaUsd ?? 0) || (a.nodeId ?? "").localeCompare(b.nodeId ?? "");
function diff(a, b, minUsd = 1, minShare = 0.005) {
  const exposure = [];
  for (const axisB of b.exposure) {
    const axisA = a.exposure.find((x) => x.axis === axisB.axis);
    const rowsA = new Map(axisA.rows.map((r) => [r.nodeId, r]));
    const rowsB = new Map(axisB.rows.map((r) => [r.nodeId, r]));
    for (const id of new Set([...rowsA.keys(), ...rowsB.keys()])) {
      const ra = rowsA.get(id);
      const rb = rowsB.get(id);
      const fromUsd = ra?.usd.v ?? null;
      const toUsd = rb?.usd.v ?? null;
      const fromShare = ra?.shareOfPortfolio.v ?? null;
      const toShare = rb?.shareOfPortfolio.v ?? null;
      const deltaUsd = round((toUsd ?? 0) - (fromUsd ?? 0), 6);
      const deltaShare = round((toShare ?? 0) - (fromShare ?? 0), 9);
      const change = !ra ? "added" : !rb ? "removed" : "changed";
      if (change === "changed" && (Math.abs(deltaUsd) < minUsd || Math.abs(deltaShare) < minShare)) continue;
      const label = nodeLabel(rb ? b : a, id);
      exposure.push({
        axis: axisB.axis,
        nodeId: id,
        label,
        change,
        fromUsd,
        toUsd,
        deltaUsd,
        fromShare,
        toShare,
        deltaShare,
      });
    }
  }
  exposure.sort(byDelta);
  const key = (s) => `${s.code}|${s.nodeId ?? ""}`;
  const sigA = new Map(a.status.signals.map((s) => [key(s), s]));
  const sigB = new Map(b.status.signals.map((s) => [key(s), s]));
  const signals = [];
  for (const k of new Set([...sigA.keys(), ...sigB.keys()])) {
    const sa = sigA.get(k);
    const sb = sigB.get(k);
    const fromSeverity = sa?.severity ?? null;
    const toSeverity = sb?.severity ?? null;
    if (sa && sb && fromSeverity === toSeverity) continue;
    const change = !sa ? "appeared" : !sb ? "resolved" : "severity-changed";
    const s = sb ?? sa;
    signals.push({ change, code: s.code, nodeId: s.nodeId, title: s.title ?? s.text, fromSeverity, toSeverity });
  }
  const nowUsd = (p) => p?.exit.steps.find((x) => x.horizon === "now")?.usd.v ?? null;
  const exit = [];
  for (const pb of b.positions) {
    const pa = a.positions.find((p) => p.id === pb.id);
    const fromUsd = nowUsd(pa);
    const toUsd = nowUsd(pb);
    if (fromUsd === toUsd) continue;
    exit.push({
      positionId: pb.id,
      fromUsd,
      toUsd,
      deltaUsd: toUsd == null || fromUsd == null ? null : toUsd - fromUsd,
    });
  }
  const va = a.totals.valueUsd.v;
  const vb = b.totals.valueUsd.v;
  return SnapshotDiffSchema.parse({
    from: { id: a.id, asOf: a.asOf },
    to: { id: b.id, asOf: b.asOf },
    totals: {
      value: { fromUsd: va, toUsd: vb, deltaUsd: vb - va, flowUsd: 0, yieldUsd: 0, priceUsd: 0 },
      unattributedUsd: 0,
      withdrawableNow: { fromUsd: a.totals.withdrawableNowUsd.v, toUsd: b.totals.withdrawableNowUsd.v },
    },
    positions: [],
    exposure,
    structure: [],
    signals,
    exit,
  });
}
write("future/diff-high.json", diff(now, futureHigh));

const stressHigh = runStress(futureHigh, { ...read("presets.json")[0].request, snapshotId: futureHigh.id });
const htHigh = stressHigh.positions.find((p) => p.positionId === "hightide-usdc").lossUsd;
console.log(`future high, yusd-collapse, hightide-usdc: ${htHigh.v} / ${htHigh.high} (spec §4.3: 10380 / 15000)`);

// ── break-even: yusd-collapse on Hightide (spec §3.1–§3.3) ────────────────────────────────────────────────────
const request = BreakEvenRequestSchema.parse({
  snapshotId: "demo",
  scenario: read("presets.json")[0].request,
  positionIds: ["hightide-usdc"],
  months: [3, 6, 12],
});
write("breakeven/yusd-collapse.request.json", request);
const rows = request.positionIds.map((positionId) => {
  const position = now.positions.find((p) => p.id === positionId);
  const value = position.valueUsd.v;
  const apy = position.apy;
  const [apyV, basis] =
    apy.realized30d?.v != null
      ? [apy.realized30d.v, "realized30d"]
      : apy.realized7d?.v != null
        ? [apy.realized7d.v, "realized7d"]
        : [apy.stated?.v ?? null, apy.stated?.v != null ? "stated" : null];
  const apyRef = base.reference?.usd[String(position.chainId)]?.v ?? null;
  const shock = request.scenario.shocks[0];
  const lossAt = (k, which) => {
    const r = runStress(now, { ...request.scenario, shocks: [{ ...shock, dropPct: k }] });
    return r.positions.find((p) => p.positionId === positionId).lossUsd[which];
  };
  const full = runStress(now, request.scenario).positions.find((p) => p.positionId === positionId).lossUsd;
  const threshold = (target, which) => {
    for (let i = 0; i <= 50; i++) {
      const k = i / 50;
      if (lossAt(k, which) < target) continue;
      if (i === 0) return 0;
      let lo = (i - 1) / 50;
      let hi = k;
      for (let j = 0; j < 20; j++) {
        const mid = (lo + hi) / 2;
        if (lossAt(mid, which) >= target) hi = mid;
        else lo = mid;
      }
      return Math.ceil(hi * 1e4) / 1e4;
    }
    return null;
  };
  const premium = apyRef == null ? null : apyV - apyRef;
  const monthly = (value * apyV) / 12;
  const lgd = { v: full.v / value, low: full.low / value, high: full.high / value };
  return {
    positionId,
    apyUsed: { v: apyV, basis },
    apyRef,
    premium,
    lgd,
    monthsOfYield: { v: full.v / monthly, low: full.low / monthly, high: full.high / monthly },
    breakEvenYears: premium > 0 ? { v: lgd.v / premium, high: lgd.high / premium } : null,
    thresholds: request.months.map((months) => {
      const v = threshold(monthly * months, "v");
      const high = threshold(monthly * months, "high");
      return { months, v, high, reason: v == null && high == null ? "never" : null };
    }),
    reason: premium > 0 ? null : "no-premium",
  };
});
const breakeven = BreakEvenResultSchema.parse({ snapshotId: "demo", rows });
write("breakeven/yusd-collapse.json", breakeven);
console.log(JSON.stringify(breakeven.rows[0], null, 0));

// ── fixtures/incidents/_example: a synthetic replay of the demo Hightide vault ────────────────────────────────
const EXAMPLE = join(root, "fixtures", "incidents", "_example");
const writeExample = (file, value) => {
  mkdirSync(EXAMPLE, { recursive: true });
  writeFileSync(join(EXAMPLE, file), `${JSON.stringify(value, null, 2)}\n`);
};
const vaultKey = `1:${hightide}`;
const rules = JSON.parse(
  readFileSync(join(root, "fixtures", "incidents", "stream-xusd-2025-11", "rules.json"), "utf8"),
);
rules.datasetId = "_example";
const frameInputs = (t, sharePrice) => {
  const inputs = structuredClone(base);
  inputs.collectedAt = t;
  for (const fact of Object.values(inputs.facts)) fact.asOf = t;
  inputs.wallets = [{ id: "replay", label: "Synthetic depositor", address: rules.depositor.address }];
  const position = inputs.positions.find((p) => p.id === "hightide-usdc");
  const shares = round(rules.depositor.depositUsd / 1.024, 6);
  position.wallet = "replay";
  setNum(inputs, position.sharePrice, sharePrice);
  setNum(inputs, position.balanceToken, shares);
  setNum(inputs, position.valueUsd, round(shares * sharePrice, 2));
  inputs.positions = [position];
  const venue = inputs.venues.find((v) => v.address === hightide);
  venue.pending = [];
  inputs.venues = [venue];
  const keys = new Set(venue.allocations.map((a) => a.market));
  inputs.markets = inputs.markets.filter((m) => keys.has(m.key));
  return CollectInputsSchema.parse(inputs);
};
const frameSpecs = [
  ["2026-11-28T12:00:00Z", 1.024],
  ["2026-11-29T12:00:00Z", 1.024],
  ["2026-11-30T12:00:00Z", 0.99],
];
let prev;
const frames = frameSpecs.map(([t, price], index) => {
  const inputs = frameInputs(t, price);
  const snapshot = buildSnapshot(inputs, registry, t, prev ? { previous: prev } : undefined);
  snapshot.id = `_example-${index}`;
  check(`_example frame ${index}`, snapshot);
  prev = snapshot;
  const request = { ...read("presets.json")[0].request, snapshotId: snapshot.id };
  return { vault: vaultKey, t, blocks: inputs.blocks, snapshot, stress: runStress(snapshot, request) };
});
const listed = new Map(rules.rules.map((r) => [r.code, r.origin]));
const firstFlags = [];
for (const origin of ["phase-1", "phase-2"]) {
  for (const f of frames) {
    const hit = f.snapshot.status.signals.find(
      (s) => listed.get(s.code) === origin && (s.severity ?? 0) >= rules.firstFlag.minSeverity,
    );
    if (hit) {
      firstFlags.push({ code: hit.code, origin, t: f.t, severity: hit.severity, vault: vaultKey });
      break;
    }
  }
}
const last = frames[frames.length - 1];
const drop = 1 - 0.99 / 1.024;
const hours = (a, b) => (Date.parse(b) - Date.parse(a)) / 3_600_000;
const phase1 = firstFlags.find((f) => f.origin === "phase-1");
const all = [...firstFlags].sort((a, b) => a.t.localeCompare(b.t))[0];
const result = {
  datasetId: "_example",
  rulesCommit: "0000000",
  frames,
  firstFlags,
  outcome: [
    {
      vault: vaultKey,
      t: last.t,
      lossShare: { v: drop, low: drop, high: drop },
      source: last.snapshot.positions[0]?.sharePrice?.f ?? "pos:hightide-usdc.sharePrice",
    },
  ],
  leadTime: [
    {
      vault: vaultKey,
      phase1Hours: phase1 ? hours(phase1.t, last.t) : null,
      allHours: all ? hours(all.t, last.t) : null,
    },
  ],
  misses: [
    {
      text: "Synthetic example: the fictional Hightide vault loses 3.3% of its share price.",
      why: "This dataset only exercises the Replay page; it is not a real incident.",
    },
  ],
};
const dataset = ReplayDatasetSchema.parse({
  manifest: {
    schemaVersion: "1.0",
    id: "_example",
    title: "Synthetic example (demo Hightide vault)",
    chains: [1],
    vaults: [
      {
        key: vaultKey,
        chainId: 1,
        address: hightide,
        label: "Hightide USDC (fictional)",
        version: "demo",
        case: "Synthetic: a share price drop on the last frame.",
      },
    ],
    window: { from: frameSpecs[0][0], to: last.t },
    cadenceHours: 24,
    dense: [],
    sources: [
      { id: "demo", kind: "other", url: "https://example.com/lookthrough-demo", note: "fixtures/demo/inputs.json" },
    ],
    rulesCommit: "0000000",
    recordedAt: null,
    licence: "CC-BY-4.0",
    synthetic: true,
  },
  rules,
  events: [
    {
      t: "2026-11-29T18:00:00Z",
      kind: "announcement",
      title: "Synthetic announcement: Hightide pauses withdrawals",
      url: "https://example.com/lookthrough-demo",
      timeVerified: true,
      vault: vaultKey,
    },
  ],
  result,
});
writeExample("manifest.json", dataset.manifest);
writeExample("rules.json", dataset.rules);
writeExample("events.json", dataset.events);
writeExample("expected.json", dataset.result);
console.log(`_example: first flags ${JSON.stringify(firstFlags.map((f) => [f.code, f.origin, f.t]))}`);
console.log("demo-phase2-stubs: wrote history/, future/, breakeven/ and fixtures/incidents/_example/");
