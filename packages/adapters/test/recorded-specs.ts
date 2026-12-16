import type { PositionSpec, WalletSpec } from "../src/types.ts";

/** Demo placeholder wallet: never a real user address. */
export const RECORDED_WALLET: WalletSpec = {
  id: "demo",
  label: "Demo wallet",
  address: "0x1111111111111111111111111111111111111111",
};

/** Public, well-known address used only for discovery recordings: Ethereum Foundation (etherscan.io label). */
export const DISCOVER_WALLET = "0x9fc3dc011b461664c835f2527fffb1169b3c213e";

export const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
export const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const WSTETH = "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0";
export const SUSDS = "0xa3931d71877c0e7a3148cb7eb4463524fec27fbd";
export const STEAKHOUSE_USDC = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb";
export const HYPERITHM_USDC = "0x093272c07700d3ca5301c3bf9b3a392624179e2f";

export const RECORDED_POSITIONS: PositionSpec[] = [
  { protocol: "aave-v3", id: "aave-usdc", wallet: "demo", chainId: 1, asset: USDC },
  { protocol: "morpho-vault-v1", id: "steakhouse-usdc", wallet: "demo", chainId: 1, vault: STEAKHOUSE_USDC },
  { protocol: "morpho-vault-v2", id: "hyperithm-usdc", wallet: "demo", chainId: 1, vault: HYPERITHM_USDC },
  { protocol: "erc4626", id: "sky-susds", wallet: "demo", chainId: 1, vault: SUSDS, protocolSlug: "sky" },
  { protocol: "erc20", id: "wsteth", wallet: "demo", chainId: 1, token: WSTETH },
  { protocol: "erc20", id: "usdc-base", wallet: "demo", chainId: 8453, token: USDC_BASE },
];

export const STETH_TOKEN = "0xae7ab96520de3a18e5e111b5eaab095312d7fe84";
export const FLUID_USDC = "0x9fb7b4477576fe5b32be4c1843afb1e55f251b33";
export const SYRUP_USDT = "0x356b8d89c1e1239cbbb9de4815c39a1474d5ba7d";

/** A8 recordings (fixtures/recorded/yield.json): the collect positions plus a rebasing token, Fluid and Maple. */
export const YIELD_POSITIONS: PositionSpec[] = [
  ...RECORDED_POSITIONS,
  { protocol: "erc20", id: "steth", wallet: "demo", chainId: 1, token: STETH_TOKEN },
  { protocol: "erc4626", id: "fluid-usdc", wallet: "demo", chainId: 1, vault: FLUID_USDC, protocolSlug: "fluid" },
  { protocol: "erc4626", id: "syrup-usdt", wallet: "demo", chainId: 1, vault: SYRUP_USDT, protocolSlug: "maple" },
];
