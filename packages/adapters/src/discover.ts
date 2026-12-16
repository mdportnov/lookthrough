import { entityLabel, MAX_NAME_LENGTH, sanitizeLabel } from "@lookthrough/core";
import {
  type Address,
  type ChainId,
  type DiscoveredPosition,
  isLiveChainId,
  type LiveChainId,
  type Registry,
} from "@lookthrough/schema";
import { aaveAddressesProviderAbi, aaveDataProviderAbi, erc20Abi, erc4626Abi } from "./abis.ts";
import { AAVE_V3_ADDRESSES_PROVIDER, MORPHO_API } from "./addresses.ts";
import { FactBook } from "./facts.ts";
import { createHttpClient, type FetchLike, type HttpClient, isoNow } from "./http.ts";
import { PriceBook } from "./prices.ts";
import { createRpcClient, type RequestFn, type RpcClient } from "./rpc.ts";
import type { AdapterContext, PositionSpec, WalletSpec } from "./types.ts";
import { SafeError, safeErrorText, tokenMeta } from "./util.ts";

/** Stage ids of wallet discovery, in order (R-11). */
export const DISCOVERY_STAGES = ["aave-v3:1", "aave-v3:8453", "morpho", "erc4626", "erc20"] as const;
export type DiscoveryStageId = (typeof DISCOVERY_STAGES)[number];
export const DISCOVERY_CHAINS: readonly LiveChainId[] = [1, 8453];
/** Positions worth less than this are dust: not added to the config. */
export const DUST_USD = 1;

export type StageEvent = {
  id: DiscoveryStageId;
  status: "running" | "done" | "failed";
  found: number | null;
  error: string | null;
  discovered: DiscoveredPosition[];
};

export type DiscoverOptions = {
  address: Address;
  walletId: string;
  registry: Registry;
  rpc: (chainId: ChainId) => RequestFn | null;
  fetch?: FetchLike;
  /** pin chains to these blocks (replay) */
  blocks?: Partial<Record<ChainId, number>>;
  now?: () => Date;
  log?: (line: string) => void;
  onStage?: (e: StageEvent) => void;
  httpRetries?: number;
  httpBackoffMs?: number;
  /** position ids already taken (the config's), so new ids stay unique */
  takenIds?: ReadonlySet<string>;
};

export type DiscoveryResult = {
  positions: PositionSpec[];
  discovered: DiscoveredPosition[];
  ignoredDust: number;
  failedStages: DiscoveryStageId[];
  /** block each chain was read at */
  blocks: Record<string, number>;
};

type Found = { spec: PositionSpec; discovered: Omit<DiscoveredPosition, "id"> };

const MORPHO_PAGES = 10;
/** decimal uint256 as the Morpho API writes it */
const UINT = /^\d{1,78}$/;
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "position";

type MorphoUserPosition = { chain_id: number; vault_address: string; shares: string; assets: string };
type MorphoVaultMeta = { name?: unknown; asset?: { address?: unknown; decimals?: unknown } };

/**
 * Find a wallet's positions (C-21, R-11): Aave v3 reserves with an aToken balance (every reserve of Ethereum and
 * Base, one multicall of getUserReserveData), Morpho V1/V2 vault positions from the Morpho REST API, balances of the
 * ERC-4626 vaults in registry/venues.yaml and of registry tokens. Values use the same PriceBook as a collect; a
 * position under DUST_USD is dropped and counted. A failing stage is reported and the others still run.
 */
