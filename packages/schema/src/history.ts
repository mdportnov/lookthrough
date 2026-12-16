import { z } from "zod";
import { ExposureAxisIdSchema } from "./exposure.ts";
import { PendingEffectSchema } from "./position.ts";
import { FactIdSchema, IsoTimeSchema, NodeIdSchema, SlugSchema } from "./primitives.ts";
import { SignalSeveritySchema, SnapshotSchema } from "./snapshot.ts";

/** C-33: one point of the portfolio series (a stored snapshot). Numbers are null when unknown. */
export const TimelinePointSchema = z.object({
  snapshotId: z.string().min(1),
  asOf: IsoTimeSchema,
  valueUsd: z.number().nullable(),
  withdrawableUsd: z.number().nullable(),
  statedApy: z.number().nullable(),
});
export type TimelinePoint = z.infer<typeof TimelinePointSchema>;

export const PositionPointSchema = z.object({
  asOf: IsoTimeSchema,
  valueUsd: z.number().nullable(),
  withdrawableUsd: z.number().nullable(),
  sharePrice: z.number().nullable(),
});
export type PositionPoint = z.infer<typeof PositionPointSchema>;

export const ExposurePointSchema = z.object({ asOf: IsoTimeSchema, usd: z.number().nullable() });
export type ExposurePoint = z.infer<typeof ExposurePointSchema>;

/** Up to 2,000 points per series; thinned to the last point of each day above that. */
export const TIMELINE_MAX_POINTS = 2000;

/**
 * GET /api/timeline?days=90&positions=1 (C-33). Ascending by asOf. `positions` only with positions=1;
 * `exposure` keyed by axis, then by row nodeId (top 10 rows of overlapping axes, every row of partition axes).
 */
export const TimelineResponseSchema = z.object({
  points: z.array(TimelinePointSchema).max(TIMELINE_MAX_POINTS),
  positions: z.record(SlugSchema, z.array(PositionPointSchema).max(TIMELINE_MAX_POINTS)).optional(),
  exposure: z
    .record(ExposureAxisIdSchema, z.record(NodeIdSchema, z.array(ExposurePointSchema).max(TIMELINE_MAX_POINTS)))
    .optional(),
});
export type TimelineResponse = z.infer<typeof TimelineResponseSchema>;

const SnapshotRefSchema = z.object({ id: z.string().min(1), asOf: IsoTimeSchema });

/**
 * ΔV of a position split three ways (spec §5.3), exact by construction:
 * flow = (n₁ − n₀)·P₀·u₀, yield = n₁·(P₁ − P₀)·u₀, price = n₁·P₁·(u₁ − u₀).
 * null parts when the position has no share price (only the total is known).
 */
export const ValueChangeSchema = z.object({
  fromUsd: z.number().nullable(),
  toUsd: z.number().nullable(),
  deltaUsd: z.number().nullable(),
  flowUsd: z.number().nullable(),
  yieldUsd: z.number().nullable(),
  priceUsd: z.number().nullable(),
});
export type ValueChange = z.infer<typeof ValueChangeSchema>;

export const DiffPositionSchema = z.object({
  positionId: SlugSchema,
  label: z.string(),
  change: z.enum(["added", "removed", "changed"]),
  value: ValueChangeSchema,
});
export type DiffPosition = z.infer<typeof DiffPositionSchema>;

export const DiffExposureRowSchema = z.object({
  axis: ExposureAxisIdSchema,
  nodeId: NodeIdSchema,
  label: z.string(),
  change: z.enum(["added", "removed", "changed"]),
  fromUsd: z.number().nullable(),
  toUsd: z.number().nullable(),
  deltaUsd: z.number(),
  fromShare: z.number().nullable(),
  toShare: z.number().nullable(),
  deltaShare: z.number(),
});
export type DiffExposureRow = z.infer<typeof DiffExposureRowSchema>;

export const DiffStructureKindSchema = z.enum([
  "market-added",
  "market-removed",
  "collateral-added",
  "collateral-removed",
  "curator-changed",
  "oracle-kind-changed",
  "pending-added",
  "pending-executed",
  "pending-gone",
]);
export type DiffStructureKind = z.infer<typeof DiffStructureKindSchema>;

