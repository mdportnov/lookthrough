import { z } from "zod";
import { EdgeIdSchema, NodeIdSchema, RangeSchema, SlugSchema } from "./primitives.ts";

const unit = z.number().min(0).max(1);

export const ShockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("asset_price"),
    assetId: NodeIdSchema,
    dropPct: unit,
    oracleFollows: z.union([z.boolean(), z.literal("auto")]),
  }),
  z.object({ type: z.literal("asset_default"), assetId: NodeIdSchema, recovery: unit }),
  /** equivalent: the market loses its whole supply (upper bound) */
  z.object({ type: z.literal("oracle_failure"), oracleId: NodeIdSchema }),
  /** nodeId: venue | market | protocol | curator */
  z.object({ type: z.literal("venue_failure"), nodeId: NodeIdSchema, lossPct: unit }),
]);
export type Shock = z.infer<typeof ShockSchema>;

export const StressAssumptionsSchema = z.object({
  liquidationEfficiency: unit,
  ltvProfile: z.enum(["market-average", "at-lltv"]),
});
export type StressAssumptions = z.infer<typeof StressAssumptionsSchema>;

export const DEFAULT_STRESS_ASSUMPTIONS: StressAssumptions = {
  liquidationEfficiency: 0.9,
  ltvProfile: "market-average",
};

export const MAX_SHOCKS = 24;

export const StressRequestSchema = z.object({
  /** a snapshot id or "latest"; capped (L-3) */
  snapshotId: z.string().min(1).max(64),
  /** C-25 (R-7): up to 24, so one price-group preset fits */
  shocks: z.array(ShockSchema).min(1).max(MAX_SHOCKS),
  assumptions: StressAssumptionsSchema.partial().optional(),
});
export type StressRequest = z.infer<typeof StressRequestSchema>;

export const TraceRuleSchema = z.enum([
  "shock_origin",
  "backing_passthrough",
  "market_bad_debt",
  "market_drain_bound",
  "vault_socialization",
  "direct_revaluation",
  "venue_failure",
  "position_loss",
]);
export type TraceRule = z.infer<typeof TraceRuleSchema>;

export const TraceStepSchema = z.object({
  /** wave order: 0 — shock node, then hop by hop towards the wallet */
  step: z.number().int().nonnegative(),
  nodeId: NodeIdSchema,
  viaEdgeId: EdgeIdSchema.nullable(),
  rule: TraceRuleSchema,
  /** node loss share, 0..1 */
  lossShare: unit,
  /** portfolio dollars of loss passing through the node */
  lossUsd: z.number().min(0),
  formula: z.string(),
  inputs: z.record(z.string(), z.number()),
  /** C-25 (R-8): the upper-bound counterpart of lossUsd (the hatched band of the loss path) */
  lossUsdHigh: z.number().min(0).optional(),
});
export type TraceStep = z.infer<typeof TraceStepSchema>;

export const PositionStressSchema = z.object({
  positionId: SlugSchema,
  lossUsd: RangeSchema,
  lossShare: RangeSchema,
  rules: z.array(TraceRuleSchema),
  /** C-25 (R-8): position dollars exposed to the shock through parts the engine does not model */
  exposedNotModelledUsd: z.number().min(0).optional(),
  /** C-25 (R-8): the ordered chain of the largest loss flow, shock → … → position */
  path: z.array(z.object({ rule: TraceRuleSchema, nodeId: NodeIdSchema })).optional(),
});
export type PositionStress = z.infer<typeof PositionStressSchema>;

export const StressResultSchema = z
  .object({
    snapshotId: z.string().min(1),
    shocks: z.array(ShockSchema).min(1).max(MAX_SHOCKS),
    /** with defaults filled in */
    assumptions: StressAssumptionsSchema,
    totalLossUsd: RangeSchema,
    /** relative to totals.valueUsd */
    totalLossShare: RangeSchema,
    /** every position, zero-loss ones included */
    positions: z.array(PositionStressSchema),
    /** sorted by step */
    trace: z.array(TraceStepSchema),
    notModelled: z.array(
      z.object({
        nodeId: NodeIdSchema,
        reason: z.string(),
        /** C-25 (R-8) */
        code: z.string().optional(),
        /** portfolio dollars through the node; null for portfolio-wide caveats */
        usd: z.number().min(0).nullable().optional(),
        positionIds: z.array(SlugSchema).optional(),
      }),
    ),
    /** C-25 (R-8): point (low = v = high), bound (v = 0 < high), range, or not-modelled (high = 0, exposure unmodelled) */
    resultKind: z.enum(["point", "range", "bound", "not-modelled"]).optional(),
    basis: z.object({ low: z.string(), v: z.string(), high: z.string() }).optional(),
    /** value of positions with lossUsd.high > 0 */
    affectedUsd: z.number().min(0).optional(),
    unaffectedUsd: z.number().min(0).optional(),
    /** union of portfolio dollars exposed to the shock but not modelled */
    notModelledUsd: z.number().min(0).optional(),
  })
  .refine(
    (r) => r.trace.every((s, i, a) => i === 0 || (a[i - 1]?.step ?? 0) <= s.step),
    "trace must be sorted by step",
  );
