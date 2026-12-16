import type { ApyBasis, Num, Position, Snapshot } from "@lookthrough/schema";

/** The organic rate of a position (spec §3.1): realised 30 days, else 7 days, else stated. */
export function organicApy(p: Position): { num: Num; basis: ApyBasis } | null {
  if (p.apy.realized30d?.v != null) return { num: p.apy.realized30d, basis: "realized30d" };
  if (p.apy.realized7d?.v != null) return { num: p.apy.realized7d, basis: "realized7d" };
  if (p.apy.stated?.v != null) return { num: p.apy.stated, basis: "stated" };
  return null;
}

export const BASIS_LABEL: Record<ApyBasis, string> = {
  realized30d: "realised over 30 days",
  realized7d: "realised over 7 days",
  stated: "stated",
};

/**
 * What the portfolio earns in a month: Σ value × organic APY ÷ 12 over positions whose rate is known. Positions that
 * earn nothing by design (`apy.kind: "none"`) add zero; positions with an unknown rate are left out and counted.
 */
export function monthlyYield(s: Snapshot): { usd: number; unknown: number } | null {
  let usd = 0;
  let unknown = 0;
  let any = false;
  for (const p of s.positions) {
    const v = p.valueUsd.v;
    if (v === null || v < 1) continue;
    if (p.apy.kind === "none") continue;
    const a = organicApy(p);
    if (!a || a.num.v === null) {
      unknown++;
      continue;
    }
    any = true;
    usd += (v * a.num.v) / 12;
  }
  return any && usd > 0 ? { usd, unknown } : null;
}

/** "28 months", "1.4 months", "less than a month" */
export function monthsText(m: number): string {
  if (m < 0.95) return m < 0.1 ? "less than a tenth of a month" : `${m.toFixed(1)} months`;
  if (m < 10) return `${m.toFixed(1).replace(/\.0$/, "")} month${m >= 0.95 && m < 1.05 ? "" : "s"}`;
  return `${Math.round(m)} months`;
}
