import { collect, createYieldCache, loadRegistry, type RequestFn, type YieldCache } from "@lookthrough/adapters";
import { buildSnapshot } from "@lookthrough/core";
import { type ChainId, CollectInputsSchema, type Snapshot } from "@lookthrough/schema";
import type { Config } from "./config.ts";
import { rpcRequest } from "./rpc.ts";
import { type SnapshotStore, SnapshotValidationError } from "./store.ts";

export type CollectDeps = {
  env?: Record<string, string | undefined>;
  rpc?: (chainId: ChainId) => RequestFn | null;
  fetch?: Parameters<typeof collect>[0]["fetch"];
  now?: () => Date;
  log?: (line: string) => void;
  /** read a chain through its public RPC when its variable is not set (default true, C-21) */
  publicFallback?: boolean;
  /** DefiLlama /pools and other yield sources, kept across collects (spec §2.2: /pools at most every 6 h) */
  yieldCache?: YieldCache;
};

/** One yield cache per process. */
let processYieldCache: YieldCache | null = null;

export class NothingToCollectError extends Error {
  constructor() {
    super("No positions are configured: add a wallet first.");
    this.name = "NothingToCollectError";
  }
}

/** Collect all configured positions, build a snapshot, store it. */
export async function collectSnapshot(cfg: Config, store: SnapshotStore, deps: CollectDeps = {}): Promise<Snapshot> {
  if (cfg.positions.length === 0) throw new NothingToCollectError();
  const env = deps.env ?? process.env;
  const log = deps.log ?? ((line: string) => console.log(line));
  const registry = loadRegistry(cfg.registryDir);
  const rpc = deps.rpc ?? rpcRequest(cfg, env, deps.publicFallback ?? true);
  const inputs = await collect({
    wallets: cfg.wallets,
    positions: cfg.positions,
    registry,
    rpc,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.now ? { now: deps.now } : {}),
    log,
    // A8 own history first (spec §2.2): the latest stored share price in the window
    history: (q) => store.sharePriceAt(q.positionId, q.from, q.to),
    yieldCache: deps.yieldCache ?? sharedYieldCache(),
    ...(cfg.apyRef !== undefined ? { reference: { apyRef: cfg.apyRef } } : {}),
  });
  try {
    const checked = CollectInputsSchema.safeParse(inputs);
    if (!checked.success) {
      throw new SnapshotValidationError(checked.error.issues.map((i) => `inputs: ${i.path.join(".")}: ${i.message}`));
    }
    store.save(buildSnapshot(checked.data, registry, inputs.collectedAt, { previous: store.latest() }), checked.data);
  } catch (e) {
    if (e instanceof SnapshotValidationError) log(`collect: refused, nothing stored: ${e.message}`);
    throw e;
  }
  const snapshot = store.latest() as Snapshot;
  const failed = inputs.sources.filter((s) => !s.ok).length;
  log(`collect: snapshot ${snapshot.id}, ${snapshot.positions.length} positions, ${failed} failed source(s)`);
  return snapshot;
}

function sharedYieldCache(): YieldCache {
  if (!processYieldCache) processYieldCache = createYieldCache();
  return processYieldCache;
}
