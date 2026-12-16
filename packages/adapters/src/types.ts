import type {
  Address,
  ChainId,
  MarketInput,
  Num,
  PositionInput,
  Registry,
  SourceHealth,
  TokenMetaInput,
  VenueInput,
} from "@lookthrough/schema";
import { HttpsUrlSchema } from "@lookthrough/schema";
import { z } from "zod";
import type { FactBook } from "./facts.ts";
import type { HttpClient } from "./http.ts";
import type { PriceBook } from "./prices.ts";
import type { RpcClient } from "./rpc.ts";

const AddressString = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((s) => s.toLowerCase() as Address);
const Slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const Chain = z.union([z.literal(1), z.literal(8453)]);

/** One position to collect. The token address is the address the wallet holds. */
export const PositionSpecSchema = z.discriminatedUnion("protocol", [
  z.object({
    protocol: z.literal("aave-v3"),
    id: Slug,
    label: z.string().optional(),
    wallet: Slug,
    chainId: Chain,
    /** underlying reserve asset, e.g. USDC */
    asset: AddressString,
  }),
  z.object({
    protocol: z.enum(["morpho-vault-v1", "morpho-vault-v2"]),
    id: Slug,
    label: z.string().optional(),
    wallet: Slug,
    chainId: Chain,
    vault: AddressString,
  }),
  z.object({
    protocol: z.literal("erc4626"),
    id: Slug,
    label: z.string().optional(),
    wallet: Slug,
    chainId: Chain,
    vault: AddressString,
    /** governing protocol for the `runs_on` edge, e.g. "sky" */
    protocolSlug: Slug.default("erc4626"),
    url: HttpsUrlSchema.optional(),
  }),
  z.object({
    protocol: z.literal("erc20"),
    id: Slug,
    label: z.string().optional(),
    wallet: Slug,
    chainId: Chain,
    token: AddressString,
  }),
]);
export type PositionSpec = z.infer<typeof PositionSpecSchema>;

export const WalletSpecSchema = z.object({ id: Slug, label: z.string(), address: AddressString });
export type WalletSpec = z.infer<typeof WalletSpecSchema>;

/** Everything one adapter run needs; all I/O goes through `rpc` and `http`. */
export type AdapterContext = {
  chainId: ChainId;
  rpc: RpcClient;
  http: HttpClient;
  facts: FactBook;
  prices: PriceBook;
  registry: Registry;
  wallet: WalletSpec;
  log: (line: string) => void;
  now: () => Date;
  /** per-collect memo shared by adapters (markets, token metadata) */
  cache: Map<string, Promise<unknown>>;
  /** on-chain token metadata seen during the collect, keyed `{chainId}:{address}` (C-16) */
  tokens: Map<string, TokenMetaInput>;
  /** curator names from the Morpho API for curators without a registry record, keyed `{chainId}:{address}` (C-22) */
  curators?: Map<string, { slug: string; name: string }>;
};

/**
 * How the yield phase reads this position's price of growth (share price or income index) at a past block (A8).
 * vault: convertToAssets(10^shareDecimals) / 10^assetDecimals; aave: Pool.getReserveNormalizedIncome(asset) / 1e27;
 * rebasing: stETH getPooledEthByShares(1e18) / 1e18. `price` is the current value, `morpho` the REST route of a
 * Morpho vault (state/history).
 */
export type YieldRead =
  | { kind: "vault"; vault: Address; shareDecimals: number; assetDecimals: number; morpho?: "vaults-v1" | "vaults-v2" }
  | { kind: "aave"; pool: Address; asset: Address }
  | { kind: "rebasing"; token: Address };

export type AdapterOutput = {
  position: PositionInput;
  /** A8: how to read the growth price in the past; absent → no realised yield */
  yieldRead?: { read: YieldRead; price: Num };
  venue: VenueInput | null;
  markets: MarketInput[];
  sources: SourceHealth[];
};

export type Adapter<S extends PositionSpec = PositionSpec> = (spec: S, ctx: AdapterContext) => Promise<AdapterOutput>;

/** Address of the token a spec holds (used for source ids and fallbacks). */
export function specToken(spec: PositionSpec): Address {
  switch (spec.protocol) {
    case "aave-v3":
      return spec.asset;
    case "erc20":
      return spec.token;
    default:
      return spec.vault;
  }
}
