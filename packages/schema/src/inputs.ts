import { z } from "zod";
import { PendingEffectSchema, PendingKindSchema, PositionApySchema, PositionProtocolSchema } from "./position.ts";
import {
  AddressSchema,
  ChainIdSchema,
  FactIdSchema,
  HttpsUrlSchema,
  IsoTimeSchema,
  NumSchema,
  SlugSchema,
} from "./primitives.ts";
import { FactSchema } from "./provenance.ts";
import { RegistrySchema } from "./registry.ts";
import { ReferenceRatesSchema, SourceHealthSchema } from "./snapshot.ts";

export const PositionInputSchema = z.object({
  id: SlugSchema,
  label: z.string(),
  /** Wallet slug (CollectInputs.wallets[].id) */
  wallet: SlugSchema,
  protocol: PositionProtocolSchema,
  chainId: ChainIdSchema,
  tokenAddress: AddressSchema,
  /** venue on the same chain; null for a plain ERC-20 */
  venueAddress: AddressSchema.nullable(),
  denomAssetAddress: AddressSchema,
  balanceToken: NumSchema,
  valueUsd: NumSchema,
  sharePrice: NumSchema.nullable(),
  /** C-27: same shape as Position.apy */
  apy: PositionApySchema,
});
export type PositionInput = z.infer<typeof PositionInputSchema>;

export const AllocationInputSchema = z.object({
  /** MarketInput.key; null → idle */
  market: z.string().nullable(),
  allocationUsd: NumSchema,
  role: z.enum(["idle", "liquidity"]).optional(),
});
export type AllocationInput = z.infer<typeof AllocationInputSchema>;

export const PendingInputSchema = z.object({
  kind: PendingKindSchema,
  description: z.string(),
  executableAt: IsoTimeSchema.nullable(),
  market: z.string().nullable(),
  f: FactIdSchema,
  /** C-28: structured effect (market as MarketInput.key) */
  effect: PendingEffectSchema.optional(),
  revocable: z.boolean().optional(),
});
export type PendingInput = z.infer<typeof PendingInputSchema>;

export const VenueInputSchema = z.object({
  chainId: ChainIdSchema,
  address: AddressSchema,
  label: z.string(),
  protocol: z.enum(["aave-v3", "morpho", "erc4626"]),
  kind: z.enum(["aave-reserve", "morpho-vault-v1", "morpho-vault-v2", "erc4626"]),
  /** governing protocol slug for the `runs_on` edge, e.g. "aave-v3", "morpho", "sky" */
  protocolSlug: SlugSchema,
  denomAssetAddress: AddressSchema,
  curatorAddress: AddressSchema.nullable(),
  /** true → shared pool; market allocations are a pro-rata estimate */
  pooled: z.boolean(),
  tvlUsd: NumSchema,
  utilization: NumSchema.nullable(),
  /** withdrawable liquidity of the whole venue right now */
  freeUsd: NumSchema.nullable(),
  paused: z.boolean(),
  frozen: z.boolean(),
  url: HttpsUrlSchema.optional(),
  llamaRiskUrl: HttpsUrlSchema.optional(),
  allocations: z.array(AllocationInputSchema),
  pending: z.array(PendingInputSchema),
  /** C-23 (R-3): the adapter does not read this venue's composition */
  unmapped: z.boolean().optional(),
  /** C-23 (R-8): shared-pool aggregates for the pooled bound (Aave: whole pool of the chain) */
  pool: z
    .object({
      id: z.string().regex(/^[a-z0-9-]+:\d+$/),
      /** Σ supply of collateral-enabled reserves, USD */
      collateralUsd: NumSchema,
      /** Σ debt of all reserves, USD */
      debtUsd: NumSchema,
      /** dollar-weighted average liquidation threshold of the collateral */
      liquidationThreshold: NumSchema,
    })
    .optional(),
  /** C-35: how withdrawals work beyond what is free now (registry `exit: queue` → "queue"; Fluid → "limit-expansion") */
  exitMechanism: z.enum(["instant", "queue", "limit-expansion"]).optional(),
  /** C-35: Fluid withdrawal limit (Fluid REST liquiditySupplyData); expandShare 0..1 of supply per expandSeconds */
  exitLimits: z
    .object({ withdrawableUsd: NumSchema, limitUsd: NumSchema, expandShare: NumSchema, expandSeconds: NumSchema })
    .optional(),
  /** C-37: MetaMorpho v1.1 `lostAssets()` in USD — loss not reflected in the share price */
  lostAssetsUsd: NumSchema.optional(),
});
export type VenueInput = z.infer<typeof VenueInputSchema>;

