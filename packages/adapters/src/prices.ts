import type { Address, ChainId, Num, Registry } from "@lookthrough/schema";
import { aaveAddressesProviderAbi, aaveOracleAbi, chainlinkFeedAbi, erc20Abi, erc4626Abi } from "./abis.ts";
import {
  AAVE_V3_ADDRESSES_PROVIDER,
  CHAINLINK_ETH_FEEDS,
  CHAINLINK_ETH_USD,
  CHAINLINK_USD_FEEDS,
} from "./addresses.ts";
import type { FactBook } from "./facts.ts";
import type { RpcClient } from "./rpc.ts";

const STABLE_KINDS = new Set(["fiat-stable", "crypto-stable"]);
/** registry kinds whose single `asset` backing with share 1 is an ERC-4626 (or wrapper) rate */
const RATE_KINDS = new Set(["vault-share", "lst"]);
/** most nested rate hops (share → underlying → …) before the price is reported missing */
export const MAX_RATE_DEPTH = 4;

/**
 * USD prices at the snapshot block, first source that answers:
 * 1. the Aave v3 price oracle of the chain (Chainlink feeds, 8 decimals);
 * 2. a Chainlink USD feed for the token (`CHAINLINK_USD_FEEDS`, e.g. STETH / USD);
 * 3. a Chainlink ETH feed × the chain's ETH / USD feed (`CHAINLINK_ETH_FEEDS`, e.g. STETH / ETH);
 * 4. for a registry vault share or LST backed 1:1 by another asset: `convertToAssets(1 share)` × that asset's price;
 * 5. for registry stablecoins: $1 as an `assumption`.
 * Anything else is a null fact with confidence `unknown`. Every price is the fact `price:{chainId}:{asset}`.
 */
export class PriceBook {
  private readonly rpcs: Map<ChainId, RpcClient>;
  private readonly facts: FactBook;
  private readonly registry: Registry;
  private readonly cache = new Map<string, Promise<Num>>();
  private readonly oracles = new Map<ChainId, Promise<Address | null>>();

  constructor(rpcs: Map<ChainId, RpcClient>, facts: FactBook, registry: Registry) {
    this.rpcs = rpcs;
    this.facts = facts;
    this.registry = registry;
  }

  private oracle(chainId: ChainId): Promise<Address | null> {
    const cached = this.oracles.get(chainId);
    if (cached) return cached;
    const rpc = this.rpcs.get(chainId);
    const provider = AAVE_V3_ADDRESSES_PROVIDER[chainId];
    const p =
      rpc && provider
        ? rpc
            .readOne<Address>({ address: provider, abi: aaveAddressesProviderAbi, functionName: "getPriceOracle" })
            .then((r) => r.value.toLowerCase() as Address)
            .catch(() => null)
        : Promise.resolve(null);
    this.oracles.set(chainId, p);
    return p;
  }

  /** answer / 10^decimals of a Chainlink-compatible feed, as an rpc fact, or null when it does not answer sanely */
  private async feed(rpc: RpcClient, id: string, feed: Address, unit: "usd" | "ratio"): Promise<Num | null> {
    try {
      const [dec, round] = await rpc.read([
        { address: feed, abi: chainlinkFeedAbi, functionName: "decimals" },
        { address: feed, abi: chainlinkFeedAbi, functionName: "latestRoundData" },
      ]);
      if (!dec?.ok || !round?.ok) return null;
      const answer = (round.value as readonly bigint[])[1];
      const decimals = Number(dec.value);
      if (typeof answer !== "bigint" || answer <= 0n || !Number.isInteger(decimals) || decimals > 36) return null;
      return this.facts.rpc(id, Number(answer) / 10 ** decimals, unit, round.ref);
    } catch {
      return null;
    }
  }

