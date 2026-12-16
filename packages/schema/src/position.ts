import { z } from "zod";
import { OracleKindSchema } from "./graph.ts";
import {
  AddressSchema,
  ChainIdSchema,
  FactIdSchema,
  IsoTimeSchema,
  NodeIdSchema,
  NumSchema,
  SlugSchema,
} from "./primitives.ts";

export const HorizonSchema = z.enum(["now", "24h", "7d", "30d"]);
export type Horizon = z.infer<typeof HorizonSchema>;

export const ExitStepSchema = z.object({
  horizon: HorizonSchema,
  /** cumulative withdrawable by this horizon */
  usd: NumSchema,
  /** usd / valueUsd, 0..1 */
  share: NumSchema,
  mechanism: z.enum(["instant", "queue", "dex", "limit-expansion", "unknown"]),
  note: z.string(),
});
export type ExitStep = z.infer<typeof ExitStepSchema>;

export const CompositionRowSchema = z.object({
  /** null → idle */
  marketId: NodeIdSchema.nullable(),
  collateralAssetId: NodeIdSchema.nullable(),
  oracleId: NodeIdSchema.nullable(),
  oracleKind: OracleKindSchema.nullable(),
  /** allocation of the whole venue */
  allocationUsd: NumSchema,
  shareOfVenue: NumSchema,
  lltv: NumSchema.nullable(),
  utilization: NumSchema.nullable(),
  /** C-23 (R-5): pooled venues only — the position's dollars in this row (value × shareOfVenue) */
  yourUsd: NumSchema.optional(),
});
export type CompositionRow = z.infer<typeof CompositionRowSchema>;

export const PendingKindSchema = z.enum(["cap-change", "adapter-removal", "new-market", "other"]);

/**
 * C-28 (A7): what a pending action does to the vault's allocations. `market` is a MarketInput.key on inputs and a
 * market NodeId on a snapshot. Caps in USD (V1 supply_cap, V2 absolute_cap); relative caps 0..1 (V2 relative_cap_wad).
 * A new market is a `supply-cap` with fromUsd = 0.
 */
export const PendingEffectSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("supply-cap"), market: z.string(), fromUsd: NumSchema, toUsd: NumSchema }),
  z.object({ kind: z.literal("relative-cap"), market: z.string(), from: NumSchema, to: NumSchema }),
  z.object({ kind: z.literal("market-removal"), market: z.string() }),
  z.object({ kind: z.literal("adapter-removal"), adapter: AddressSchema, markets: z.array(z.string()) }),
  /** no effect on the graph */
  z.object({ kind: z.literal("timelock-change"), note: z.string() }),
  z.object({ kind: z.literal("other"), note: z.string() }),
]);
export type PendingEffect = z.infer<typeof PendingEffectSchema>;

export const PendingChangeSchema = z.object({
  kind: PendingKindSchema,
  description: z.string(),
  executableAt: IsoTimeSchema.nullable(),
  marketId: NodeIdSchema.nullable(),
  f: FactIdSchema,
  /** C-28: structured effect (market as NodeId); absent on older snapshots */
  effect: PendingEffectSchema.optional(),
  /** C-28: a guardian can revoke it before it executes */
  revocable: z.boolean().optional(),
});
export type PendingChange = z.infer<typeof PendingChangeSchema>;

/** C-27 (A8): where the past share price of a realised yield came from. */
export const RealizedSourceSchema = z.enum(["history", "morpho-rest", "archive"]);
export type RealizedSource = z.infer<typeof RealizedSourceSchema>;

/** C-27 (A8): `none` = the token earns nothing (plain ERC-20), `unknown` = it may earn but no source is read. */
export const YieldKindSchema = z.enum(["yield", "none", "unknown"]);
export type YieldKind = z.infer<typeof YieldKindSchema>;

/**
 * Position yield. stated/base/reward as in phase 1; C-27 fields are optional so older snapshots parse, the engine
 * always writes them. realized* — annualised growth of the share price (or income index) over 7 / 30 days;
 * withRewards = organic + reward, only when both are known.
 */
export const PositionApySchema = z.object({
  stated: NumSchema.nullable(),
  base: NumSchema.nullable(),
  reward: NumSchema.nullable(),
  realized7d: NumSchema.nullable().optional(),
  realized30d: NumSchema.nullable().optional(),
  realizedSource: RealizedSourceSchema.nullable().optional(),
  kind: YieldKindSchema.optional(),
  withRewards: NumSchema.nullable().optional(),
});
export type PositionApy = z.infer<typeof PositionApySchema>;

export const PositionProtocolSchema = z.enum(["aave-v3", "morpho-vault-v1", "morpho-vault-v2", "erc4626", "erc20"]);
export type PositionProtocol = z.infer<typeof PositionProtocolSchema>;

/** C-23 (R-5): `empty` = value under DUST_USD; `unpriced` = no USD price; `failed` = its source failed. */
export const PositionStatusSchema = z.enum(["active", "empty", "unpriced", "failed"]);
export type PositionStatus = z.infer<typeof PositionStatusSchema>;
export const DUST_USD = 1;

export const PositionSchema = z.object({
  /** slug, equals the tail of the position NodeId */
  id: SlugSchema,
  nodeId: NodeIdSchema,
  /** null for a plain ERC-20 */
  venueId: NodeIdSchema.nullable(),
  label: z.string(),
  protocol: PositionProtocolSchema,
  chainId: ChainIdSchema,
  tokenAddress: AddressSchema,
  denomAssetId: NodeIdSchema,
  balanceToken: NumSchema,
  valueUsd: NumSchema,
  sharePrice: NumSchema.nullable(),
  apy: PositionApySchema,
  exit: z.object({
    steps: z.array(ExitStepSchema),
    poolFreeUsd: NumSchema.nullable(),
    poolTotalUsd: NumSchema.nullable(),
    positionToFree: NumSchema.nullable(),
    /** C-23 (R-9): every horizon equals `now` because later horizons are not modelled */
    flat: z.boolean().optional(),
  }),
  composition: z.array(CompositionRowSchema),
  pending: z.array(PendingChangeSchema),
  status: PositionStatusSchema.optional(),
  walletId: NodeIdSchema.optional(),
});
export type Position = z.infer<typeof PositionSchema>;
