import type { Shock, StressPreset, StressRequest } from "@lookthrough/schema";
import { requestKey, shockTarget } from "../data/match.ts";

/**
 * A preset is usable only if every node it shocks exists in the loaded snapshot. Live presets are built from
 * the snapshot's own ids; this guards against a preset list from another snapshot (never assume demo ids).
 */
export function usablePresets(presets: StressPreset[], hasNode: (id: string) => boolean): StressPreset[] {
  return presets.filter((p) => p.request.shocks.every((s) => hasNode(shockTarget(s))));
}

/** The request the UI sends: the preset as served, re-pointed at the snapshot on screen, with the live knobs. */
export function requestFor(preset: StressPreset, snapshotId: string, shocks: Shock[]): StressRequest {
  return { ...preset.request, snapshotId, shocks };
}

/** Same scenario = same set of shock types and targets (knob values may differ). */
export function sameScenario(a: Pick<StressRequest, "shocks">, b: Pick<StressRequest, "shocks">): boolean {
  return requestKey(a as StressRequest) === requestKey(b as StressRequest);
}

const ORACLE: Record<string, string> = { auto: "a", true: "t", false: "f" };
const ORACLE_BACK: Record<string, "auto" | boolean> = { a: "auto", t: true, f: false };

const num = (x: number) => String(Math.round(x * 10000) / 10000);

/** Knob values in URL form, one `~`-separated item per shock, e.g. `0.5:f~0.9`. */
export function encodeKnobs(shocks: Shock[]): string {
  return shocks
    .map((s) => {
      switch (s.type) {
        case "asset_price":
          return `${num(s.dropPct)}:${ORACLE[String(s.oracleFollows)]}`;
        case "asset_default":
          return num(s.recovery);
        case "venue_failure":
          return num(s.lossPct);
        default:
          return "-";
      }
    })
    .join("~");
}

const unit = (raw: string | undefined): number | null => {
  if (raw === undefined || raw === "") return null;
  const x = Number(raw);
  return Number.isFinite(x) && x >= 0 && x <= 1 ? x : null;
};

/** Applies URL knobs to a preset's shocks; anything malformed keeps the preset value. */
export function applyKnobs(shocks: Shock[], encoded: string | null): Shock[] {
  if (!encoded) return shocks.map((s) => ({ ...s }));
  const parts = encoded.split("~");
  if (parts.length !== shocks.length) return shocks.map((s) => ({ ...s }));
  return shocks.map((s, i) => {
    const part = parts[i] ?? "";
    switch (s.type) {
      case "asset_price": {
        const [drop, oracle] = part.split(":");
        const oracleFollows = oracle !== undefined && oracle in ORACLE_BACK ? ORACLE_BACK[oracle] : undefined;
        return { ...s, dropPct: unit(drop) ?? s.dropPct, oracleFollows: oracleFollows ?? s.oracleFollows };
      }
      case "asset_default":
        return { ...s, recovery: unit(part) ?? s.recovery };
      case "venue_failure":
        return { ...s, lossPct: unit(part) ?? s.lossPct };
      default:
        return { ...s };
    }
  });
}

/** Slider readout with the precision the engine ran with: 12.5% stays 12.5%, never `−0%`. */
export function pctText(x: number): string {
  const p = Math.round(x * 1000) / 10;
  return Number.isInteger(p) ? `${p}` : p.toFixed(1);
}
