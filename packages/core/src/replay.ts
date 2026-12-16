// A9 incident replay (docs/phase2-spec.md §6, C-37). Frames → buildSnapshot (each against the previous frame of the
// same vault) → live signals + replay-only rules → the pre-registered scenario → first flags, outcome, lead time,
// misses. Uses only public core functions (buildSnapshot, runStress, suggestPresets) and stays pure (no I/O).
import type {
  Registry,
  ReplayFrame,
  ReplayManifest,
  ReplayResult,
  ReplayRules,
  ReplayView,
  Signal,
  Snapshot,
  StressResult,
} from "@lookthrough/schema";
import { buildSnapshot } from "./graph.ts";
import { cmp } from "./labels.ts";
import { suggestPresets } from "./presets.ts";
import { replayRuleSignals } from "./replay-rules.ts";
import { runStress } from "./stress.ts";

export type ReplayMiss = ReplayResult["misses"][number];

export type ReplayInput = {
  manifest: ReplayManifest;
  /** registry "as of t0" (the dataset's registry.json) */
  registry: Registry;
  frames: ReplayFrame[];
  /** dataset-authored misses (misses.json), each with its source; computed misses are appended after them */
  misses?: ReplayMiss[];
};

const CATEGORY_RANK: Record<string, number> = { risk: 0, data: 1, coverage: 2 };
const HOUR_MS = 3_600_000;
const pct = (x: number) => `${Number((x * 100).toFixed(2))}%`;

/** Same order as the engine's signals: category, severity desc, usd desc, code, nodeId. */
const bySignalOrder = (a: Signal, b: Signal) =>
  (CATEGORY_RANK[a.category ?? "risk"] ?? 0) - (CATEGORY_RANK[b.category ?? "risk"] ?? 0) ||
  (b.severity ?? 0) - (a.severity ?? 0) ||
  (b.usd ?? 0) - (a.usd ?? 0) ||
  cmp(a.code, b.code) ||
  cmp(a.nodeId ?? "", b.nodeId ?? "");

/** Adds the replay-only signals to a frame snapshot; status level and counts follow the engine's rule (C-22). */
function withReplaySignals(snapshot: Snapshot, extra: Signal[]): Snapshot {
  if (extra.length === 0) return snapshot;
  const signals = [...snapshot.status.signals, ...extra].sort(bySignalOrder);
  const risk = signals.filter((x) => x.category === "risk");
  const level = risk.some((x) => (x.severity ?? 0) >= 4)
    ? "alarm"
    : risk.some((x) => (x.severity ?? 0) >= 2)
      ? "attention"
      : "ok";
  const counts = { risk: 0, coverage: 0, data: 0 };
  for (const x of signals) counts[x.category ?? "risk"] += 1;
  return { ...snapshot, status: { level, signals, counts } };
}

type Run = {
  frame: ReplayFrame;
  snapshot: Snapshot;
  stress: StressResult | null;
  target: string | null;
};

/** The pre-registered scenario: the engine's own preset of the rule's family, with the rule's shock parameters. */
function scenario(snapshot: Snapshot, rules: ReplayRules): { stress: StressResult | null; target: string | null } {
  const preset = suggestPresets(snapshot).find((p) => p.family === rules.scenario.family);
  if (!preset) return { stress: null, target: null };
  const { dropPct, oracleFollows } = rules.scenario.shock;
  const shocks = preset.request.shocks.map((s) => (s.type === "asset_price" ? { ...s, dropPct, oracleFollows } : s));
  return {
    stress: runStress(snapshot, { ...preset.request, shocks }),
    target: (preset.targets ?? []).map((t) => t.label).join(", ") || null,
  };
}