export type StressResult = z.infer<typeof StressResultSchema>;

export const PresetFamilySchema = z.enum([
  "collateral-drop",
  "collateral-break",
  "stable-depeg",
  "venue-failure",
  "oracle-failure",
]);
export type PresetFamily = z.infer<typeof PresetFamilySchema>;

export const StressPresetSchema = z.object({
  id: SlugSchema,
  title: z.string(),
  description: z.string(),
  request: StressRequestSchema,
  /** C-25 (R-7) */
  family: PresetFamilySchema.optional(),
  /** one line under the title: why this scenario was picked for this portfolio */
  rationale: z.string().optional(),
  targets: z.array(z.object({ nodeId: NodeIdSchema, label: z.string() })).optional(),
});
export type StressPreset = z.infer<typeof StressPresetSchema>;

export const StressPresetListSchema = z.array(StressPresetSchema);

/** C-34 (A3): which yield a break-even row used. */
export const ApyBasisSchema = z.enum(["realized30d", "realized7d", "stated"]);
export type ApyBasis = z.infer<typeof ApyBasisSchema>;

/** C-34: text, never a number, when a metric does not apply (spec §3.1). */
export const BreakEvenReasonSchema = z.enum(["no-premium", "no-loss", "no-yield", "never", "not-modelled"]);
export type BreakEvenReason = z.infer<typeof BreakEvenReasonSchema>;

/** POST /api/breakeven body (C-34). `months` — 1..3 distinct values of N in 1..36. */
export const BreakEvenRequestSchema = z.object({
  snapshotId: z.string().min(1).max(64),
  scenario: StressRequestSchema,
  positionIds: z.array(SlugSchema).max(64).optional(),
  months: z.array(z.number().int().min(1).max(36)).min(1).max(3),
  includeRewards: z.boolean().optional(),
});
export type BreakEvenRequest = z.infer<typeof BreakEvenRequestSchema>;

/** Shock strength k ∈ [0,1] at which the loss passes N months of yield; null with reason "never". */
export const BreakEvenThresholdSchema = z.object({
  months: z.number().int().min(1).max(36),
  v: unit.nullable(),
  high: unit.nullable(),
  reason: BreakEvenReasonSchema.nullable().optional(),
});
export type BreakEvenThreshold = z.infer<typeof BreakEvenThresholdSchema>;

export const BreakEvenRowSchema = z.object({
  positionId: SlugSchema,
  /** APY_i and where it came from; v null → reason "no-yield" */
  apyUsed: z.object({ v: z.number().nullable(), basis: ApyBasisSchema.nullable() }),
  /** reference APY of the position's chain (snapshot.reference or config.apyRef) */
  apyRef: z.number().nullable(),
  /** apyUsed − apyRef */
  premium: z.number().nullable(),
  /** lossUsd / value from runStress, v/low/high */
  lgd: RangeSchema,
  monthsOfYield: RangeSchema.nullable(),
  /** LGD / premium at the central estimate (v) and in the worst case (high) */
  breakEvenYears: z.object({ v: z.number().min(0), high: z.number().min(0) }).nullable(),
  thresholds: z.array(BreakEvenThresholdSchema),
  reason: BreakEvenReasonSchema.nullable(),
});
export type BreakEvenRow = z.infer<typeof BreakEvenRowSchema>;

/** POST /api/breakeven response (C-34). Not a probability: a requirement on how rare the scenario must be. */
export const BreakEvenResultSchema = z.object({
  snapshotId: z.string().min(1).optional(),
  rows: z.array(BreakEvenRowSchema),
});
export type BreakEvenResult = z.infer<typeof BreakEvenResultSchema>;