export const MarketInputSchema = z.object({
  chainId: ChainIdSchema,
  /** Morpho market id (0x + 64 hex), market address, or a slug for pooled pseudo-markets */
  key: z.string().regex(/^[0-9a-z-]+$|^0x[0-9a-f]+$/),
  label: z.string(),
  protocol: z.enum(["aave-v3", "morpho"]),
  pooled: z.boolean(),
  loanAssetAddress: AddressSchema,
  collateralAssetAddress: AddressSchema,
  oracleAddress: AddressSchema,
  supplyUsd: NumSchema.nullable(),
  borrowUsd: NumSchema.nullable(),
  collateralUsd: NumSchema.nullable(),
  lltv: NumSchema.nullable(),
  utilization: NumSchema.nullable(),
  url: HttpsUrlSchema.optional(),
});
export type MarketInput = z.infer<typeof MarketInputSchema>;

/** C-16: on-chain token metadata (`symbol()`, `decimals()`), keyed `{chainId}:{address}`. */
export const TokenMetaInputSchema = z.object({
  symbol: z.string().min(1).max(64),
  decimals: z.number().int().min(0).max(255),
});
export type TokenMetaInput = z.infer<typeof TokenMetaInputSchema>;

/**
 * Raw collector output (what adapters return); input of `buildSnapshot`.
 * `registry`, when present, is used instead of the repository registry (self-contained demo).
 */
export const CollectInputsSchema = z.object({
  schemaVersion: z.literal("1.0"),
  collectedAt: IsoTimeSchema,
  synthetic: z.boolean(),
  wallets: z.array(z.object({ id: SlugSchema, label: z.string(), address: AddressSchema })).min(1),
  blocks: z.record(z.string().regex(/^\d+$/), z.number().int().nonnegative()),
  positions: z.array(PositionInputSchema),
  venues: z.array(VenueInputSchema),
  markets: z.array(MarketInputSchema),
  facts: z.record(FactIdSchema, FactSchema),
  sources: z.array(SourceHealthSchema),
  /** labels for assets without a registry record (C-16); never used for numbers */
  tokens: z.record(z.string().regex(/^\d+:0x[0-9a-f]{40}$/), TokenMetaInputSchema).optional(),
  /**
   * C-22: curator names a protocol API reports for curator addresses without a registry record, keyed
   * `{chainId}:{address}`. Untrusted: the engine sanitizes `name` (C-19) and uses it only as a label.
   */
  curators: z
    .record(z.string().regex(/^\d+:0x[0-9a-f]{40}$/), z.object({ slug: SlugSchema, name: z.string().min(1).max(64) }))
    .optional(),
  registry: RegistrySchema.optional(),
  /** C-30: reference (low-risk) APY per chain, keyed by chainId string; Aave v3 USDC supply rate unless overridden */
  reference: ReferenceRatesSchema.optional(),
  /**
   * C-37: second, market-side USD price per asset (e.g. DefiLlama coins), keyed `{chainId}:{address}`. Used only by
   * replay rules (two-source oracle check), never for portfolio numbers in phase 2.
   */
  marketPrices: z.record(z.string().regex(/^\d+:0x[0-9a-f]{40}$/), NumSchema).optional(),
});
export type CollectInputs = z.infer<typeof CollectInputsSchema>;