/** Frames → snapshots, signals, scenario → first flags, outcome, lead time, misses. Deterministic. */
export function runReplay(input: ReplayInput, rules: ReplayRules): ReplayResult {
  const { manifest } = input;
  const origin = new Map(rules.rules.map((r) => [r.code, r.origin]));
  const runs = new Map<string, Run[]>();
  for (const vault of manifest.vaults) {
    const frames = input.frames.filter((f) => f.vault === vault.key).sort((a, b) => cmp(a.t, b.t) || a.index - b.index);
    let previous: Snapshot | null = null;
    const list: Run[] = [];
    for (const frame of frames) {
      const built = buildSnapshot(frame.inputs, input.registry, frame.t, { previous });
      const base: Snapshot = { ...built, id: `${manifest.id}-${String(frame.index).padStart(3, "0")}` };
      const snapshot = withReplaySignals(base, replayRuleSignals(frame.inputs, base, rules));
      const { stress, target } = scenario(snapshot, rules);
      list.push({ frame, snapshot, stress, target });
      previous = snapshot;
    }
    runs.set(vault.key, list);
  }

  // first flags: per vault and listed code, the first frame with a signal of that code at ≥ minSeverity
  const firstFlags: ReplayResult["firstFlags"] = [];
  for (const vault of manifest.vaults) {
    for (const rule of rules.rules) {
      for (const run of runs.get(vault.key) ?? []) {
        const hits = run.snapshot.status.signals.filter(
          (s) => s.code === rule.code && (s.severity ?? 0) >= rules.firstFlag.minSeverity,
        );
        if (hits.length === 0) continue;
        const severity = Math.max(
          ...hits.map((s) => s.severity ?? 0),
        ) as ReplayResult["firstFlags"][number]["severity"];
        firstFlags.push({ code: rule.code, origin: rule.origin, t: run.frame.t, severity, vault: vault.key });
        break;
      }
    }
  }
  firstFlags.sort((a, b) => cmp(a.vault, b.vault) || cmp(a.t, b.t) || cmp(a.code, b.code));

  // outcome: lostAssets / totalAssets where the vault reports it (v1.1), else the largest share-price fall
  const outcome: ReplayResult["outcome"] = [];
  for (const vault of manifest.vaults) {
    const list = runs.get(vault.key) ?? [];
    const lost = list
      .map((r) => {
        const v = r.frame.inputs.venues.find((x) => x.chainId === vault.chainId && x.address === vault.address);
        const l = v?.lostAssetsUsd;
        const tvl = v?.tvlUsd.v ?? null;
        return l && l.v !== null && l.v > 0 && tvl !== null && tvl > 0 ? { run: r, share: l.v / tvl, f: l.f } : null;
      })
      .filter((x): x is { run: Run; share: number; f: string } => x !== null);
    const first = lost[0];
    const last = lost.at(-1);
    if (first && last) {
      outcome.push({
        vault: vault.key,
        t: first.run.frame.t,
        lossShare: {
          v: last.share,
          low: Math.min(first.share, last.share),
          high: Math.max(first.share, last.share),
        },
        source: last.f,
      });
      continue;
    }
    let worst: { run: Run; drop: number; f: string } | null = null;
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]?.snapshot.positions[0]?.sharePrice?.v;
      const cur = list[i]?.snapshot.positions[0]?.sharePrice;
      if (prev == null || prev <= 0 || cur?.v == null) continue;
      const drop = 1 - cur.v / prev;
      if (drop > 0 && (!worst || drop > worst.drop)) worst = { run: list[i] as Run, drop, f: cur.f };
    }
    if (worst) {
      outcome.push({
        vault: vault.key,
        t: worst.run.frame.t,
        lossShare: { v: worst.drop, low: worst.drop, high: worst.drop },
        source: worst.f,
      });
    }
  }

  const leadTime: ReplayResult["leadTime"] = manifest.vaults.map((vault) => {
    const o = outcome.find((x) => x.vault === vault.key);
    const hours = (only: "phase-1" | null) => {
      if (!o) return null;
      const ts = firstFlags
        .filter((f) => f.vault === vault.key && (only === null || f.origin === only) && f.t <= o.t)
        .map((f) => Date.parse(f.t));
      return ts.length === 0 ? null : (Date.parse(o.t) - Math.min(...ts)) / HOUR_MS;
    };
    return { vault: vault.key, phase1Hours: hours("phase-1"), allHours: hours(null) };
  });

  const misses = [...(input.misses ?? []), ...computedMisses(input, rules, runs, firstFlags, outcome, origin)];

  return {
    datasetId: manifest.id,
    rulesCommit: manifest.rulesCommit ?? rules.phase1Commit,
    frames: manifest.vaults.flatMap((vault) =>
      (runs.get(vault.key) ?? []).map((r) => ({
        vault: vault.key,
        t: r.frame.t,
        blocks: r.frame.blocks,
        snapshot: r.snapshot,
        stress: r.stress,
      })),
    ),
    firstFlags,
    outcome,
    leadTime,
    misses,
  };
}