  private async rate(rpc: RpcClient, chainId: ChainId, token: Address, underlying: Address): Promise<Num | null> {
    try {
      const [sd, ud] = await rpc.read([
        { address: token, abi: erc20Abi, functionName: "decimals" },
        { address: underlying, abi: erc20Abi, functionName: "decimals" },
      ]);
      if (!sd?.ok || !ud?.ok) return null;
      const [r] = await rpc.read([
        { address: token, abi: erc4626Abi, functionName: "convertToAssets", args: [10n ** BigInt(Number(sd.value))] },
      ]);
      if (!r?.ok || typeof r.value !== "bigint" || r.value <= 0n) return null;
      return this.facts.rpc(`rate:${chainId}:${token}`, Number(r.value) / 10 ** Number(ud.value), "ratio", r.ref);
    } catch {
      return null;
    }
  }

  /** USD price of one whole token. Fact id `price:{chainId}:{asset}`. */
  usd(chainId: ChainId, asset: Address, seen: ReadonlySet<string> = new Set()): Promise<Num> {
    const key = `${chainId}:${asset}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const id = `price:${key}`;
    const p = (async (): Promise<Num> => {
      const rpc = this.rpcs.get(chainId);
      const oracle = await this.oracle(chainId);
      if (rpc && oracle) {
        try {
          const [r] = await rpc.read([
            { address: oracle, abi: aaveOracleAbi, functionName: "getAssetPrice", args: [asset] },
          ]);
          if (r?.ok && typeof r.value === "bigint" && r.value > 0n)
            return this.facts.rpc(id, Number(r.value) / 1e8, "usd", r.ref);
        } catch {
          // fall through to the next source
        }
      }
      if (rpc) {
        const usdFeed = CHAINLINK_USD_FEEDS[chainId]?.[asset];
        const direct = usdFeed ? await this.feed(rpc, id, usdFeed, "usd") : null;
        if (direct) return direct;
        const ethFeed = CHAINLINK_ETH_FEEDS[chainId]?.[asset];
        const ethUsdFeed = CHAINLINK_ETH_USD[chainId];
        if (ethFeed && ethUsdFeed) {
          const inEth = await this.feed(rpc, `chainlink:${chainId}:${ethFeed}.answer`, ethFeed, "ratio");
          const ethUsd = inEth
            ? await this.feed(rpc, `chainlink:${chainId}:${ethUsdFeed}.answer`, ethUsdFeed, "usd")
            : null;
          if (inEth?.v != null && ethUsd?.v != null) {
            return this.facts.derive(id, inEth.v * ethUsd.v, "usd", "Chainlink token/ETH × ETH/USD", [
              inEth.f,
              ethUsd.f,
            ]);
          }
        }
      }
      const record = this.registry.assets.find((a) => a.chainId === chainId && a.address === asset);
      const backing = record?.backing.length === 1 ? record.backing[0] : undefined;
      if (rpc && record && RATE_KINDS.has(record.kind) && backing?.target.kind === "asset" && backing.share === 1) {
        const underlying = backing.target.address;
        const ukey = `${chainId}:${underlying}`;
        // ancestors are checked before the cache: a cached pending price of an ancestor would deadlock a cycle
        if (ukey !== key && !seen.has(ukey) && seen.size < MAX_RATE_DEPTH) {
          const [rate, base] = await Promise.all([
            this.rate(rpc, chainId, asset, underlying),
            this.usd(chainId, underlying, new Set([...seen, key])),
          ]);
          if (rate?.v != null && base.v !== null) {
            return this.facts.derive(id, rate.v * base.v, "usd", "convertToAssets(1 share) × underlying priceUsd", [
              rate.f,
              base.f,
            ]);
          }
        }
      }
      if (record && STABLE_KINDS.has(record.kind)) {
        return this.facts.assumption(id, 1, "usd", "stablecoin-par", `${record.symbol} priced at $1: no oracle price`);
      }
      return this.facts.missing(id, "usd", "no USD price source for this asset");
    })();
    this.cache.set(key, p);
    return p;
  }
}

export const toUnits = (raw: bigint, decimals: number): number => Number(raw) / 10 ** decimals;
