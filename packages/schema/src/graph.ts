import { z } from "zod";
import {
  AddressSchema,
  ChainIdSchema,
  EdgeIdSchema,
  HttpsUrlSchema,
  NodeIdSchema,
  NodeTypeSchema,
  NumSchema,
} from "./primitives.ts";

export const FlagSchema = z.enum([
  "loop",
  "unknown-backing",
  "stale-registry",
  "fixed-oracle",
  "nav-oracle",
  "paused",
  "frozen",
  "pending-change",
  "source-error",
  "pooled-estimate",
]);
export type Flag = z.infer<typeof FlagSchema>;

export const NodeProtocolSchema = z.enum(["aave-v3", "morpho", "erc4626", "erc20"]);
export type NodeProtocol = z.infer<typeof NodeProtocolSchema>;

export const AssetKindSchema = z.enum([
  "fiat-stable",
  "crypto-stable",
  "synthetic",
  "lst",
  "wrapped",
  "vault-share",
  "rwa",
  "other",
]);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const OracleKindSchema = z.enum(["market", "nav", "fixed", "composite", "unknown"]);
export type OracleKind = z.infer<typeof OracleKindSchema>;

export const GraphNodeSchema = z.object({
  id: NodeIdSchema,
  type: NodeTypeSchema,
  label: z.string().min(1),
  chainId: ChainIdSchema.optional(),
  address: AddressSchema.optional(),
  symbol: z.string().optional(),
  /** Portfolio dollars passing through the node (look-through). */
  usd: NumSchema,
  /** Sankey column: wallet=0, position=1, venue=2, market=3, asset=4, backing=5+; -1 = side node, not a sankey column. */
  depth: z.number().int().min(-1),
  flags: z.array(FlagSchema),
  attrs: z.object({
    protocol: NodeProtocolSchema.optional(),
    assetKind: AssetKindSchema.optional(),
    oracleKind: OracleKindSchema.optional(),
    tvlUsd: NumSchema.optional(),
    supplyUsd: NumSchema.optional(),
    borrowUsd: NumSchema.optional(),
    collateralUsd: NumSchema.optional(),
    utilization: NumSchema.optional(),
    lltv: NumSchema.optional(),
    url: HttpsUrlSchema.optional(),
    llamaRiskUrl: HttpsUrlSchema.optional(),
    /** C-25 (R-7): registry price group of an asset ("eth", "btc", …) */
    priceGroup: z.string().optional(),
    /** C-24 (R-1): no registry record; `label` is the sanitized symbol or "Unknown token/curator/oracle" */
    unverified: z.boolean().optional(),
    /** C-24 (R-1): a placeholder node kept for stress targeting (opaque:unknown-…); the map may skip it */
    synthetic: z.boolean().optional(),
    /** C-23 (R-3): a venue whose composition is not read (generic ERC-4626, unmodelled Morpho V2 adapters) */
    unmapped: z.boolean().optional(),
    /** C-23 (R-5): shared pool of a pooled pseudo-market, e.g. "aave-v3:1"; see `graph.groups` */
    poolId: z.string().optional(),
    /** C-23: under 1% of the portfolio; the map may fold it into "others" */
    minor: z.boolean().optional(),
  }),
  /** C-24 (R-1): short form for map labels */
  shortLabel: z.string().optional(),
});
export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const ALLOCATION_EDGE_KINDS = ["holds", "deposits_into", "allocates_to", "backed_by"] as const;
export const DEPENDENCY_EDGE_KINDS = [
  "denominated_in",
  "collateralized_by",
  "priced_by",
  "issued_by",
  "curated_by",
  "runs_on",
  "lives_on",
] as const;

export const EdgeKindSchema = z.enum([...ALLOCATION_EDGE_KINDS, ...DEPENDENCY_EDGE_KINDS]);
export type EdgeKind = z.infer<typeof EdgeKindSchema>;

export const EdgeModeSchema = z.enum(["allocation", "dependency"]);
export type EdgeMode = z.infer<typeof EdgeModeSchema>;

export const GraphEdgeSchema = z
  .object({
    id: EdgeIdSchema,
    from: NodeIdSchema,
    to: NodeIdSchema,
    kind: EdgeKindSchema,
    mode: EdgeModeSchema,
    /** allocation only: share of the parent's dollars, 0..1 */
    share: NumSchema.nullable(),
    /** portfolio dollars along the edge */
    usd: NumSchema,
    /** true → excluded from the sankey layout, drawn as an arc */
    backEdge: z.boolean(),
    attrs: z.object({
      lltv: NumSchema.optional(),
      /** C-23: "unmapped" — the remainder of a venue whose composition is not read (drawn striped) */
      role: z.enum(["idle", "liquidity", "unmapped"]).optional(),
    }),
  })
  .refine((e) => e.id === `${e.kind}:${e.from}>${e.to}`, "edge id must be kind:from>to")
  .refine(
    (e) => e.mode === ((ALLOCATION_EDGE_KINDS as readonly string[]).includes(e.kind) ? "allocation" : "dependency"),
    "edge mode must match its kind",
  )
  .refine((e) => (e.mode === "allocation") === (e.share !== null), "share is set iff mode is allocation");
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

/** C-23 (R-5): display grouping; exposure math ignores it. The pool aggregates feed the pooled bound (R-8). */
export const GraphGroupSchema = z.object({
  /** "aave-v3:{chainId}" */
  id: z.string().min(1),
  kind: z.enum(["pooled-collateral"]),
  label: z.string(),
  /** the pooled pseudo-markets */
  memberNodeIds: z.array(NodeIdSchema),
  /** the reserves (venues) of the pool the portfolio is in */
  venueIds: z.array(NodeIdSchema),
  collateralUsd: NumSchema.optional(),
  debtUsd: NumSchema.optional(),
  liquidationThreshold: NumSchema.optional(),
});
export type GraphGroup = z.infer<typeof GraphGroupSchema>;

export const GraphSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  groups: z.array(GraphGroupSchema).optional(),
});
export type Graph = z.infer<typeof GraphSchema>;
