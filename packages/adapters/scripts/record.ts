/**
 * Records the public RPC and Morpho REST answers the contract tests replay (fixtures/recorded/collect.json).
 * Only public vault, reserve and market data is recorded: the wallet is the demo placeholder 0x1111…1111,
 * REST bodies are trimmed to the fields the adapters read. Run: pnpm --filter @lookthrough/adapters record
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChainId } from "@lookthrough/schema";
import { collect } from "../src/collect.ts";
import type { FetchLike } from "../src/http.ts";
import { loadRegistry } from "../src/registry.ts";
import { jsonRpcRequest, recordingRequest } from "../src/rpc.ts";
import { RECORDED_POSITIONS, RECORDED_WALLET } from "../test/recorded-specs.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PUBLIC_RPC: Partial<Record<ChainId, string>> = {
  1: "https://ethereum-rpc.publicnode.com",
  8453: "https://base-rpc.publicnode.com",
};

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

/** Keep only what the adapters read; array positions are preserved so json paths stay valid. */
export function trim(url: string, body: unknown): unknown {
  const data = (body as { data: unknown }).data;
  const path = new URL(url).pathname.replace(/^\/v0\//, "");
  if (/^vaults-v[12]\/[^/]+$/.test(path)) return { data: pick(data as Record<string, unknown>, ["name", "curator"]) };
  if (/^vaults-v1\/[^/]+\/allocations$/.test(path)) {
    const d = data as { allocations: Record<string, unknown>[] };
    return {
      data: {
        allocations: d.allocations.map((a) =>
          pick(a, ["market_id", "supply_assets", "supply_cap", "withdraw_queue_index", "pending"]),
        ),
      },
    };
  }
  if (/^vaults-v2\/[^/]+\/allocations$/.test(path)) {
    const d = data as { allocations: (Record<string, unknown> & { caps: Record<string, unknown>[] })[] };
    return {
      data: {
        allocations: d.allocations.map((a) => ({
          ...pick(a, ["adapter_address", "adapter_kind", "pending"]),
          caps: a.caps.map((c) =>
            pick(c, ["cap_type", "market_id", "allocated_assets", "absolute_cap", "relative_cap_wad", "pending"]),
          ),
        })),
      },
    };
  }
  if (/^vaults-v2\/[^/]+\/withdrawal-options$/.test(path)) {
    return { data: pick(data as Record<string, unknown>, ["idle_assets", "liquidity_adapter_available_assets"]) };
  }
  if (/^blue\/markets\/[^/]+$/.test(path)) {
    return {
      data: pick(data as Record<string, unknown>, ["loan_token", "collateral_token", "oracle_address", "lltv_wad"]),
    };
  }
  if (/^blue\/markets\/[^/]+\/state$/.test(path)) {
    return { data: pick(data as Record<string, unknown>, ["total_supply_assets", "total_borrow_assets"]) };
  }
  if (/^blue\/markets\/[^/]+\/state\/history$/.test(path)) {
    const points = data as { timestamp: number; total_collateral_assets: string }[];
    const last = points.reduce((a, b) => (a.timestamp >= b.timestamp ? a : b));
    return { data: [pick(last as unknown as Record<string, unknown>, ["timestamp", "total_collateral_assets"])] };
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
    const body = trim(url, await res.json());
    http[url] = body;
    return { ok: true, status: res.status, json: async () => body };
  };
  const now = new Date();
  const inputs = await collect({
    wallets: [RECORDED_WALLET],
    positions: RECORDED_POSITIONS,
    registry,
    rpc: (chainId) => {
      rpc[chainId] ??= {};
      return recordingRequest(jsonRpcRequest(PUBLIC_RPC[chainId] ?? ""), rpc[chainId] as Record<string, unknown>);
    },
    fetch: recordingFetch,
    now: () => now,
    log: (line) => console.log(line),
  });
  const failed = inputs.sources.filter((s) => !s.ok);
  if (failed.length > 0) console.warn("record: failed sources:", failed);
  const out = {
    note: "Public RPC and Morpho REST v0 answers recorded once for contract tests. REST bodies are trimmed to the fields the adapters read. No user address: the wallet is the demo placeholder.",
    recordedAt: inputs.collectedAt,
    blocks: inputs.blocks,
    rpc,
    http: Object.fromEntries(Object.entries(http).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
  writeFileSync(join(root, "fixtures", "recorded", "collect.json"), `${JSON.stringify(out, null, 2)}\n`);
  console.log(
    `record: ${Object.keys(http).length} http, ${Object.values(rpc).reduce((s, r) => s + Object.keys(r).length, 0)} rpc answers, blocks ${JSON.stringify(inputs.blocks)}`,
  );
}

await main();
