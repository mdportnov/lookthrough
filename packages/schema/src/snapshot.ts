import { z } from "zod";
import { ExposureAxisSchema } from "./exposure.ts";
import { GraphSchema } from "./graph.ts";
import { PositionSchema } from "./position.ts";
import { AddressSchema, FactIdSchema, IsoTimeSchema, NodeIdSchema, NumSchema, SlugSchema } from "./primitives.ts";
import { FactSchema } from "./provenance.ts";

export const SourceHealthSchema = z.object({
  id: z.string(),
  label: z.string(),
  ok: z.boolean(),
  fetchedAt: IsoTimeSchema.nullable(),
  error: z.string().nullable(),
});
export type SourceHealth = z.infer<typeof SourceHealthSchema>;

/**
 * Structured RPC error kinds (C-20). C-31 adds `no-archive`: the endpoint refuses state older than its window
 * (JSON-RPC -32602 "personal token", -32000 "missing trie node", "header not found"). The archive probe reports as
 * SourceHealth `id: archive:{chainId}` (archiveSourceId). Provider text is never stored, only the kind.
 */
export const RpcErrorKindSchema = z.enum(["http", "jsonrpc", "network", "timeout", "decode", "no-archive"]);
export type RpcErrorKind = z.infer<typeof RpcErrorKindSchema>;
export const archiveSourceId = (chainId: number): string => `archive:${chainId}`;

/** C-30: reference APY per chain (`snapshot.reference.usd["1"]`), a ratio, e.g. 0.045. */
export const ReferenceRatesSchema = z.object({
  usd: z.record(z.string().regex(/^\d+$/), NumSchema),
});
export type ReferenceRates = z.infer<typeof ReferenceRatesSchema>;

/**
 * C-29 (A7): a snapshot built from inputs projected to `until` (`id = "{baseId}~future-{until}"`). `v` applies exact
 * effects only (cap cuts, removals); `high` also fills raised caps (an upper bound). Every Fact.asOf equals the
 * base snapshot's asOf. applied / notApplied are the FactIds of the pending actions.
 */
export const ProjectionSchema = z.object({
  baseId: z.string().min(1),
  until: IsoTimeSchema,
  variant: z.enum(["v", "high"]),
  applied: z.array(FactIdSchema),
  notApplied: z.array(FactIdSchema),
  assumptions: z.array(z.string()),
});
export type Projection = z.infer<typeof ProjectionSchema>;

/** Legacy two-level signal level; C-22: derived from `severity` (≥ 3 → alarm). */
export const SignalLevelSchema = z.enum(["attention", "alarm"]);
export type SignalLevel = z.infer<typeof SignalLevelSchema>;

/** C-22 (R-2): risk drives the status; coverage and data describe what the tool cannot see. */
export const SignalCategorySchema = z.enum(["risk", "coverage", "data"]);
export type SignalCategory = z.infer<typeof SignalCategorySchema>;

/** C-22 (R-2): 0 info, 1 note, 2 watch, 3 high, 4 critical. */
export const SignalSeveritySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);
export type SignalSeverity = z.infer<typeof SignalSeveritySchema>;

export const SignalSchema = z.object({
  level: SignalLevelSchema,
  code: z.string(),
  text: z.string(),
  nodeId: NodeIdSchema.nullable(),
  f: FactIdSchema.nullable(),
  /** C-22 fields: optional so older snapshots still parse; the engine always writes them */
  category: SignalCategorySchema.optional(),
  severity: SignalSeveritySchema.optional(),
  /** ≤ 60 chars, never an address */
  title: z.string().max(60).optional(),
  positionIds: z.array(SlugSchema).optional(),
  /** portfolio dollars concerned */
  usd: z.number().nullable().optional(),
  /** usd / totals.valueUsd */
  share: z.number().nullable().optional(),
  /** help topic id (docs/redesign.md §4) */
  helpId: z.string().optional(),
});
export type Signal = z.infer<typeof SignalSchema>;

export const SnapshotSchema = z.object({
  schemaVersion: z.literal("1.0"),
  /** `${asOf}` without colons, or "demo" */
  id: z.string().min(1),
  asOf: IsoTimeSchema,
  /** true for demo — UI must show a banner */
  synthetic: z.boolean(),
  wallets: z.array(z.object({ id: NodeIdSchema, label: z.string(), address: AddressSchema })),
  /** key — chainId as string */
  blocks: z.record(z.string().regex(/^\d+$/), z.number().int().nonnegative()),
  totals: z.object({
    /** C-23: sum over priced positions; an unpriced position is excluded and counted, never a zero */
    valueUsd: NumSchema,
    withdrawableNowUsd: NumSchema,
    /** C-23: Σ value × apy / Σ value over positions with a known APY; null when none (was: unknown counted as 0) */
    statedApy: NumSchema,
    withdrawableNowShare: NumSchema.optional(),
    /** C-36: share of the value of yield-bearing positions (apy.kind ≠ "none") with a known stated APY (was: of all value) */
    apyCoverageShare: NumSchema.optional(),
    /** C-36: value-weighted organic yield (realized30d, else realized7d) over positions where it is known */
    realizedApy: NumSchema.optional(),
    /** C-36: share of yield-bearing value covered by realizedApy */
    realizedCoverageShare: NumSchema.optional(),
    positionsActive: z.number().int().nonnegative().optional(),
    positionsEmpty: z.number().int().nonnegative().optional(),
    positionsUnpriced: z.number().int().nonnegative().optional(),
    positionsFailed: z.number().int().nonnegative().optional(),
    /** dollars whose value or path is an estimate */
    estimatedUsd: NumSchema.optional(),
  }),
  /** C-23 (R-4): how much of the portfolio the tool can see inside; shares of totals.valueUsd */
  coverage: z
    .object({
      mappedShare: z.number(),
      unmappedShare: z.number(),
      unknownBackingShare: z.number(),
      estimatedShare: z.number(),
    })
    .optional(),
  status: z.object({
    /** C-22: from risk signals only */
    level: z.enum(["ok", "attention", "alarm"]),
    signals: z.array(SignalSchema),
    counts: z
      .object({
        risk: z.number().int().nonnegative(),
        coverage: z.number().int().nonnegative(),
        data: z.number().int().nonnegative(),
      })
      .optional(),
  }),
  graph: GraphSchema,
  positions: z.array(PositionSchema),
  /** all 8 axes, in ExposureAxisId order */
  exposure: z.array(ExposureAxisSchema),
  facts: z.record(FactIdSchema, FactSchema),
  sources: z.array(SourceHealthSchema),
  /** C-29: set only on a projected (future) snapshot */
  projected: ProjectionSchema.optional(),
  /** C-30: reference APY per chain read with this snapshot */
  reference: ReferenceRatesSchema.optional(),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;
