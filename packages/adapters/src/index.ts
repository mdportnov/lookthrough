export { AAVE_MIN_COLLATERAL_SHARE, aaveV3Adapter } from "./aave-v3.ts";
export { AAVE_V3_ADDRESSES_PROVIDER, MORPHO_API } from "./addresses.ts";
export { type CollectOptions, collect, runAdapter } from "./collect.ts";
export {
  DISCOVERY_CHAINS,
  DISCOVERY_STAGES,
  type DiscoverOptions,
  type DiscoveryResult,
  type DiscoveryStageId,
  DUST_USD,
  discoverPositions,
  type StageEvent,
} from "./discover.ts";
export { erc20Adapter } from "./erc20.ts";
export { erc4626Adapter, readVault } from "./erc4626.ts";
export { FactBook } from "./facts.ts";
export { createHttpClient, type FetchLike, type HttpClient, HttpError, httpKey, replayFetch } from "./http.ts";
export { fetchMarket, morphoAdapter, resolveCurator } from "./morpho.ts";
export { PriceBook } from "./prices.ts";
export { loadRegistry, REGISTRY_FILES, RegistryError, validateRegistry } from "./registry.ts";
export {
  createRpcClient,
  isNoArchive,
  isNoArchiveError,
  jsonRpcError,
  jsonRpcRequest,
  type RequestFn,
  type RpcClient,
  RpcError,
  type RpcErrorInfo,
  type RpcErrorKind,
  recordingRequest,
  replayRequest,
  rpcErrorInfo,
  rpcKey,
} from "./rpc.ts";
export {
  type Adapter,
  type AdapterContext,
  type AdapterOutput,
  type PositionSpec,
  PositionSpecSchema,
  specToken,
  type WalletSpec,
  WalletSpecSchema,
  type YieldRead,
} from "./types.ts";

export {
  BLOCK_TIME,
  blockAt,
  createYieldCache,
  type HistoryLookup,
  type HistoryPoint,
  type HistoryQuery,
  LLAMA_TTL_MS,
  MAPLE_SCALE,
  pastCall,
  REFERENCE_USDC,
  type YieldCache,
  YieldPhase,
} from "./yield.ts";

export const ADAPTERS = ["aave-v3", "morpho-vault-v1", "morpho-vault-v2", "erc4626", "erc20"] as const;