/** Misses the run itself can show: rules that stayed silent before the loss, and what the flags and the scenario did not say. */
function computedMisses(
  input: ReplayInput,
  rules: ReplayRules,
  runs: Map<string, Run[]>,
  firstFlags: ReplayResult["firstFlags"],
  outcome: ReplayResult["outcome"],
  origin: Map<string, string>,
): ReplayMiss[] {
  const out: ReplayMiss[] = [];
  const regOracles = new Set(input.registry.oracles.map((o) => `${o.chainId}:${o.address}`));
  for (const vault of input.manifest.vaults) {
    const o = outcome.find((x) => x.vault === vault.key);
    const all = runs.get(vault.key) ?? [];
    const before = o ? all.filter((r) => r.frame.t <= o.t) : all;
    const when = o ? `before the loss (${o.t})` : "in the window";
    for (const rule of rules.rules) {
      const fired = firstFlags.some((f) => f.vault === vault.key && f.code === rule.code && (!o || f.t <= o.t));
      if (fired) continue;
      out.push({
        text: `${rule.code} (${origin.get(rule.code)}) did not flag ${vault.label} ${when}.`,
        why: silentWhy(rule.code, vault, before, regOracles, rules),
      });
    }
    const first = all[0];
    if (first) {
      const unknown = first.snapshot.status.signals.filter(
        (s) => s.code === "unknown-backing" && (s.severity ?? 0) >= rules.firstFlag.minSeverity,
      );
      if (unknown.length > 0) {
        const share = unknown.reduce((a, s) => a + (s.share ?? 0), 0);
        out.push({
          text: `On the first frame unknown-backing already flagged ${unknown.length} collateral asset${unknown.length === 1 ? "" : "s"} of ${vault.label} at severity ${rules.firstFlag.minSeverity} or more (${pct(share)} of the position together).`,
          why: "The rule fires for every collateral without a registry record at t0. It says the backing is unknown; it does not say which of these assets is fragile, so this first flag does not single out the asset that failed.",
        });
      }
    }
    const lastBefore = o ? [...all].reverse().find((r) => r.frame.t < o.t) : undefined;
    if (o && lastBefore) {
      const s = lastBefore.stress;
      out.push({
        text: s
          ? `On the last frame before the loss (${lastBefore.frame.t}) the pre-registered scenario shocked ${lastBefore.target ?? "no asset"} and estimated a loss of ${pct(s.totalLossShare.v)} of the deposit (range ${pct(s.totalLossShare.low)}–${pct(s.totalLossShare.high)}); the actual loss was ${pct(o.lossShare.v)}.`
          : `On the last frame before the loss (${lastBefore.frame.t}) no collateral qualified for the pre-registered scenario, so there is no stressed estimate; the actual loss was ${pct(o.lossShare.v)}.`,
        why: "The scenario shocks the largest weak collateral by its share of the portfolio (C-25 weak-collateral-break). It does not know which collateral will fail, and a price fall in one market is not the mechanism by which every loss arrives.",
      });
    }
  }
  return out;
}

