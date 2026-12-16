import { maskAddress } from "@lookthrough/core";
import type {
  ChainId,
  CollectInputs,
  PositionInput,
  Registry,
  SourceHealth,
  TokenMetaInput,
} from "@lookthrough/schema";
import { aaveV3Adapter } from "./aave-v3.ts";
import { erc20Adapter } from "./erc20.ts";
import { erc4626Adapter } from "./erc4626.ts";
import { FactBook } from "./facts.ts";
import { createHttpClient, type FetchLike, isoNow } from "./http.ts";
import { morphoAdapter } from "./morpho.ts";
import { PriceBook } from "./prices.ts";
import { createRpcClient, type RequestFn, type RpcClient } from "./rpc.ts";
import { type AdapterContext, type AdapterOutput, type PositionSpec, specToken, type WalletSpec } from "./types.ts";
import { failedSource } from "./util.ts";
import { type HistoryLookup, type YieldCache, YieldPhase } from "./yield.ts";

export type CollectOptions = {
  wallets: WalletSpec[];
  positions: PositionSpec[];
  registry: Registry;
  /** JSON-RPC transport per chain; null → chain not configured */
  rpc: (chainId: ChainId) => RequestFn | null;
  fetch?: FetchLike;
  /** pin chains to these blocks (replay); otherwise the latest block at collect time */
  blocks?: Partial<Record<ChainId, number>>;
  now?: () => Date;
  log?: (line: string) => void;
  httpRetries?: number;
  httpBackoffMs?: number;
  /** A8: the server's own history of growth prices (first realised-yield source) */
  history?: HistoryLookup;
  /** A8: kept by the server across collects (DefiLlama /pools at most every 6 h) */
  yieldCache?: YieldCache;
  /** C-30: config.apyRef overrides the Aave v3 USDC reference rate */
  reference?: { apyRef?: number };
};

export function runAdapter(spec: PositionSpec, ctx: AdapterContext): Promise<AdapterOutput> {
  switch (spec.protocol) {
    case "aave-v3":
      return aaveV3Adapter(spec, ctx);
    case "morpho-vault-v1":
    case "morpho-vault-v2":
      return morphoAdapter(spec, ctx);
    case "erc4626":
      return erc4626Adapter(spec, ctx);
    case "erc20":
      return erc20Adapter(spec, ctx);
  }
}

/** A position whose source failed: kept in the graph with null values so it carries the `source-error` flag. */
function failedPosition(spec: PositionSpec, facts: FactBook, error: string): PositionInput {
  const token = specToken(spec);
  const note = `source failed: ${error}`;
  return {
    id: spec.id,
    label: spec.label ?? spec.id,
    wallet: spec.wallet,
    protocol: spec.protocol,
    chainId: spec.chainId,
    tokenAddress: token,
    venueAddress: null,
    denomAssetAddress: token,
    balanceToken: facts.missing(`pos:${spec.id}.balanceToken`, "token", note),
    valueUsd: facts.missing(`pos:${spec.id}.valueUsd`, "usd", note),
    sharePrice: null,
    apy: {
      stated: null,
      base: null,
      reward: null,
      realized7d: null,
      realized30d: null,
      realizedSource: null,
      kind: "unknown",
    },
  };
}

/**
 * Collect every configured position at one block per chain. A failing source yields `SourceHealth.ok = false`
 * and a null-valued position; the others are still collected.
 */
