/**
 * Records the public answers the wallet-discovery tests replay (fixtures/recorded/discover.json). The wallet is a
 * public, well-known address (Ethereum Foundation, listed in fixtures/allowlist-addresses.txt), never a user's.
 * REST bodies are trimmed to the fields discovery reads. Run: pnpm --filter @lookthrough/adapters record:discover
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChainId } from "@lookthrough/schema";
import { discoverPositions } from "../src/discover.ts";
import type { FetchLike } from "../src/http.ts";
import { loadRegistry } from "../src/registry.ts";
import { jsonRpcRequest, recordingRequest } from "../src/rpc.ts";
import { DISCOVER_WALLET } from "../test/recorded-specs.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PUBLIC_RPC: Partial<Record<ChainId, string>> = {
  1: "https://ethereum-rpc.publicnode.com",
  8453: "https://base-rpc.publicnode.com",
};

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

export function trimDiscover(url: string, body: unknown): unknown {
  const b = body as { data: unknown; cursor?: unknown };
  const path = new URL(url).pathname.replace(/^\/v0\//, "");
  if (/^vaults-v[12]\/users\/[^/]+\/positions$/.test(path)) {
    return {
      data: (b.data as Record<string, unknown>[]).map((p) =>
        pick(p, ["chain_id", "vault_address", "shares", "assets"]),
      ),
      cursor: b.cursor ?? null,
    };
  }
  if (/^vaults-v[12]\/[^/]+$/.test(path)) {
    const d = b.data as Record<string, unknown> & { asset?: Record<string, unknown> };
    return { data: { name: d.name, asset: pick(d.asset ?? {}, ["address", "decimals"]) } };
  }
  throw new Error(`record: no trim rule for ${path}`);
}

async function main() {
  const registry = loadRegistry(join(root, "registry"));
  const rpc: Record<string, Record<string, unknown>> = {};
  const http: Record<string, unknown> = {};
  const recordingFetch: FetchLike = async (url, init) => {
    const res = await fetch(url, init);
    if (!res.ok) return { ok: false, status: res.status, json: async () => null };
    const body = trimDiscover(url, await res.json());
    http[url] = body;
    return { ok: true, status: res.status, json: async () => body };
  };
  const now = new Date();
  const result = await discoverPositions({
    address: DISCOVER_WALLET,
    walletId: "main",
    registry,
    rpc: (chainId) => {
      rpc[chainId] ??= {};
      return recordingRequest(jsonRpcRequest(PUBLIC_RPC[chainId] ?? ""), rpc[chainId] as Record<string, unknown>);
    },
    fetch: recordingFetch,
    now: () => now,
    log: (line) => console.log(line),
    onStage: (e) => console.log(`stage ${e.id}: ${e.status} ${e.found ?? ""} ${e.error ?? ""}`),
  });
  const out = {
    note: "Public RPC and Morpho REST v0 answers recorded once for the wallet-discovery tests. The wallet is a public, well-known address (fixtures/allowlist-addresses.txt). REST bodies are trimmed to the fields discovery reads.",
    recordedAt: `${now.toISOString().slice(0, 19)}Z`,
    blocks: result.blocks,
    rpc,
    http: Object.fromEntries(Object.entries(http).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  writeFileSync(join(root, "fixtures", "recorded", "discover.json"), `${JSON.stringify(out, null, 2)}\n`);
  console.log(
    `record: ${result.discovered.length} positions, ${result.ignoredDust} dust, failed ${result.failedStages.join(",") || "none"}`,
  );
  for (const d of result.discovered) console.log(`  ${d.id} ${d.protocol} ${d.chainId} ${d.label} ${d.valueUsd}`);
}

await main();