function silentWhy(
  code: string,
  vault: ReplayManifest["vaults"][number],
  frames: Run[],
  regOracles: Set<string>,
  rules: ReplayRules,
): string {
  const lent = new Map<string, string>();
  for (const r of frames) {
    for (const m of r.frame.inputs.markets) {
      const v = r.frame.inputs.venues[0];
      if (v?.allocations.some((a) => a.market === m.key && (a.allocationUsd.v ?? 0) > 0)) {
        lent.set(`${m.chainId}:${m.oracleAddress}`, m.key);
      }
    }
  }
  switch (code) {
    case "nav-oracle-market":
    case "fixed-oracle-market": {
      const unknown = [...lent.keys()].filter((k) => !regOracles.has(k)).length;
      return `The registry as of t0 has no record for ${unknown} of the ${lent.size} market oracles ${vault.label} lent through, so their kind is unknown and the rule cannot fire on them.`;
    }
    case "low-exit": {
      const shares = frames
        .map((r) => r.snapshot.positions[0]?.exit.steps.find((s) => s.horizon === "now")?.share.v)
        .filter((x): x is number => typeof x === "number");
      return shares.length === 0
        ? "Withdrawable now was unknown on every frame."
        : `Withdrawable now never fell under ${pct(rules.rules.find((r) => r.code === code)?.thresholds.watchShare ?? 0.5)} of the position: the lowest was ${pct(Math.min(...shares))}. The vault kept enough liquidity in other markets for a $${rules.depositor.depositUsd.toLocaleString("en-US")} position.`;
    }
    case "share-price-drop": {
      const prices = frames
        .map((r) => r.snapshot.positions[0]?.sharePrice?.v)
        .filter((x): x is number => typeof x === "number");
      const a = prices[0];
      const b = prices.at(-1);
      return a !== undefined && b !== undefined
        ? `The share price did not fall on any frame: it went from ${a.toFixed(6)} to ${b.toFixed(6)}. The loss is not in the share price.`
        : "The share price was unknown.";
    }
    case "oracle-market-divergence": {
      let withPrice = 0;
      const keys = new Set<string>();
      for (const r of frames) {
        for (const m of r.frame.inputs.markets) {
          const k = `${m.chainId}:${m.collateralAssetAddress}`;
          if (keys.has(k)) continue;
          keys.add(k);
          if (r.frame.inputs.marketPrices?.[k]) withPrice += 1;
        }
      }
      return `No allocated collateral had its oracle and market prices further apart than the threshold. ${withPrice} of ${keys.size} collateral assets had a market price from the second source; the others cannot be checked.`;
    }
    case "vault-lost-assets":
      return frames.some((r) => r.frame.inputs.venues.some((v) => v.lostAssetsUsd))
        ? "lostAssets stayed at or under the threshold on every frame."
        : `${vault.label} is ${vault.version}: it has no lostAssets(), a realised loss goes straight into the share price.`;
    case "unknown-backing":
      return "Every collateral had a registry record at t0.";
    default:
      return "The rule's condition was not met on any frame.";
  }
}

/** C-37a: the per-frame view of a result (view.json): what the Replay page shows, without graph and facts. */
export function replayView(result: ReplayResult, resultSha256: string): ReplayView {
  return {
    datasetId: result.datasetId,
    resultSha256,
    frames: result.frames.map((f) => {
      const p = f.snapshot.positions[0];
      const s = f.stress;
      const { low, v, high } = s?.totalLossUsd ?? { low: 0, v: 0, high: 0 };
      const EPS = 0.005;
      return {
        vault: f.vault,
        t: f.t,
        blocks: f.blocks,
        level: f.snapshot.status.level,
        signals: f.snapshot.status.signals.map((x) => ({
          code: x.code,
          ...(x.category ? { category: x.category } : {}),
          ...(x.severity !== undefined ? { severity: x.severity } : {}),
          ...(x.title ? { title: x.title } : {}),
          nodeId: x.nodeId,
        })),
        totals: { valueUsd: f.snapshot.totals.valueUsd, withdrawableNowUsd: f.snapshot.totals.withdrawableNowUsd },
        position: p ? { id: p.id, sharePrice: p.sharePrice, valueUsd: p.valueUsd } : null,
        stress: s
          ? {
              totalLossUsd: s.totalLossUsd,
              totalLossShare: s.totalLossShare,
              resultKind:
                s.resultKind ??
                (Math.abs(high - low) < EPS && Math.abs(v - low) < EPS
                  ? "point"
                  : v < EPS && high > EPS
                    ? "bound"
                    : "range"),
            }
          : null,
      };
    }),
  };
}
