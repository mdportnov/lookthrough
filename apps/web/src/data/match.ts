import type { Shock, StressPreset, StressRequest } from "@lookthrough/schema";
import { DEFAULT_STRESS_ASSUMPTIONS } from "@lookthrough/schema";

export function shockTarget(shock: Shock): string {
  switch (shock.type) {
    case "asset_price":
    case "asset_default":
      return shock.assetId;
    case "oracle_failure":
      return shock.oracleId;
    case "venue_failure":
      return shock.nodeId;
  }
}

function shockKey(shock: Shock): string {
  return `${shock.type}|${shockTarget(shock)}`;
}

export function requestKey(req: StressRequest): string {
  return req.shocks.map(shockKey).sort().join("&");
}

function shockParams(shock: Shock): number[] {
  switch (shock.type) {
    case "asset_price":
      return [shock.dropPct, shock.oracleFollows === "auto" ? 0.5 : shock.oracleFollows ? 1 : 0];
    case "asset_default":
      return [shock.recovery];
    case "venue_failure":
      return [shock.lossPct];
    default:
      return [];
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function canonical(req: StressRequest): string {
  const assumptions = { ...DEFAULT_STRESS_ASSUMPTIONS, ...(req.assumptions ?? {}) };
  const shocks = [...req.shocks].sort((a, b) => shockKey(a).localeCompare(shockKey(b)));
  return stable({ shocks, assumptions });
}

function distance(a: StressRequest, b: StressRequest): number {
  const byKey = new Map(b.shocks.map((s) => [shockKey(s), shockParams(s)]));
  let d = 0;
  for (const s of a.shocks) {
    const other = byKey.get(shockKey(s)) ?? [];
    shockParams(s).forEach((p, i) => {
      d += Math.abs(p - (other[i] ?? 0));
    });
  }
  const aa = { ...DEFAULT_STRESS_ASSUMPTIONS, ...(a.assumptions ?? {}) };
  const ba = { ...DEFAULT_STRESS_ASSUMPTIONS, ...(b.assumptions ?? {}) };
  d += Math.abs(aa.liquidationEfficiency - ba.liquidationEfficiency);
  if (aa.ltvProfile !== ba.ltvProfile) d += 1;
  return d;
}

export type PresetMatch = { preset: StressPreset; exact: boolean } | null;

/** Exact preset match, else the nearest preset with the same set of shock types and targets (§9.6). */
export function matchPreset(req: StressRequest, presets: StressPreset[]): PresetMatch {
  const wanted = canonical(req);
  const exact = presets.find((p) => canonical(p.request) === wanted);
  if (exact) return { preset: exact, exact: true };
  const key = requestKey(req);
  const candidates = presets
    .filter((p) => requestKey(p.request) === key)
    .sort((a, b) => distance(req, a.request) - distance(req, b.request));
  const nearest = candidates[0];
  return nearest ? { preset: nearest, exact: false } : null;
}
