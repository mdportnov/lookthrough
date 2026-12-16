/**
 * Records the A8 sources the yield contract tests replay (fixtures/recorded/yield.json), on top of collect.json: the
 * same blocks and recordedAt, so every answer collect.json already holds is reused and only new calls go out —
 * archive reads (eth.drpc.org / base.drpc.org, free archive endpoints) for the past share prices, the Aave income
 * index, stETH's share rate and the reference rate; Morpho state/history, Fluid tokens, Maple poolV2 and DefiLlama
 * /pools trimmed to the curated pools. Plus one real no-archive refusal of the public RPC. No user address: the
 * wallet is the demo placeholder. Run: pnpm --filter @lookthrough/adapters record:yield
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChainId } from "@lookthrough/schema";
import { collect } from "../src/collect.ts";
import { type FetchLike, httpKey } from "../src/http.ts";
import { loadRegistry } from "../src/registry.ts";
import { jsonRpcRequest, rpcKey } from "../src/rpc.ts";
import { RECORDED_WALLET, YIELD_POSITIONS } from "../test/recorded-specs.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ARCHIVE: Partial<Record<ChainId, string>> = { 1: "https://eth.drpc.org", 8453: "https://base.drpc.org" };
const base = JSON.parse(readFileSync(join(root, "fixtures", "recorded", "collect.json"), "utf8")) as {
  recordedAt: string;
  blocks: Record<string, number>;
  rpc: Record<string, Record<string, unknown>>;
  http: Record<string, unknown>;
};

const pick = (o: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));

function trim(url: string, body: unknown, ids: Set<string>): unknown {
  const u = new URL(url.split(" ")[0] as string);
  if (u.host === "api.morpho.org" && u.pathname.endsWith("/state/history")) {
    const d = (body as { data: Record<string, unknown>[] }).data;
    return { data: d.map((p) => pick(p, ["timestamp", "share_price_ray"])) };
  }
  if (u.host === "api.fluid.instadapp.io") {
    const d = (body as { data: Record<string, unknown>[] }).data;
    return {
      data: d.map((t) => ({
        ...pick(t, ["address", "symbol", "decimals", "supplyRate", "rewardsRate", "totalRate"]),
        asset: pick(t.asset as Record<string, unknown>, ["decimals"]),
        liquiditySupplyData: pick(t.liquiditySupplyData as Record<string, unknown>, [
          "withdrawable",
          "withdrawalLimit",
          "expandPercent",
          "expandDuration",
        ]),
      })),
    };
  }
  if (u.host === "api.maple.finance") return body;
  if (u.host === "yields.llama.fi") {
    const d = (body as { data: Record<string, unknown>[] }).data;
    return {
      data: d
        .filter((r) => ids.has(r.pool as string))
        .map((r) => pick(r, ["pool", "chain", "project", "symbol", "tvlUsd", "apy", "apyBase", "apyReward"])),
    };
  }
  throw new Error(`record-yield: no trim rule for ${u.host}${u.pathname}`);
}

async function main() {
  const registry = loadRegistry(join(root, "registry"));
  const ids = new Set(
    [...(registry.venues ?? []).map((v) => v.llamaPoolId), ...registry.assets.map((a) => a.llamaPoolId)].filter(
      (x): x is string => !!x,
    ),
  );
  const rpc: Record<string, Record<string, unknown>> = {};
  const http: Record<string, unknown> = {};
  const fetchRecording: FetchLike = async (url, init) => {
    const key = httpKey(url, init?.body);
    if (Object.hasOwn(base.http, key)) return { ok: true, status: 200, json: async () => base.http[key] };
    const res = await fetch(url, init);
    if (!res.ok) return { ok: false, status: res.status, json: async () => null };
    const body = trim(key, await res.json(), ids);
    http[key] = body;
    return { ok: true, status: res.status, json: async () => body };
  };
  const inputs = await collect({
    wallets: [RECORDED_WALLET],
    positions: YIELD_POSITIONS,
    registry,
    rpc: (chainId) => {
      const known = base.rpc[String(chainId)] ?? {};
      const live = jsonRpcRequest(ARCHIVE[chainId] ?? "");
      rpc[chainId] ??= {};
      const sink = rpc[chainId] as Record<string, unknown>;
      return async (args) => {
        const key = rpcKey(args.method, args.params);
        if (Object.hasOwn(known, key)) return known[key];
        const result = await live(args);
        sink[key] = result;
        return result;
      };
    },
    fetch: fetchRecording,
    blocks: Object.fromEntries(Object.entries(base.blocks).map(([k, v]) => [Number(k), v])),
    now: () => new Date(base.recordedAt),
    httpRetries: 1,
    log: (line) => console.log(line),
  });
  // one real refusal of a non-archive endpoint, kept as the structured error the replay throws
  const refusal = (await (
    await fetch("https://ethereum-rpc.publicnode.com", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [
          { to: "0x9fb7b4477576fe5b32be4c1843afb1e55f251b33", data: "0x01e1d114" },
          `0x${(26_000_000).toString(16)}`,
        ],
      }),
    })
  ).json()) as { error?: { code?: number; message?: string } };
  const out = {
    note: "A8 answers recorded on top of collect.json (same blocks and recordedAt): archive reads, Morpho state/history, Fluid, Maple and DefiLlama bodies trimmed to the fields the yield phase reads, and one no-archive refusal. No user address: the wallet is the demo placeholder.",
    recordedAt: base.recordedAt,
    blocks: base.blocks,
    rpc,
    http: Object.fromEntries(Object.entries(http).sort(([a], [b]) => (a < b ? -1 : 1))),
    noArchiveError: { __rpcError: { code: refusal.error?.code ?? 0, message: refusal.error?.message ?? "" } },
    collected: {
      positions: inputs.positions.map((p) => ({ id: p.id, apy: p.apy })),
      reference: inputs.reference ?? null,
    },
  };
  writeFileSync(join(root, "fixtures", "recorded", "yield.json"), `${JSON.stringify(out, null, 2)}\n`);
  for (const p of inputs.positions) {
    console.log(p.id, p.apy.kind, p.apy.stated?.v, p.apy.realized7d?.v, p.apy.realized30d?.v, p.apy.realizedSource);
  }
  console.log("reference", JSON.stringify(inputs.reference));
}

await main();
