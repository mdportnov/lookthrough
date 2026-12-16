import { z } from "zod";
import { CollectInputsSchema } from "./inputs.ts";
import {
  AddressSchema,
  ChainIdSchema,
  FactIdSchema,
  HttpsUrlSchema,
  IsoDateSchema,
  IsoTimeSchema,
  NumSchema,
  RangeSchema,
  SlugSchema,
} from "./primitives.ts";
import { SignalCategorySchema, SignalSeveritySchema, SnapshotSchema } from "./snapshot.ts";
import { PresetFamilySchema, StressResultSchema } from "./stress.ts";

/**
 * C-37 (A9): incident replay. A dataset lives in `fixtures/incidents/<id>/` (CC BY 4.0): manifest.json, rules.json,
 * registry.json, events.json, recorded.json, frames/NNN.json, expected.json. Rules are committed before the data is
 * recorded; `pnpm replay:check` verifies that the rules commit is an ancestor of the dataset commit.
 */

/** Dataset id = its directory name; a leading "_" marks a synthetic example (fixtures/incidents/_example). */
export const ReplayDatasetIdSchema = z.string().regex(/^_?[a-z0-9][a-z0-9-]*$/, "dataset id");

/** `phase-1` — the rule existed before the replay was planned; `phase-2` — added with knowledge of the incident. */
export const RuleOriginSchema = z.enum(["phase-1", "phase-2"]);
export type RuleOrigin = z.infer<typeof RuleOriginSchema>;

export const ReplayRuleSchema = z.object({
  /** signal code (C-22 or a replay-only code of core/replay-rules.ts) */
  code: z.string().regex(/^[a-z0-9-]+$/),
  origin: RuleOriginSchema,
  /** human-readable provenance, e.g. "phase-1 (commit 8985e81 and earlier)" */
  originNote: z.string().min(1),
  category: SignalCategorySchema,
  /** where the rule is defined: "core/graph.ts" (live signal) or "core/replay-rules.ts" (replay only) */
  definedIn: z.string().min(1),
  /** the condition in words, with its thresholds */
  condition: z.string().min(1),
  /** numeric thresholds the code must use, by name */
  thresholds: z.record(z.string(), z.number()),
  /** severity rule in words */
  severity: z.string().min(1),
  /** what the rule is expected to do in this replay; checked by the run, never edited after it */
  expectation: z.string().min(1),
});
export type ReplayRule = z.infer<typeof ReplayRuleSchema>;

/** The pre-registered scenario: a preset family run on every frame. */
export const ReplayScenarioSchema = z.object({
  id: SlugSchema,
  family: PresetFamilySchema,
  origin: RuleOriginSchema,
  originNote: z.string().min(1),
  /** how the target asset is chosen, in words (the selection rule of the family, C-25) */
  target: z.string().min(1),
  shock: z.object({
    type: z.literal("asset_price"),
    dropPct: z.number().min(0).max(1),
    oracleFollows: z.union([z.boolean(), z.literal("auto")]),
  }),
});
export type ReplayScenario = z.infer<typeof ReplayScenarioSchema>;

/** rules.json */
export const ReplayRulesSchema = z.object({
  schemaVersion: z.literal("1.0"),
  datasetId: ReplayDatasetIdSchema,
  /** day the rules were frozen (stage 0) */
  frozenAt: IsoDateSchema,
  /** the last commit whose rules count as phase-1 */
  phase1Commit: z.string().regex(/^[0-9a-f]{7,40}$/),
  rules: z.array(ReplayRuleSchema).min(1),
  scenario: ReplayScenarioSchema,
  /** synthetic depositor: buys shares worth depositUsd at t0, holds the share count constant */
  depositor: z.object({ walletId: SlugSchema, address: AddressSchema, depositUsd: z.number().positive() }),
  /**
   * What counts as a flag: a signal whose code is one of `rules[].code` with severity ≥ minSeverity. Other live
   * signals (e.g. concentration of a one-vault portfolio) are shown in the frame but never count. "First flag" is
   * computed twice: over phase-1 rules only, and over all rules.
   */
  firstFlag: z.object({ minSeverity: SignalSeveritySchema, onlyListedCodes: z.literal(true) }),
});
export type ReplayRules = z.infer<typeof ReplayRulesSchema>;

