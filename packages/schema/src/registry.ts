import { z } from "zod";
import { AssetKindSchema, OracleKindSchema } from "./graph.ts";
import { AddressSchema, ChainIdSchema, IsoDateSchema, isHttpsUrl, SlugSchema } from "./primitives.ts";

/** A source reference: an URL, or `synthetic:<note>` for demo-only records. */
const SourceRefSchema = z
  .string()
  .regex(/^(https:\/\/\S+|synthetic:.+)$/)
  .refine((s) => s.startsWith("synthetic:") || isHttpsUrl(s), "must be an https URL or synthetic:<note>");

/** C-27: DefiLlama yields pool id (`pool` of yields.llama.fi/pools), a lowercase UUID. */
export const LlamaPoolIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "DefiLlama pool UUID");

export const BackingTargetSchema = z.discriminatedUnion("kind", [
  /** another asset on the same chain */
  z.object({ kind: z.literal("asset"), address: AddressSchema }),
  /** unknown or off-chain backing → `opaque:{slug}` */
  z.object({ kind: z.literal("opaque"), slug: SlugSchema, label: z.string() }),
]);
export type BackingTarget = z.infer<typeof BackingTargetSchema>;

export const RegistryAssetSchema = z.object({
  chainId: ChainIdSchema,
  address: AddressSchema,
  symbol: z.string(),
  name: z.string(),
  kind: AssetKindSchema,
  issuer: z.object({ slug: SlugSchema, name: z.string() }),
  /** empty → terminal asset (no backed_by edges); shares sum to <= 1 */
  backing: z.array(z.object({ target: BackingTargetSchema, share: z.number().min(0).max(1), source: SourceRefSchema })),
  source: SourceRefSchema,
  reviewedAt: IsoDateSchema,
  /** C-24 (R-1): short display name, ≤ 12 chars; default = symbol */
  shortName: z.string().min(1).max(12).optional(),
  /** C-24 (R-7): assets that move together in price-group stress presets ("eth", "btc", "usd" or a slug) */
  priceGroup: SlugSchema.optional(),
  /** C-27 (T7): the token grows by rebasing (stETH); A8 reads its share rate instead of a vault share price */
  yield: z.literal("rebasing").optional(),
  /** C-27: curated DefiLlama yields pool id for the stated APY */
  llamaPoolId: LlamaPoolIdSchema.optional(),
});
export type RegistryAsset = z.infer<typeof RegistryAssetSchema>;

export const RegistryOracleSchema = z.object({
  chainId: ChainIdSchema,
  address: AddressSchema,
  kind: OracleKindSchema.exclude(["unknown"]),
  provider: z.string(),
  label: z.string(),
  source: SourceRefSchema,
  reviewedAt: IsoDateSchema,
  /** C-24 (R-1) */
  shortLabel: z.string().min(1).max(24).optional(),
});
export type RegistryOracle = z.infer<typeof RegistryOracleSchema>;

export const RegistryCuratorSchema = z.object({
  chainId: ChainIdSchema,
  address: AddressSchema,
  slug: SlugSchema,
  name: z.string(),
  source: SourceRefSchema,
  reviewedAt: IsoDateSchema,
  /** C-24 (R-1) */
  shortName: z.string().min(1).max(16).optional(),
});
export type RegistryCurator = z.infer<typeof RegistryCuratorSchema>;

/** C-24 (R-1.3): known ERC-4626 vaults — canonical names, and the list wallet discovery scans. */
export const RegistryVenueSchema = z.object({
  chainId: ChainIdSchema,
  address: AddressSchema,
  name: z.string().min(1).max(64),
  shortName: z.string().min(1).max(16),
  protocolSlug: SlugSchema,
  url: z.string().refine(isHttpsUrl, "must be an https URL").optional(),
  llamaRiskUrl: z.string().refine(isHttpsUrl, "must be an https URL").optional(),
  /** C-23 (R-9): how withdrawals work when maxWithdraw is short — "queue" for Maple-style request queues */
  exit: z.enum(["instant", "queue"]).optional(),
  /** C-27: curated DefiLlama yields pool id (UUID); never matched automatically */
  llamaPoolId: LlamaPoolIdSchema.optional(),
  /** C-27: where the stated APY comes from; default "llama" when llamaPoolId is set */
  yieldSource: z.enum(["fluid", "maple", "llama"]).optional(),
  source: SourceRefSchema,
  reviewedAt: IsoDateSchema,
});
export type RegistryVenue = z.infer<typeof RegistryVenueSchema>;

/** Union of registry/assets.yaml, oracles.yaml, curators.yaml (§6.3) and venues.yaml (C-24, optional). */
export const RegistrySchema = z.object({
  assets: z.array(RegistryAssetSchema),
  oracles: z.array(RegistryOracleSchema),
  curators: z.array(RegistryCuratorSchema),
  venues: z.array(RegistryVenueSchema).optional(),
});
export type Registry = z.infer<typeof RegistrySchema>;

/** Records older than this are flagged `stale-registry`. */
export const REGISTRY_STALE_DAYS = 90;
