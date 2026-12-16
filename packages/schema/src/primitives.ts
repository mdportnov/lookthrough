import { z } from "zod";

export const AddressSchema = z.string().regex(/^0x[0-9a-f]{40}$/, "address must be 0x + 40 lowercase hex");
export type Address = z.infer<typeof AddressSchema>;

/** L-1: every URL a snapshot or registry carries becomes a link in the UI, so only https is accepted. */
/** https scheme, a host (no userinfo), optional port, then path/query/fragment without whitespace */
const HTTPS_URL = /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;
export const isHttpsUrl = (u: string): boolean => HTTPS_URL.test(u);
export const HttpsUrlSchema = z.string().refine(isHttpsUrl, "must be an https URL");

/** C-37: 42161 (Arbitrum) appears only in incident replay datasets; live collection, discovery and RPC use LIVE_CHAIN_IDS. */
export const ChainIdSchema = z.union([z.literal(1), z.literal(8453), z.literal(42161)]);
export type ChainId = z.infer<typeof ChainIdSchema>;

/** Chains the live collector, wallet discovery and `LOOKTHROUGH_RPC_<chainId>` serve. */
export const LIVE_CHAIN_IDS = [1, 8453] as const;
export const LiveChainIdSchema = z.union([z.literal(1), z.literal(8453)]);
export type LiveChainId = z.infer<typeof LiveChainIdSchema>;
export const isLiveChainId = (c: number): c is LiveChainId => c === 1 || c === 8453;

export const IsoTimeSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, "UTC ISO-8601 with Z");
export type IsoTime = z.infer<typeof IsoTimeSchema>;

export const IsoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
export type IsoDate = z.infer<typeof IsoDateSchema>;

export const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "lowercase slug");

export const NODE_TYPES = [
  "wallet",
  "position",
  "venue",
  "market",
  "asset",
  "issuer",
  "oracle",
  "curator",
  "protocol",
  "chain",
  "opaque",
] as const;
export const NodeTypeSchema = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const NodeIdSchema = z
  .string()
  .regex(/^(wallet|position|venue|market|asset|issuer|oracle|curator|protocol|chain|opaque):\S+$/, "NodeId");
export type NodeId = z.infer<typeof NodeIdSchema>;

export const EdgeIdSchema = z.string().regex(/^[a-z_]+:\S+>\S+$/, "EdgeId kind:from>to");
export type EdgeId = z.infer<typeof EdgeIdSchema>;

export const FactIdSchema = z.string().min(1);
export type FactId = z.infer<typeof FactIdSchema>;

export const ConfidenceSchema = z.enum(["exact", "estimate", "bound", "unknown"]);
export type Confidence = z.infer<typeof ConfidenceSchema>;

/** Any displayed number. v=null means "no data"; f is always set. */
export const NumSchema = z.object({
  v: z.number().nullable(),
  f: FactIdSchema,
});
export type Num = z.infer<typeof NumSchema>;

const RANGE_EPS = 1e-9;

/** Number with a range (stress). low <= v <= high. */
export const RangeSchema = z
  .object({ v: z.number(), low: z.number(), high: z.number() })
  .refine((r) => r.low <= r.v + RANGE_EPS && r.v <= r.high + RANGE_EPS, "range must satisfy low <= v <= high");
export type Range = z.infer<typeof RangeSchema>;

/** Stable node id builders (§9.2). */
export const nodeId = {
  wallet: (label: string): NodeId => `wallet:${label}`,
  position: (slug: string): NodeId => `position:${slug}`,
  venue: (chainId: ChainId, address: Address): NodeId => `venue:${chainId}:${address}`,
  market: (chainId: ChainId, idOrAddress: string): NodeId => `market:${chainId}:${idOrAddress}`,
  asset: (chainId: ChainId, address: Address): NodeId => `asset:${chainId}:${address}`,
  oracle: (chainId: ChainId, address: Address): NodeId => `oracle:${chainId}:${address}`,
  issuer: (slug: string): NodeId => `issuer:${slug}`,
  curator: (slug: string): NodeId => `curator:${slug}`,
  protocol: (slug: string): NodeId => `protocol:${slug}`,
  chain: (chainId: ChainId): NodeId => `chain:${chainId}`,
  opaque: (slug: string): NodeId => `opaque:${slug}`,
};

export const edgeId = (kind: string, from: NodeId, to: NodeId): EdgeId => `${kind}:${from}>${to}`;