export async function discoverPositions(opts: DiscoverOptions): Promise<DiscoveryResult> {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => {});
  const facts = new FactBook(isoNow(now()));
  const http = createHttpClient({
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    retries: opts.httpRetries ?? 2,
    backoffMs: opts.httpBackoffMs ?? 1000,
    now,
  });
  const rpcs = new Map<ChainId, RpcClient>();
  const chainErrors = new Map<ChainId, string>();
  for (const chainId of DISCOVERY_CHAINS) {
    const request = opts.rpc(chainId);
    if (!request) {
      chainErrors.set(chainId, `no RPC for chain ${chainId}`);
      continue;
    }
    try {
      rpcs.set(chainId, await createRpcClient(chainId, request, opts.blocks?.[chainId]));
    } catch (e) {
      chainErrors.set(chainId, safeErrorText(e));
    }
  }
  const prices = new PriceBook(rpcs, facts, opts.registry);
  const wallet: WalletSpec = { id: opts.walletId, label: opts.walletId, address: opts.address };
  const cache = new Map<string, Promise<unknown>>();
  const ctxFor = (chainId: ChainId): AdapterContext => {
    const rpc = rpcs.get(chainId);
    if (!rpc) throw new SafeError(chainErrors.get(chainId) ?? `no RPC for chain ${chainId}`);
    return {
      chainId,
      rpc,
      http,
      facts,
      prices,
      registry: opts.registry,
      wallet,
      log,
      now,
      cache,
      tokens: new Map(),
    };
  };
  const usd = async (chainId: ChainId, asset: Address, amount: number): Promise<number | null> => {
    const p = await prices.usd(chainId, asset);
    return p.v === null ? null : amount * p.v;
  };

  const taken = new Set(opts.takenIds ?? []);
  const all: DiscoveredPosition[] = [];
  const specs: PositionSpec[] = [];
  let ignoredDust = 0;
  const failedStages: DiscoveryStageId[] = [];
  const claimId = (base: string) => {
    let id = slug(base);
    for (let i = 2; taken.has(id); i++) id = `${slug(base)}-${i}`;
    taken.add(id);
    return id;
  };
  const seen = new Set<string>();

  const stages: Record<DiscoveryStageId, () => Promise<Found[]>> = {
    "aave-v3:1": () => discoverAave(ctxFor(1), usd),
    "aave-v3:8453": () => discoverAave(ctxFor(8453), usd),
    morpho: () => discoverMorpho(http, rpcs, opts, usd),
    erc4626: () => discoverVaults(rpcs, ctxFor, opts.registry, usd),
    erc20: () => discoverTokens(rpcs, ctxFor, opts.registry, usd),
  };

  for (const id of DISCOVERY_STAGES) {
    opts.onStage?.({ id, status: "running", found: null, error: null, discovered: [] });
    try {
      const found = await stages[id]();
      const kept: DiscoveredPosition[] = [];
      for (const f of found) {
        const key =
          f.spec.protocol === "aave-v3"
            ? `aave:${f.spec.chainId}:${f.spec.asset}`
            : `token:${f.spec.chainId}:${"vault" in f.spec ? f.spec.vault : f.spec.token}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (f.discovered.valueUsd !== null && f.discovered.valueUsd < DUST_USD) {
          ignoredDust += 1;
          continue;
        }
        const pid = claimId(f.spec.id);
        const spec = { ...f.spec, id: pid } as PositionSpec;
        specs.push(spec);
        const d: DiscoveredPosition = { id: pid, ...f.discovered };
        kept.push(d);
        all.push(d);
      }
      opts.onStage?.({ id, status: "done", found: kept.length, error: null, discovered: kept });
    } catch (e) {
      const error = safeErrorText(e);
      log(`discover: ${id} failed: ${error}`);
      failedStages.push(id);
      opts.onStage?.({ id, status: "failed", found: null, error, discovered: [] });
    }
  }
  const blocks: Record<string, number> = {};
  for (const [chainId, rpc] of rpcs) blocks[String(chainId)] = rpc.block;
  return { positions: specs, discovered: all, ignoredDust, failedStages, blocks };
}

type Usd = (chainId: ChainId, asset: Address, amount: number) => Promise<number | null>;

async function discoverAave(ctx: AdapterContext, usd: Usd): Promise<Found[]> {
  const chainId = ctx.chainId;
  if (!isLiveChainId(chainId)) return [];
  const provider = AAVE_V3_ADDRESSES_PROVIDER[chainId];
  if (!provider) return [];
  const dp = (
    await ctx.rpc.readOne<string>({
      address: provider,
      abi: aaveAddressesProviderAbi,
      functionName: "getPoolDataProvider",
    })
  ).value.toLowerCase() as Address;
  const list = await ctx.rpc.readOne<readonly { symbol: string; tokenAddress: string }[]>({
    address: dp,
    abi: aaveDataProviderAbi,
    functionName: "getAllReservesTokens",
  });
  const reserves = list.value.map((r) => r.tokenAddress.toLowerCase() as Address);
  const reads = await ctx.rpc.read(
    reserves.map((asset) => ({
      address: dp,
      abi: aaveDataProviderAbi,
      functionName: "getUserReserveData",
      args: [asset, ctx.wallet.address],
    })),
  );
  const held = reserves.filter((_, i) => {
    const r = reads[i];
    return r?.ok && ((r.value as readonly bigint[])[0] ?? 0n) > 0n;
  });
  if (held.length === 0) return [];
  const meta = await tokenMeta(ctx, held);
  const out: Found[] = [];
  for (const asset of held) {
    const i = reserves.indexOf(asset);
    const r = reads[i];
    const raw = r?.ok ? ((r.value as readonly bigint[])[0] ?? 0n) : 0n;
    const m = meta.get(asset);
    if (m?.decimals == null) continue;
    const symbol = m.symbol;
    const label = entityLabel({ kind: "aave-reserve", chainId, assetSymbol: symbol });
    out.push({
      spec: {
        protocol: "aave-v3",
        id: `aave-${symbol}${chainId === 1 ? "" : "-base"}`,
        wallet: ctx.wallet.id,
        chainId,
        asset,
      },
      discovered: {
        protocol: "aave-v3",
        chainId,
        label,
        valueUsd: await usd(chainId, asset, Number(raw) / 10 ** m.decimals),
      },
    });
  }
  return out;
}

async function discoverMorpho(
  http: HttpClient,
  rpcs: Map<ChainId, RpcClient>,
  opts: DiscoverOptions,
  usd: Usd,
): Promise<Found[]> {
  const out: Found[] = [];
  for (const version of ["v1", "v2"] as const) {
    let cursor: string | null = null;
    for (let page = 0; page < MORPHO_PAGES; page++) {
      const qs: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const res = await http.getJson<{ data: MorphoUserPosition[]; cursor: string | null }>(
        `${MORPHO_API}/vaults-${version}/users/${opts.address}/positions${qs}`,
      );
      if (!Array.isArray(res.body?.data)) throw new SafeError("Morpho API returned a malformed position list");
      for (const p of res.body.data) {
        const chainId = p.chain_id;
        if (!isLiveChainId(chainId) || !rpcs.has(chainId)) continue;
        const vault = String(p.vault_address).toLowerCase();
        if (!/^0x[0-9a-f]{40}$/.test(vault)) throw new SafeError("Morpho API returned a malformed vault address");
        if (!UINT.test(String(p.shares)) || !UINT.test(String(p.assets))) {
          throw new SafeError("Morpho API returned a malformed position amount");
        }
        if (BigInt(p.shares) === 0n) continue;
        const meta = await http.getJson<{ data: MorphoVaultMeta }>(
          `${MORPHO_API}/vaults-${version}/${chainId}:${vault}`,
        );
        const asset = String(meta.body.data.asset?.address ?? "").toLowerCase() as Address;
        const decimals = Number(meta.body.data.asset?.decimals);
        const symbol =
          opts.registry.assets.find((a) => a.chainId === chainId && a.address === asset)?.symbol ?? "asset";
        const name = sanitizeLabel(meta.body.data.name, MAX_NAME_LENGTH);
        const value =
          /^0x[0-9a-f]{40}$/.test(asset) && Number.isInteger(decimals) && decimals >= 0 && decimals <= 36
            ? await usd(chainId, asset, Number(p.assets) / 10 ** decimals)
            : null;
        const protocol = version === "v1" ? "morpho-vault-v1" : "morpho-vault-v2";
        out.push({
          spec: { protocol, id: `morpho-${name ?? vault.slice(2, 10)}`, wallet: opts.walletId, chainId, vault },
          discovered: {
            protocol,
            chainId,
            label: entityLabel({ kind: "morpho-vault", chainId, assetSymbol: symbol, name, address: vault }),
            valueUsd: value,
          },
        });
      }
      cursor = res.body.cursor ?? null;
      if (!cursor) break;
    }
  }
  return out;
}

async function discoverVaults(
  rpcs: Map<ChainId, RpcClient>,
  ctxFor: (chainId: ChainId) => AdapterContext,
  registry: Registry,
  usd: Usd,
): Promise<Found[]> {
  const out: Found[] = [];
  for (const chainId of DISCOVERY_CHAINS) {
    if (!rpcs.has(chainId)) continue;
    const ctx = ctxFor(chainId);
    // Morpho vaults in venues.yaml carry only a name and a yield pool; Morpho discovery finds them
    const vaults = (registry.venues ?? []).filter((v) => v.chainId === chainId && v.protocolSlug !== "morpho");
    if (vaults.length === 0) continue;
    const reads = await ctx.rpc.read(
      vaults.flatMap((v) => [
        { address: v.address, abi: erc4626Abi, functionName: "balanceOf", args: [ctx.wallet.address] },
        { address: v.address, abi: erc4626Abi, functionName: "asset" },
      ]),
    );
    const held: { v: (typeof vaults)[number]; bal: bigint; asset: Address }[] = [];
    for (const [i, v] of vaults.entries()) {
      const bal = reads[2 * i];
      const asset = reads[2 * i + 1];
      if (bal?.ok && asset?.ok && (bal.value as bigint) > 0n) {
        held.push({ v, bal: bal.value as bigint, asset: String(asset.value).toLowerCase() as Address });
      }
    }
    if (held.length === 0) continue;
    const conv = await ctx.rpc.read(
      held.map((x) => ({
        address: x.v.address,
        abi: erc4626Abi,
        functionName: "convertToAssets",
        args: [x.bal],
      })),
    );
    const assets = held.map((x) => x.asset);
    const meta = await tokenMeta(ctx, assets);
    for (const [i, x] of held.entries()) {
      const asset = assets[i] as Address;
      const dec = meta.get(asset)?.decimals;
      const c = conv[i];
      const value = c?.ok && dec != null ? await usd(chainId, asset, Number(c.value as bigint) / 10 ** dec) : null;
      out.push({
        spec: {
          protocol: "erc4626",
          id: x.v.shortName.startsWith(x.v.protocolSlug) ? x.v.shortName : `${x.v.protocolSlug}-${x.v.shortName}`,
          wallet: ctx.wallet.id,
          chainId,
          vault: x.v.address,
          protocolSlug: x.v.protocolSlug,
        } as PositionSpec,
        discovered: { protocol: "erc4626", chainId, label: x.v.name, valueUsd: value },
      });
    }
  }
  return out;
}

async function discoverTokens(
  rpcs: Map<ChainId, RpcClient>,
  ctxFor: (chainId: ChainId) => AdapterContext,
  registry: Registry,
  usd: Usd,
): Promise<Found[]> {
  const out: Found[] = [];
  const vaults = new Set((registry.venues ?? []).map((v) => `${v.chainId}:${v.address}`));
  for (const chainId of DISCOVERY_CHAINS) {
    if (!rpcs.has(chainId)) continue;
    const ctx = ctxFor(chainId);
    const tokens = registry.assets.filter((a) => a.chainId === chainId && !vaults.has(`${chainId}:${a.address}`));
    if (tokens.length === 0) continue;
    const reads = await ctx.rpc.read(
      tokens.flatMap((t) => [
        { address: t.address, abi: erc20Abi, functionName: "balanceOf", args: [ctx.wallet.address] },
        { address: t.address, abi: erc20Abi, functionName: "decimals" },
      ]),
    );
    for (const [i, t] of tokens.entries()) {
      const bal = reads[2 * i];
      const dec = reads[2 * i + 1];
      if (!bal?.ok || !dec?.ok || (bal.value as bigint) <= 0n) continue;
      const amount = Number(bal.value as bigint) / 10 ** Number(dec.value);
      out.push({
        spec: {
          protocol: "erc20",
          id: `${t.symbol}${chainId === 1 ? "" : "-base"}`,
          wallet: ctx.wallet.id,
          chainId,
          token: t.address,
        } as PositionSpec,
        discovered: {
          protocol: "erc20",
          chainId,
          label: entityLabel({ kind: "erc20", chainId, assetSymbol: t.symbol }),
          valueUsd: await usd(chainId, t.address as Address, amount),
        },
      });
    }
  }
  return out;
}
