import type { ExitStep, Horizon, Num, Position, PositionInput, VenueInput } from "@lookthrough/schema";
import type { FactStore } from "./facts.ts";

export const HORIZONS: readonly Horizon[] = ["now", "24h", "7d", "30d"];
const HORIZON_SECONDS: Record<Horizon, number> = { now: 0, "24h": 86_400, "7d": 7 * 86_400, "30d": 30 * 86_400 };
type ShareFn = (horizon: Horizon, usd: Num) => Num;

const NOTES: Record<VenueInput["kind"] | "erc20", string> = {
  "aave-reserve": "Free liquidity of the reserve",
  "morpho-vault-v1": "Idle + withdraw-queue market liquidity",
  "morpho-vault-v2": "Idle + liquidity adapter",
  erc4626: "maxWithdraw",
  erc20: "Held in wallet",
};

/**
 * A4 phase 1 exit ladder (C-13): every horizon gets min(valueUsd, poolFreeUsd), mechanism `instant`.
 * Missing data → mechanism `unknown` and `usd.v = null`; a paused venue gives 0 withdrawable.
 */
export function buildExit(position: PositionInput, venue: VenueInput | null, store: FactStore): Position["exit"] {
  const prefix = `pos:${position.id}.exit`;
  const value = position.valueUsd;
  const steps: ExitStep[] = [];

  const share = (horizon: Horizon, usd: Num): Num =>
    store.derive(
      `${prefix}.${horizon}.share`,
      usd.v === null || value.v === null || value.v <= 0 ? null : Math.min(1, usd.v / value.v),
      "ratio",
      "usd / valueUsd",
      [usd.f, value.f],
    );

  if (!venue) {
    for (const horizon of HORIZONS) {
      const usd = store.derive(`${prefix}.${horizon}.usd`, value.v, "usd", "valueUsd", [value.f]);
      steps.push({
        horizon,
        usd,
        share: share(horizon, usd),
        mechanism: usd.v === null ? "unknown" : "instant",
        note: NOTES.erc20,
      });
    }
    return { steps, poolFreeUsd: null, poolTotalUsd: null, positionToFree: null, flat: flat(steps) };
  }

  const free = venue.freeUsd;
  const note = NOTES[venue.kind];
  const mechanism = venue.paused ? "instant" : (venue.exitMechanism ?? "instant");
  if (mechanism === "queue") return queueExit(position, venue, store, share, prefix);
  if (mechanism === "limit-expansion" && venue.exitLimits) return limitExit(position, venue, store, share, prefix);
  for (const horizon of HORIZONS) {
    if (venue.paused) {
      const usd = store.derive(`${prefix}.${horizon}.usd`, 0, "usd", "0 (venue paused)", [value.f]);
      steps.push({ horizon, usd, share: share(horizon, usd), mechanism: "unknown", note: "Withdrawals are paused" });
      continue;
    }
    const known = free !== null && free.v !== null && value.v !== null;
    const usd = store.derive(
      `${prefix}.${horizon}.usd`,
      known ? Math.min(value.v as number, free.v as number) : null,
      "usd",
      "min(valueUsd, poolFreeUsd)",
      free ? [value.f, free.f] : [value.f],
    );
    steps.push({
      horizon,
      usd,
      share: share(horizon, usd),
      mechanism: known ? "instant" : "unknown",
      note: known ? note : `${note}: free liquidity unknown`,
    });
  }

  const positionToFree =
    free && free.v !== null && free.v > 0 && value.v !== null
      ? store.derive(`${prefix}.positionToFree`, value.v / free.v, "ratio", "valueUsd / poolFreeUsd", [value.f, free.f])
      : null;
  return { steps, poolFreeUsd: free, poolTotalUsd: venue.tvlUsd, positionToFree, flat: flat(steps) };
}