export const ReplayVaultSchema = z.object({
  /** `{chainId}:{address}` */
  key: z.string().regex(/^\d+:0x[0-9a-f]{40}$/),
  chainId: ChainIdSchema,
  address: AddressSchema,
  label: z.string().min(1),
  version: z.string().min(1),
  /** the lesson of this case in one line */
  case: z.string().min(1),
});
export type ReplayVault = z.infer<typeof ReplayVaultSchema>;

export const ReplaySourceSchema = z.object({
  id: SlugSchema,
  kind: z.enum(["rpc", "graphql", "rest", "prices", "article", "forum", "other"]),
  url: HttpsUrlSchema,
  note: z.string(),
});
export type ReplaySource = z.infer<typeof ReplaySourceSchema>;

/** manifest.json — the dataset spec. */
export const ReplayManifestSchema = z.object({
  schemaVersion: z.literal("1.0"),
  id: ReplayDatasetIdSchema,
  title: z.string().min(1),
  chains: z.array(ChainIdSchema).min(1),
  vaults: z.array(ReplayVaultSchema).min(1),
  window: z.object({ from: IsoTimeSchema, to: IsoTimeSchema }),
  cadenceHours: z.number().positive(),
  /** denser frames around a key moment */
  dense: z.array(z.object({ vault: z.string(), from: IsoTimeSchema, to: IsoTimeSchema, cadenceHours: z.number() })),
  sources: z.array(ReplaySourceSchema),
  /** commit that froze rules.json; null only before it exists */
  rulesCommit: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/)
    .nullable(),
  recordedAt: IsoTimeSchema.nullable(),
  licence: z.literal("CC-BY-4.0"),
  /** a synthetic example dataset (no real data) */
  synthetic: z.boolean().optional(),
});
export type ReplayManifest = z.infer<typeof ReplayManifestSchema>;

/** events.json — off-chain and on-chain events shown on the scrubber, each with a source. */
export const ReplayEventSchema = z.object({
  t: IsoTimeSchema,
  kind: z.enum(["public-warning", "announcement", "onchain", "loss-realised", "other"]),
  title: z.string().min(1),
  url: HttpsUrlSchema,
  /** false → shown with "time not verified" */
  timeVerified: z.boolean(),
  vault: z.string().optional(),
});
export type ReplayEvent = z.infer<typeof ReplayEventSchema>;

/** frames/NNN.json — CollectInputs of one vault at one moment, generated from recorded.json. */
export const ReplayFrameSchema = z.object({
  index: z.number().int().nonnegative(),
  vault: z.string().regex(/^\d+:0x[0-9a-f]{40}$/),
  t: IsoTimeSchema,
  blocks: z.record(z.string().regex(/^\d+$/), z.number().int().nonnegative()),
  inputs: CollectInputsSchema,
});
export type ReplayFrame = z.infer<typeof ReplayFrameSchema>;

/** runReplay output (spec §6.5), stored as expected.json. Frames carry `vault` (one tab per vault in the UI). */
export const ReplayResultSchema = z.object({
  datasetId: ReplayDatasetIdSchema,
  rulesCommit: z.string().regex(/^[0-9a-f]{7,40}$/),
  frames: z.array(
    z.object({
      vault: z.string(),
      t: IsoTimeSchema,
      blocks: z.record(z.string().regex(/^\d+$/), z.number().int().nonnegative()),
      snapshot: SnapshotSchema,
      stress: StressResultSchema.nullable(),
    }),
  ),
  firstFlags: z.array(
    z.object({
      code: z.string(),
      origin: RuleOriginSchema,
      t: IsoTimeSchema,
      severity: SignalSeveritySchema,
      vault: z.string(),
    }),
  ),
  /** the depositor's actual loss: share-price drop (case A) or lostAssets / totalAssets (case B) */
  outcome: z.array(z.object({ vault: z.string(), t: IsoTimeSchema, lossShare: RangeSchema, source: FactIdSchema })),
  leadTime: z.array(
    z.object({ vault: z.string(), phase1Hours: z.number().nullable(), allHours: z.number().nullable() }),
  ),
  misses: z.array(z.object({ text: z.string().min(1), why: z.string().min(1), source: HttpsUrlSchema.optional() })),
});
export type ReplayResult = z.infer<typeof ReplayResultSchema>;

