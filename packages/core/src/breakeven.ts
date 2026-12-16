// A3 break-even (docs/phase2-spec.md §3). Pure: runs runStress on the given snapshot.
import type {
  ApyBasis,
  BreakEvenReason,
  BreakEvenRequest,
  BreakEvenResult,
  BreakEvenRow,
  Position,
  Range,
  Shock,
  Snapshot,
  StressRequest,
  StressResult,
} from "@lookthrough/schema";
import { round12 } from "./facts.ts";
import { runStress } from "./stress.ts";
import { organicApy } from "./yield.ts";

/** Shock-strength grid step and bisection steps of the threshold search (§3.2). */
export const THRESHOLD_GRID_STEP = 0.02;
export const THRESHOLD_BISECTION_STEPS = 20;

export type BreakEvenOptions = {
  /** config.apyRef override; otherwise snapshot.reference.usd[chainId] */
  apyRef?: number;
};

/** APY_i of §3.1: realised 30d, else realised 7d, else stated; rewards added only on request. */
export function breakEvenApy(p: Position, includeRewards = false): { v: number | null; basis: ApyBasis | null } {
  const organic = organicApy(p.apy);
  const [v, basis]: [number | null, ApyBasis | null] = organic
    ? [organic.v, organic.basis]
    : p.apy.stated?.v != null
      ? [p.apy.stated.v, "stated"]
      : [null, null];
  if (v === null) return { v, basis };
  // a stated APY already contains its reward part; a realised one does not
  const reward = includeRewards && basis !== "stated" ? (p.apy.reward?.v ?? 0) : 0;
  return { v: round12(v + reward), basis };
}

/** The shock parameter that measures strength; null for oracle_failure (no strength). */
function strengthOf(s: Shock): number | null {
  switch (s.type) {
    case "asset_price":
      return s.dropPct;
    case "asset_default":
      return 1 - s.recovery;
    case "venue_failure":
      return s.lossPct;
    case "oracle_failure":
      return null;
  }
}

/** s(k): every strength scaled by one k so the strongest shock has strength k (§3.1). */
function scaled(scenario: StressRequest, k: number): StressRequest {
  const max = Math.max(...scenario.shocks.map((s) => strengthOf(s) ?? 0));
  const at = (p: number) => (max > 0 ? Math.min(1, (k * p) / max) : 0);
  const shocks = scenario.shocks.map((s): Shock => {
    switch (s.type) {
      case "asset_price":
        return { ...s, dropPct: at(s.dropPct) };
      case "asset_default":
        return { ...s, recovery: 1 - at(1 - s.recovery) };
      case "venue_failure":
        return { ...s, lossPct: at(s.lossPct) };
      default:
        return s;
    }
  });
  return { ...scenario, shocks };
}

const ceil4 = (x: number) => Math.ceil(round12(x) * 1e4) / 1e4;

/**
 * Per position and scenario (§3): LGD, months of yield the scenario costs, how rarely it must happen for the premium
 * over the reference rate to pay for it, and the shock strength at which it costs N months of yield. Not a
 * probability. Positions without value are left out.
 */
export function breakEven(snapshot: Snapshot, request: BreakEvenRequest, opts: BreakEvenOptions = {}): BreakEvenResult {
  const scenario: StressRequest = { ...request.scenario, snapshotId: snapshot.id };
  const full = runStress(snapshot, scenario);
  const thresholdable = scenario.shocks.every((s) => strengthOf(s) !== null);
  const months = [...new Set(request.months)];

  const runs = new Map<number, StressResult>();
  const at = (k: number): StressResult => {
    const key = round12(k);
    let r = runs.get(key);
    if (!r) {
      r = runStress(snapshot, scaled(scenario, key));
      runs.set(key, r);
    }
    return r;
  };
  const gridSteps = Math.round(1 / THRESHOLD_GRID_STEP);
  const lossOf = (r: StressResult, id: string) => r.positions.find((p) => p.positionId === id)?.lossUsd;

  /** min k ∈ [0,1] with loss(k) ≥ target, on the grid then bisected inside the cell (§3.2); null = never. */
  const threshold = (id: string, target: number, which: "v" | "high"): number | null => {
    const loss = (k: number) => lossOf(at(k), id)?.[which] ?? 0;
    for (let i = 0; i <= gridSteps; i++) {
      const k = Math.min(1, i * THRESHOLD_GRID_STEP);
      if (loss(k) < target) continue;
      if (i === 0) return 0;
      let lo = (i - 1) * THRESHOLD_GRID_STEP;
      let hi = k;
      for (let j = 0; j < THRESHOLD_BISECTION_STEPS; j++) {
        const mid = (lo + hi) / 2;
        if (loss(mid) >= target) hi = mid;
        else lo = mid;
      }
      return ceil4(hi);
    }
    return null;
  };

  const wanted = request.positionIds ? new Set(request.positionIds) : null;
  const rows: BreakEvenRow[] = [];
  for (const p of snapshot.positions) {
    if (wanted && !wanted.has(p.id)) continue;
    const value = p.valueUsd.v;
    if (value === null || value <= 0) continue;
    const stress = full.positions.find((x) => x.positionId === p.id);
    const loss = stress?.lossUsd ?? { v: 0, low: 0, high: 0 };
    const lgd: Range = { v: round12(loss.v / value), low: round12(loss.low / value), high: round12(loss.high / value) };
    const apy = breakEvenApy(p, request.includeRewards);
    const apyRef = opts.apyRef ?? snapshot.reference?.usd[String(p.chainId)]?.v ?? null;
    const premium = apy.v !== null && apyRef !== null ? round12(apy.v - apyRef) : null;
    const row: BreakEvenRow = {
      positionId: p.id,
      apyUsed: apy,
      apyRef,
      premium,
      lgd,
      monthsOfYield: null,
      breakEvenYears: null,
      thresholds: [],
      reason: null,
    };
    const empty = (reason: BreakEvenReason) =>
      months.map((n) => ({ months: n, v: null, high: null, reason }) as BreakEvenRow["thresholds"][number]);

    if (loss.high <= 0 && (stress?.exposedNotModelledUsd ?? 0) > 0) {
      rows.push({ ...row, apyUsed: apy, premium, thresholds: empty("not-modelled"), reason: "not-modelled" });
      continue;
    }
    if (apy.v === null || apy.v <= 0) {
      const reason: BreakEvenReason = apy.v !== null && premium !== null && premium <= 0 ? "no-premium" : "no-yield";
      rows.push({ ...row, thresholds: empty("no-yield"), reason });
      continue;
    }
    const monthly = (value * apy.v) / 12;
    row.monthsOfYield = {
      v: round12(loss.v / monthly),
      low: round12(loss.low / monthly),
      high: round12(loss.high / monthly),
    };
    if (premium !== null && premium > 0 && lgd.high > 0) {
      row.breakEvenYears = { v: round12(lgd.v / premium), high: round12(lgd.high / premium) };
    }
    row.reason = lgd.high <= 0 ? "no-loss" : premium !== null && premium <= 0 ? "no-premium" : null;
    if (thresholdable) {
      row.thresholds = months.map((n) => {
        const target = monthly * n;
        const v = threshold(p.id, target, "v");
        const high = threshold(p.id, target, "high");
        return { months: n, v, high, reason: v === null && high === null ? "never" : null };
      });
    }
    rows.push(row);
  }
  return { snapshotId: snapshot.id, rows };
}
