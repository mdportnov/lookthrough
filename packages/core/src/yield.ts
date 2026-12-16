// A8 realised yield (docs/phase2-spec.md §2). Pure: the past share prices come in through the inputs.
import type { CollectInputs, Num, Position, PositionApy, PositionInput, YieldKind } from "@lookthrough/schema";
import { FactStore, round12 } from "./facts.ts";

export const SECONDS_PER_YEAR = 31_536_000;
/** A window shorter than this share of its nominal length gives null (`window-too-short`). */
export const MIN_WINDOW_SHARE = 0.8;
export const REALIZED_WINDOWS = { "7d": 7 * 86_400, "30d": 30 * 86_400 } as const;
export type RealizedWindow = keyof typeof REALIZED_WINDOWS;

export type RealizedApy = { v: number | null; reason: "window-too-short" | "no-price" | null };

/** APY_Δ = (P1 / P0)^(SECONDS_PER_YEAR / Δ) − 1, with Δ the actual seconds between the two prices. */
export function realizedApy(p0: number, p1: number, deltaSeconds: number, window: RealizedWindow): RealizedApy {
  if (!Number.isFinite(p0) || !Number.isFinite(p1) || p0 <= 0 || p1 <= 0) return { v: null, reason: "no-price" };
  if (!Number.isFinite(deltaSeconds) || deltaSeconds < MIN_WINDOW_SHARE * REALIZED_WINDOWS[window]) {
    return { v: null, reason: "window-too-short" };
  }
  const v = (p1 / p0) ** (SECONDS_PER_YEAR / deltaSeconds) - 1;
  return Number.isFinite(v) ? { v: round12(v), reason: null } : { v: null, reason: "no-price" };
}

/** Organic yield of a position: realised 30d, else realised 7d (spec §2.1). */
export function organicApy(apy: PositionApy): { v: number; basis: "realized30d" | "realized7d"; f: string } | null {
  if (apy.realized30d?.v != null) return { v: apy.realized30d.v, basis: "realized30d", f: apy.realized30d.f };
  if (apy.realized7d?.v != null) return { v: apy.realized7d.v, basis: "realized7d", f: apy.realized7d.f };
  return null;
}

/** `none` only for a plain token that earns nothing; a yield source known → `yield`; else `unknown`. */
export function yieldKind(p: Pick<PositionInput, "protocol" | "apy">): YieldKind {
  const a = p.apy;
  if (a.stated?.v != null || a.realized30d?.v != null || a.realized7d?.v != null) return "yield";
  if (a.kind) return a.kind;
  return p.protocol === "erc20" ? "none" : "unknown";
}

/**
 * Fills Position.apy.realized*, kind and withRewards (C-27). `withRewards = organic + reward` only when both are
 * known; its fact is derived in `store` (a fresh store over `inputs.facts` when none is given).
 */
export function applyYield(positions: Position[], inputs: CollectInputs, store?: FactStore): Position[] {
  const facts = store ?? new FactStore(inputs.collectedAt, inputs.synthetic, inputs.facts);
  return positions.map((p) => {
    const a = p.apy;
    const organic = organicApy(a);
    let withRewards: Num | null = null;
    if (organic && a.reward?.v != null) {
      withRewards = facts.derive(
        `pos:${p.id}.apy.withRewards`,
        organic.v + a.reward.v,
        "ratio",
        `withRewards = ${organic.basis} + reward`,
        [organic.f, a.reward.f],
      );
    }
    const apy: PositionApy = {
      stated: a.stated,
      base: a.base,
      reward: a.reward,
      realized7d: a.realized7d ?? null,
      realized30d: a.realized30d ?? null,
      realizedSource: a.realizedSource ?? null,
      kind: yieldKind(p),
      withRewards,
    };
    return { ...p, apy };
  });
}