/**
 * C-37a: view.json — the per-frame data the Replay page shows, cut from the full ReplayResult (core `replayView`):
 * signals (no text), totals, the position's share price and value, the scenario's loss. No graph, no facts.
 */
export const ReplayViewFrameSchema = z.object({
  vault: z.string(),
  t: IsoTimeSchema,
  blocks: z.record(z.string().regex(/^\d+$/), z.number().int().nonnegative()),
  level: z.enum(["ok", "attention", "alarm"]),
  signals: z.array(
    z.object({
      code: z.string(),
      category: SignalCategorySchema.optional(),
      severity: SignalSeveritySchema.optional(),
      title: z.string().optional(),
      nodeId: z.string().nullable(),
    }),
  ),
  totals: z.object({ valueUsd: NumSchema, withdrawableNowUsd: NumSchema }),
  position: z.object({ id: z.string(), sharePrice: NumSchema.nullable(), valueUsd: NumSchema }).nullable(),
  stress: z
    .object({
      totalLossUsd: RangeSchema,
      totalLossShare: RangeSchema,
      resultKind: z.enum(["point", "range", "bound", "not-modelled"]),
    })
    .nullable(),
});
export type ReplayViewFrame = z.infer<typeof ReplayViewFrameSchema>;

export const ReplayViewSchema = z.object({
  datasetId: ReplayDatasetIdSchema,
  /** sha256 of the full ReplayResult this view was cut from (equals expected.json `resultSha256`) */
  resultSha256: z.string().regex(/^[0-9a-f]{64}$/),
  frames: z.array(ReplayViewFrameSchema),
});
export type ReplayView = z.infer<typeof ReplayViewSchema>;

/** C-37a: expected.json — the checked outputs of runReplay and the sha256 of the full result. */
export const ReplayExpectedSchema = ReplayResultSchema.omit({ frames: true }).extend({
  frames: z.number().int().nonnegative(),
  resultSha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type ReplayExpected = z.infer<typeof ReplayExpectedSchema>;

/** C-37a: what GET /api/replays/:id carries as `result`: expected.json outputs with the view.json frames. */
export const ReplayDatasetResultSchema = ReplayResultSchema.omit({ frames: true }).extend({
  frames: z.array(ReplayViewFrameSchema),
});
export type ReplayDatasetResult = z.infer<typeof ReplayDatasetResultSchema>;

/** GET /api/replays/:id (C-37): what the Replay page needs; `result` null until the dataset is recorded. */
export const ReplayDatasetSchema = z.object({
  manifest: ReplayManifestSchema,
  rules: ReplayRulesSchema,
  events: z.array(ReplayEventSchema),
  result: ReplayDatasetResultSchema.nullable(),
});
export type ReplayDataset = z.infer<typeof ReplayDatasetSchema>;

/** GET /api/replays (C-37). */
export const ReplayListResponseSchema = z.object({
  items: z.array(
    z.object({
      id: ReplayDatasetIdSchema,
      title: z.string(),
      chains: z.array(ChainIdSchema),
      vaults: z.array(z.object({ key: z.string(), label: z.string() })),
      window: z.object({ from: IsoTimeSchema, to: IsoTimeSchema }),
      ready: z.boolean(),
      synthetic: z.boolean(),
    }),
  ),
});
export type ReplayListResponse = z.infer<typeof ReplayListResponseSchema>;