/** C-23 (R-9): every horizon has the same value, because later horizons are not modelled yet. */
const flat = (steps: ExitStep[]) => steps.every((s) => s.usd.v === steps[0]?.usd.v);

/**
 * C-35 (T3): a request-queue vault (registry `exit: queue`, e.g. Maple). `now` is what maxWithdraw allows; later
 * horizons depend on the queue, which is not read yet, so they are unknown rather than equal to `now`.
 */
function queueExit(
  position: PositionInput,
  venue: VenueInput,
  store: FactStore,
  share: ShareFn,
  prefix: string,
): Position["exit"] {
  const value = position.valueUsd;
  const free = venue.freeUsd;
  const steps: ExitStep[] = [];
  for (const horizon of HORIZONS) {
    const usd =
      horizon === "now"
        ? store.derive(
            `${prefix}.now.usd`,
            free?.v != null && value.v !== null ? Math.min(value.v, free.v) : null,
            "usd",
            "min(valueUsd, maxWithdraw)",
            free ? [value.f, free.f] : [value.f],
          )
        : store.derive(`${prefix}.${horizon}.usd`, null, "usd", "unknown: the withdrawal queue is not read", [value.f]);
    steps.push({
      horizon,
      usd,
      share: share(horizon, usd),
      mechanism: "queue",
      note:
        horizon === "now" ? "maxWithdraw; the rest exits through the withdrawal queue" : "Queue length is not read yet",
    });
  }
  return { steps, poolFreeUsd: free, poolTotalUsd: venue.tvlUsd, positionToFree: null, flat: false };
}

/**
 * C-35 (T3): Fluid's withdrawal limit. `now` is what the limit allows; it expands by expandShare of the supply over
 * expandSeconds, so a horizon h adds expandShare × supply × min(1, h / expandSeconds) (an estimate).
 */
function limitExit(
  position: PositionInput,
  venue: VenueInput,
  store: FactStore,
  share: ShareFn,
  prefix: string,
): Position["exit"] {
  const value = position.valueUsd;
  const lim = venue.exitLimits as NonNullable<VenueInput["exitLimits"]>;
  const supply = venue.tvlUsd;
  const steps: ExitStep[] = [];
  for (const horizon of HORIZONS) {
    const h = HORIZON_SECONDS[horizon];
    const known =
      value.v !== null &&
      lim.withdrawableUsd.v !== null &&
      lim.expandShare.v !== null &&
      lim.expandSeconds.v !== null &&
      supply.v !== null;
    const expand =
      known && h > 0 && (lim.expandSeconds.v as number) > 0
        ? (lim.expandShare.v as number) * (supply.v as number) * Math.min(1, h / (lim.expandSeconds.v as number))
        : 0;
    const usd = store.derive(
      `${prefix}.${horizon}.usd`,
      known ? Math.min(value.v as number, (lim.withdrawableUsd.v as number) + expand) : null,
      "usd",
      h === 0
        ? "min(valueUsd, withdrawable under the limit)"
        : "min(valueUsd, withdrawable + expandShare × supply × min(1, horizon ÷ expandSeconds))",
      [value.f, lim.withdrawableUsd.f, lim.expandShare.f, lim.expandSeconds.f, supply.f],
      { estimate: h > 0 },
    );
    steps.push({
      horizon,
      usd,
      share: share(horizon, usd),
      mechanism: known ? "limit-expansion" : "unknown",
      note: h === 0 ? "Withdrawable under the withdrawal limit" : "The withdrawal limit expands over time (estimate)",
    });
  }
  const free = lim.withdrawableUsd;
  const positionToFree =
    free.v !== null && free.v > 0 && value.v !== null
      ? store.derive(`${prefix}.positionToFree`, value.v / free.v, "ratio", "valueUsd / withdrawable", [
          value.f,
          free.f,
        ])
      : null;
  return { steps, poolFreeUsd: free, poolTotalUsd: venue.tvlUsd, positionToFree, flat: flat(steps) };
}