export async function collect(opts: CollectOptions): Promise<CollectInputs> {
  const now = opts.now ?? (() => new Date());
  const log = opts.log ?? (() => {});
  const collectedAt = isoNow(now());
  const facts = new FactBook(collectedAt);
  const http = createHttpClient({
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
    retries: opts.httpRetries ?? 3,
    backoffMs: opts.httpBackoffMs ?? 1500,
    now,
  });

  const chains = [...new Set(opts.positions.map((p) => p.chainId))].sort((a, b) => a - b);
  const rpcs = new Map<ChainId, RpcClient>();
  const chainErrors = new Map<ChainId, string>();
  for (const chainId of chains) {
    const request = opts.rpc(chainId);
    if (!request) {
      chainErrors.set(chainId, `no RPC configured for chain ${chainId}`);
      continue;
    }
    try {
      rpcs.set(chainId, await createRpcClient(chainId, request, opts.blocks?.[chainId]));
    } catch (e) {
      chainErrors.set(chainId, e instanceof Error ? e.message : String(e));
    }
  }
  const prices = new PriceBook(rpcs, facts, opts.registry);
  const cache = new Map<string, Promise<unknown>>();
  const tokens = new Map<string, TokenMetaInput>();
  const curators = new Map<string, { slug: string; name: string }>();
  const wallets = new Map(opts.wallets.map((w) => [w.id, w]));

  const outputs = await Promise.all(
    opts.positions.map(async (spec): Promise<AdapterOutput | { failed: PositionInput; source: SourceHealth }> => {
      const sourceId = `${spec.protocol}:${spec.chainId}:${specToken(spec)}`;
      const label = spec.label ?? spec.id;
      const wallet = wallets.get(spec.wallet);
      const rpc = rpcs.get(spec.chainId);
      const fail = (error: unknown) => {
        const source = failedSource(sourceId, label, error);
        log(`collect: ${spec.id} failed: ${source.error}`);
        return { failed: failedPosition(spec, facts, source.error ?? "error"), source };
      };
      if (!wallet) return fail(new Error(`unknown wallet "${spec.wallet}"`));
      if (!rpc) return fail(new Error(chainErrors.get(spec.chainId) ?? "no RPC"));
      log(`collect: ${spec.id} (${spec.protocol}, chain ${spec.chainId}, wallet ${maskAddress(wallet.address)})`);
      try {
        return await runAdapter(spec, {
          chainId: spec.chainId,
          rpc,
          http,
          facts,
          prices,
          registry: opts.registry,
          wallet,
          log,
          now,
          cache,
          tokens,
          curators,
        });
      } catch (e) {
        return fail(e);
      }
    }),
  );

  // ── A8 yield phase: stated, realised, reference rate, Fluid exit limits ───────────────────
  const yieldPhase = new YieldPhase({
    registry: opts.registry,
    facts,
    http,
    prices,
    rpcs,
    request: (chainId) => opts.rpc(chainId),
    collectedAt,
    now,
    log,
    ...(opts.history ? { history: opts.history } : {}),
    ...(opts.yieldCache ? { cache: opts.yieldCache } : {}),
    ...(opts.reference ? { reference: opts.reference } : {}),
  });
  await Promise.all(outputs.map((out) => ("failed" in out ? undefined : yieldPhase.apply(out))));
  const reference = rpcs.size > 0 ? await yieldPhase.reference([...rpcs.keys()]) : {};

  const positions: PositionInput[] = [];
  const venues = new Map<string, CollectInputs["venues"][number]>();
  const markets = new Map<string, CollectInputs["markets"][number]>();
  const sources = new Map<string, SourceHealth>();
  for (const out of outputs) {
    if ("failed" in out) {
      positions.push(out.failed);
      sources.set(out.source.id, out.source);
      continue;
    }
    positions.push(out.position);
    if (out.venue) venues.set(`${out.venue.chainId}:${out.venue.address}`, out.venue);
    for (const m of out.markets) markets.set(`${m.chainId}:${m.key}`, m);
    for (const s of out.sources) if (!sources.has(s.id) || !s.ok) sources.set(s.id, s);
  }
  for (const s of yieldPhase.sources()) sources.set(s.id, s);
  const blocks: Record<string, number> = {};
  for (const [chainId, rpc] of rpcs) blocks[String(chainId)] = rpc.block;

  return {
    schemaVersion: "1.0",
    collectedAt,
    synthetic: false,
    wallets: opts.wallets.map((w) => ({ id: w.id, label: w.label, address: w.address })),
    blocks,
    positions,
    venues: [...venues.values()],
    markets: [...markets.values()],
    facts: facts.store.sorted(),
    sources: [...sources.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    ...(Object.keys(reference).length > 0 ? { reference: { usd: reference } } : {}),
    ...(tokens.size > 0
      ? { tokens: Object.fromEntries([...tokens.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }
      : {}),
    ...(curators.size > 0
      ? { curators: Object.fromEntries([...curators.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) }
      : {}),
  };
}