export const DiffStructureSchema = z.object({
  kind: DiffStructureKindSchema,
  /** the venue (vault) where it happened */
  venueId: NodeIdSchema.nullable(),
  /** the market, collateral, curator or oracle concerned */
  nodeId: NodeIdSchema.nullable(),
  positionIds: z.array(SlugSchema),
  text: z.string(),
});
export type DiffStructure = z.infer<typeof DiffStructureSchema>;

export const DiffSignalSchema = z.object({
  change: z.enum(["appeared", "resolved", "severity-changed"]),
  code: z.string(),
  nodeId: NodeIdSchema.nullable(),
  title: z.string(),
  fromSeverity: SignalSeveritySchema.nullable(),
  toSeverity: SignalSeveritySchema.nullable(),
});
export type DiffSignal = z.infer<typeof DiffSignalSchema>;

export const DiffExitSchema = z.object({
  positionId: SlugSchema,
  fromUsd: z.number().nullable(),
  toUsd: z.number().nullable(),
  deltaUsd: z.number().nullable(),
});
export type DiffExit = z.infer<typeof DiffExitSchema>;

/**
 * GET /api/diff?from=<id>|yesterday&to=<id>|latest (C-33); also `core/diff.ts` output. `from=yesterday` = the latest
 * snapshot with asOf ≤ to.asOf − 20 h. Rows sorted by |Δusd| descending, then nodeId.
 * totals.unattributedUsd = ΔV not split into flow/yield/price (added/removed positions, positions without a share price).
 */
export const SnapshotDiffSchema = z.object({
  from: SnapshotRefSchema,
  to: SnapshotRefSchema,
  totals: z.object({
    value: ValueChangeSchema,
    unattributedUsd: z.number(),
    withdrawableNow: z.object({ fromUsd: z.number().nullable(), toUsd: z.number().nullable() }),
  }),
  positions: z.array(DiffPositionSchema),
  exposure: z.array(DiffExposureRowSchema),
  structure: z.array(DiffStructureSchema),
  signals: z.array(DiffSignalSchema),
  exit: z.array(DiffExitSchema),
});
export type SnapshotDiff = z.infer<typeof SnapshotDiffSchema>;

/** Scheduled refresh bounds: 30 min … 24 h (spec §5.1). */
export const SCHEDULE_MIN_MINUTES = 30;
export const SCHEDULE_MAX_MINUTES = 1440;

/** GET /api/schedule, PUT /api/schedule response (C-33). everyMinutes null = off (the default). */
export const ScheduleSchema = z.object({
  everyMinutes: z.number().int().min(SCHEDULE_MIN_MINUTES).max(SCHEDULE_MAX_MINUTES).nullable(),
  nextRunAt: IsoTimeSchema.nullable(),
  lastRunAt: IsoTimeSchema.nullable(),
});
export type Schedule = z.infer<typeof ScheduleSchema>;

/** PUT /api/schedule body (C-33). */
export const ScheduleUpdateSchema = z.object({
  everyMinutes: z.number().int().min(SCHEDULE_MIN_MINUTES).max(SCHEDULE_MAX_MINUTES).nullable(),
});
export type ScheduleUpdate = z.infer<typeof ScheduleUpdateSchema>;

/** A pending action as the projection used it (C-34); `f` is the PendingChange fact. */
export const PendingRefSchema = z.object({
  f: FactIdSchema,
  venueId: NodeIdSchema,
  positionIds: z.array(SlugSchema),
  description: z.string(),
  executableAt: IsoTimeSchema.nullable(),
  effect: PendingEffectSchema.nullable(),
  /** notApplied only: "no-executable-at" | "after-until" | "no-effect" */
  reason: z.string().optional(),
});
export type PendingRef = z.infer<typeof PendingRefSchema>;

/**
 * GET /api/future?until=<IsoTime> (C-34). future.v — exact effects only; future.high — raised caps filled (upper
 * bound). diffV / diffHigh are diffSnapshots(now, future.v | future.high).
 */
export const FutureViewSchema = z.object({
  until: IsoTimeSchema,
  now: SnapshotRefSchema,
  future: z.object({ v: SnapshotSchema, high: SnapshotSchema }),
  diffV: SnapshotDiffSchema,
  diffHigh: SnapshotDiffSchema,
  applied: z.array(PendingRefSchema),
  notApplied: z.array(PendingRefSchema),
});
export type FutureView = z.infer<typeof FutureViewSchema>;
