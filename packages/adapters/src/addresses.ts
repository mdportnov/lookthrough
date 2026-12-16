import type { Address, ChainId } from "@lookthrough/schema";

/**
 * Aave v3 PoolAddressesProvider per chain (bgd-labs/aave-address-book: AaveV3Ethereum, AaveV3Base).
 * Pool, data provider and price oracle are resolved from it at the snapshot block.
 */
export const AAVE_V3_ADDRESSES_PROVIDER: Partial<Record<ChainId, Address>> = {
  1: "0x2f39d218133afab8f2b819b1066c7e434ad94e9e",
  8453: "0xe20fcbdbffc4dd138ce8b2e6fbb6cb49777ad64d",
};

export const MORPHO_API = "https://api.morpho.org/v0";

/** Morpho's "idle market" has no collateral and no oracle. */
export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

export const CHAIN_SLUG: Record<ChainId, string> = { 1: "ethereum", 8453: "base", 42161: "arbitrum" };

/** stETH (Lido) on Ethereum: not an Aave v3 reserve, so the AaveOracle has no price for it. */
export const STETH: Address = "0xae7ab96520de3a18e5e111b5eaab095312d7fe84";

/**
 * Chainlink feeds quoted in USD, used when the AaveOracle has no price (data.chain.link, "STETH / USD").
 * Keyed by chain, then by the token they price.
 */
export const CHAINLINK_USD_FEEDS: Partial<Record<ChainId, Record<Address, Address>>> = {
  1: { [STETH]: "0xcfe54b5cd566ab89272946f602d76ea879cab4a8" },
};

/** Chainlink feeds quoted in ETH ("STETH / ETH"), multiplied by the chain's ETH / USD feed: second fallback. */
export const CHAINLINK_ETH_FEEDS: Partial<Record<ChainId, Record<Address, Address>>> = {
  1: { [STETH]: "0x86392dc19c0b719886221c78ab11eb8cf5c52812" },
};

/** Chainlink "ETH / USD" per chain. */
export const CHAINLINK_ETH_USD: Partial<Record<ChainId, Address>> = {
  1: "0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419",
};
