import { jsonRpcRequest, type RequestFn } from "@lookthrough/adapters";
import { type ChainId, isLiveChainId, type LiveChainId, type RpcSource } from "@lookthrough/schema";
import { type Config, rpcEnvName } from "./config.ts";

export const CHAINS: readonly LiveChainId[] = [1, 8453];

/** Used when a chain's RPC variable is not set (C-21); the API reports it in `rpc[]` so the UI can say so. */
export const PUBLIC_RPC: Record<LiveChainId, string> = {
  1: "https://ethereum-rpc.publicnode.com",
  8453: "https://base-rpc.publicnode.com",
};

type Env = Record<string, string | undefined>;

export function rpcUrl(cfg: Pick<Config, "rpcEnv">, env: Env, chainId: LiveChainId, publicFallback: boolean) {
  const envVar = rpcEnvName(cfg, chainId);
  const url = env[envVar];
  if (url) return { url, source: "env" as const, envVar };
  return publicFallback ? { url: PUBLIC_RPC[chainId], source: "public" as const, envVar } : null;
}

/** Host only: never the path or query, where providers put keys. */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return "invalid URL";
  }
};

/**
 * C-32 (T4): a known public endpoint, also when the user set it through the env variable — it then sees the
 * addresses just like the built-in fallback. Ankr counts as public only without a key in the path.
 */
export function isPublicRpc(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (host === "publicnode.com" || host.endsWith(".publicnode.com")) return true;
  if (["cloudflare-eth.com", "eth.llamarpc.com", "mainnet.base.org", "1rpc.io"].includes(host)) return true;
  if (host === "rpc.ankr.com") return u.pathname.split("/").filter(Boolean).length <= 1;
  return false;
}

/** `archive`: per chain, the result of the last collect's archive probe (C-32, T5); absent = not probed. */
export const rpcSources = (
  cfg: Pick<Config, "rpcEnv">,
  env: Env,
  archive: Partial<Record<number, boolean>> = {},
): RpcSource[] =>
  CHAINS.map((chainId) => {
    const r = rpcUrl(cfg, env, chainId, true) as NonNullable<ReturnType<typeof rpcUrl>>;
    return {
      chainId,
      source: r.source,
      host: hostOf(r.url),
      envVar: r.envVar,
      publicHost: r.source === "public" || isPublicRpc(r.url),
      archive: archive[chainId] ?? null,
    };
  });

/** Archive probe results recorded in a snapshot's sources (`archive:{chainId}`, C-31). */
export function archiveResults(sources: { id: string; ok: boolean }[] | undefined): Partial<Record<number, boolean>> {
  const out: Partial<Record<number, boolean>> = {};
  for (const s of sources ?? []) {
    const m = /^archive:(\d+)$/.exec(s.id);
    if (m) out[Number(m[1])] = s.ok;
  }
  return out;
}

export const rpcRequest =
  (cfg: Pick<Config, "rpcEnv">, env: Env, publicFallback: boolean) =>
  (chainId: ChainId): RequestFn | null => {
    if (!isLiveChainId(chainId)) return null;
    const r = rpcUrl(cfg, env, chainId, publicFallback);
    return r ? jsonRpcRequest(r.url) : null;
  };
