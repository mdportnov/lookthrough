import { readFileSync } from "node:fs";
import { join } from "node:path";
import { realizedApy } from "@lookthrough/core";
import { type CollectInputs, CollectInputsSchema, type Fact, type Num } from "@lookthrough/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { collect } from "../src/collect.ts";
import { type FetchLike, replayFetch } from "../src/http.ts";
import {
  isNoArchive,
  isNoArchiveError,
  jsonRpcError,
  jsonRpcRequest,
  type RequestFn,
  replayRequest,
} from "../src/rpc.ts";
import { blockAt, createYieldCache, type HistoryLookup, type YieldCache } from "../src/yield.ts";
import {
  FLUID_USDC,
  HYPERITHM_USDC,
  RECORDED_WALLET,
  STEAKHOUSE_USDC,
  SYRUP_USDT,
  YIELD_POSITIONS,
} from "./recorded-specs.ts";
import { ROOT, recorded, registry } from "./replay.ts";

type YieldRec = {
  recordedAt: string;
  blocks: Record<string, number>;
  rpc: Record<string, Record<string, unknown>>;
  http: Record<string, unknown>;
  noArchiveError: { __rpcError: { code: number; message: string } };
};
const yieldRec = (): YieldRec =>
  JSON.parse(readFileSync(join(ROOT, "fixtures", "recorded", "yield.json"), "utf8")) as YieldRec;

/** collect over collect.json + yield.json only (no network). */
async function yieldCollect(
  opts: {
    history?: HistoryLookup;
    rpc?: (chainId: number, inner: RequestFn) => RequestFn;
    http?: (url: string, body: unknown) => unknown;
    fetch?: (inner: FetchLike) => FetchLike;
    cache?: YieldCache;
    apyRef?: number;
    log?: (l: string) => void;
  } = {},
): Promise<CollectInputs> {
  const base = recorded();
  const y = yieldRec();
  const bodies = Object.fromEntries(
    Object.entries({ ...base.http, ...y.http })
      .map(([k, b]) => [k, opts.http ? opts.http(k, b) : b] as const)
      .filter(([, b]) => b !== undefined),
  );
  const fetch = replayFetch(bodies);
  return collect({
    wallets: [RECORDED_WALLET],
    positions: YIELD_POSITIONS,
    registry: registry(),
    rpc: (chainId) => {
      const inner = replayRequest({ ...(base.rpc[String(chainId)] ?? {}), ...(y.rpc[String(chainId)] ?? {}) });
      return opts.rpc ? opts.rpc(chainId, inner) : inner;
    },
    fetch: opts.fetch ? opts.fetch(fetch) : fetch,
    blocks: Object.fromEntries(Object.entries(base.blocks).map(([k, v]) => [Number(k), v])),
    now: () => new Date(base.recordedAt),
    httpRetries: 0,
    httpBackoffMs: 0,
    ...(opts.history ? { history: opts.history } : {}),
    ...(opts.cache ? { yieldCache: opts.cache } : {}),
    ...(opts.apyRef !== undefined ? { reference: { apyRef: opts.apyRef } } : {}),
    ...(opts.log ? { log: opts.log } : {}),
  });
}

let inputs: CollectInputs;
beforeAll(async () => {
  inputs = await yieldCollect();
});

const pos = (id: string, x: CollectInputs = inputs) => {
  const p = x.positions.find((q) => q.id === id);
  if (!p) throw new Error(`no position ${id}`);
  return p;
};
const fact = (n: Num | null | undefined, x: CollectInputs = inputs): Fact => {
  const f = n ? x.facts[n.f] : undefined;
  if (!f) throw new Error(`no fact ${n?.f}`);
  return f;
};

describe("A8 yield on recorded data (fixtures/recorded/yield.json)", () => {
  it("collects every position with the C-27 fields and a valid CollectInputs", () => {
    expect(CollectInputsSchema.safeParse(inputs).success).toBe(true);
    expect(inputs.positions.map((p) => p.id)).toEqual(YIELD_POSITIONS.map((p) => p.id));
    for (const p of inputs.positions) {
      expect(p.apy).toHaveProperty("realized7d");
      expect(p.apy).toHaveProperty("realized30d");
      expect(p.apy).toHaveProperty("realizedSource");
      expect(p.apy.kind).toBeDefined();
    }
    expect(pos("wsteth").apy.kind).toBe("none");
    expect(pos("usdc-base").apy.kind).toBe("none");
    expect(pos("steth").apy.kind).toBe("yield");
    expect(pos("aave-usdc").apy.kind).toBe("yield");
  });

  it("Fluid: stated/base/reward from the Fluid REST rates (bp / 1e4)", () => {
    const body = yieldRec().http["https://api.fluid.instadapp.io/v2/lending/1/tokens"] as {
      data: { address: string; supplyRate: string; rewardsRate: string; totalRate: string }[];
    };
    const row = body.data.find((r) => r.address.toLowerCase() === FLUID_USDC);
    const a = pos("fluid-usdc").apy;
    expect(a.base?.v).toBeCloseTo(Number(row?.supplyRate) / 1e4, 12);
    expect(a.reward?.v).toBeCloseTo(Number(row?.rewardsRate) / 1e4, 12);
    expect(a.stated?.v).toBeCloseTo(Number(row?.totalRate) / 1e4, 12);
    expect(fact(a.stated).source).toMatchObject({ kind: "http", jsonPath: expect.stringMatching(/totalRate$/) });
  });

  it("Fluid: withdrawal limits on the venue (C-35)", () => {
    const v = inputs.venues.find((x) => x.address === FLUID_USDC);
    expect(v?.exitMechanism).toBe("limit-expansion");
    const l = v?.exitLimits;
    expect(l?.expandShare.v).toBeGreaterThan(0);
    expect(l?.expandShare.v).toBeLessThanOrEqual(1);
    expect(l?.expandSeconds.v).toBeGreaterThan(0);
    expect(l?.withdrawableUsd.v).toBeGreaterThan(0);
    expect(fact(l?.expandSeconds).source.kind).toBe("http");
  });

  it("Maple: monthlyApy at the 1e30 scale, a ratio in [0.01, 0.20]; exit through the queue", () => {
    const a = pos("syrup-usdt").apy;
    expect(a.stated?.v).toBeGreaterThan(0.01);
    expect(a.stated?.v).toBeLessThan(0.2);
    expect(a.base?.v).toBe(a.stated?.v);
    expect(a.reward).toBeNull();
    expect(inputs.venues.find((x) => x.address === SYRUP_USDT)?.exitMechanism).toBe("queue");
  });

  it("Maple: a value off the 1e30 scale is a decode failure, not 52,000,000% (position still collected)", async () => {
    const off = await yieldCollect({
      http: (url, body) =>
        url.startsWith("https://api.maple.finance") ? { data: { poolV2: { monthlyApy: "52001948330" } } } : body,
    });
    expect(pos("syrup-usdt", off).apy.stated).toBeNull();
    expect(pos("syrup-usdt", off).valueUsd.v).not.toBeNull();
    const scaled = await yieldCollect({
      http: (url, body) =>
        url.startsWith("https://api.maple.finance")
          ? { data: { poolV2: { monthlyApy: "52001948330000000000000000000" } } }
          : body,
    });
    expect(pos("syrup-usdt", scaled).apy.stated?.v).toBeCloseTo(0.0520019, 6);
  });

  it("DefiLlama: curated pool, estimate confidence, source TVL fact for the mismatch check", () => {
    const a = pos("sky-susds").apy;
    expect(a.stated?.v).toBeGreaterThan(0);
    expect(fact(a.stated).confidence).toBe("estimate");
    const tvl = inputs.facts["pos:sky-susds.apy.sourceTvlUsd"];
    const venueTvl = inputs.venues.find((v) => v.address === "0xa3931d71877c0e7a3148cb7eb4463524fec27fbd")?.tvlUsd.v;
    expect(typeof tvl?.value).toBe("number");
    expect(Math.abs((tvl?.value as number) - (venueTvl as number)) / (venueTvl as number)).toBeLessThan(0.25);
    expect(pos("steth").apy.stated?.v).toBeGreaterThan(0);
  });

  it("Morpho: 7d from Morpho REST state/history, matching a hand calculation", () => {
    const at = inputs.facts["pos:steakhouse-usdc.sharePriceAt.7d"];
    expect(at?.source.kind).toBe("http");
    const path = (at?.source.kind === "http" ? at.source.jsonPath : undefined) ?? "";
    const i = Number(path.match(/\[(\d+)\]/)?.[1]);
    const url = `https://api.morpho.org/v0/vaults-v1/1:${STEAKHOUSE_USDC}/state/history`;
    const pts = (yieldRec().http[url] as { data: { timestamp: number; share_price_ray: string }[] }).data;
    const pt = pts[i] as { timestamp: number; share_price_ray: string };
    const p1 = pos("steakhouse-usdc").sharePrice?.v as number;
    const delta = Date.parse(inputs.collectedAt) / 1000 - pt.timestamp;
    const expected = realizedApy(Number(pt.share_price_ray) / 1e27, p1, delta, "7d").v as number;
    expect(pos("steakhouse-usdc").apy.realized7d?.v).toBeCloseTo(expected, 8);
    expect(inputs.facts["pos:steakhouse-usdc.apy.window.7d"]?.value).toBeCloseTo(delta, 0);
  });

  it("Morpho REST share_price_ray / 1e27 is the convertToAssets share price (V1 and V2)", () => {
    for (const [id, route, vault] of [
      ["steakhouse-usdc", "vaults-v1", STEAKHOUSE_USDC],
      ["hyperithm-usdc", "vaults-v2", HYPERITHM_USDC],
    ] as const) {
      const pts = (
        yieldRec().http[`https://api.morpho.org/v0/${route}/1:${vault}/state/history`] as {
          data: { timestamp: number; share_price_ray: string }[];
        }
      ).data;
      const t = Date.parse(inputs.collectedAt) / 1000;
      const near = pts.reduce((a, b) => (Math.abs(b.timestamp - t) < Math.abs(a.timestamp - t) ? b : a));
      const rpc = pos(id).sharePrice?.v as number;
      expect(Math.abs(Number(near.share_price_ray) / 1e27 / rpc - 1)).toBeLessThan(0.002);
    }
  });

  it("archive: 30d from a past-block read, with the archive source reported ok", () => {
    const at = inputs.facts["pos:aave-usdc.sharePriceAt.30d"];
    expect(at?.source.kind).toBe("rpc");
    expect(at?.source.kind === "rpc" && at.source.block).toBeLessThan(inputs.blocks["1"] as number);
    expect(pos("aave-usdc").apy.realizedSource).toBe("archive");
    expect(inputs.sources.find((s) => s.id === "archive:1")).toMatchObject({ ok: true });
  });

  it("own history is preferred over Morpho REST and the archive", async () => {
    const t = Date.parse(recorded().recordedAt);
    const history: HistoryLookup = (q) =>
      q.positionId === "steakhouse-usdc"
        ? {
            asOf: new Date(Date.parse(q.to) - 3_600_000).toISOString().replace(/\.\d+Z$/, "Z"),
            sharePrice: 1.14,
            snapshotId: "s-old",
          }
        : null;
    const x = await yieldCollect({ history });
    const p = pos("steakhouse-usdc", x);
    expect(p.apy.realizedSource).toBe("history");
    const at = x.facts["pos:steakhouse-usdc.sharePriceAt.30d"];
    expect(at?.source.kind === "derived" && at.source.formula).toBe("snapshot s-old sharePrice");
    const delta = (t - (t - 30 * 86_400_000 - 3_600_000)) / 1000;
    expect(p.apy.realized30d?.v).toBeCloseTo(
      realizedApy(1.14, p.sharePrice?.v as number, delta, "30d").v as number,
      10,
    );
  });

  it("no archive: realised null, the collect goes on, one probe per chain, archive:1 not ok", async () => {
    const pinned = `0x${(recorded().blocks["1"] as number).toString(16)}`;
    let pastCalls = 0;
    const err = yieldRec().noArchiveError.__rpcError;
    const x = await yieldCollect({
      http: (url, body) => (url.includes("/state/history") && url.includes("vaults-v") ? undefined : body),
      rpc: (chainId, inner) => async (args) => {
        const params = args.params as unknown[];
        if (chainId === 1 && args.method === "eth_call" && params[1] !== pinned) {
          pastCalls++;
          throw jsonRpcError(args.method, err);
        }
        return inner(args);
      },
    });
    expect(x.positions.length).toBe(YIELD_POSITIONS.length);
    for (const id of ["aave-usdc", "steakhouse-usdc", "steth", "fluid-usdc"]) {
      expect(pos(id, x).apy.realized30d).toBeNull();
      expect(pos(id, x).apy.realized7d).toBeNull();
    }
    expect(pastCalls).toBe(1);
    expect(x.sources.find((s) => s.id === "archive:1")).toMatchObject({
      ok: false,
      error: "archive reads not available",
    });
    expect(JSON.stringify(x)).not.toContain("personal token");
  });

  it("reference.usd: Aave v3 USDC supply APY per chain, or the config override", async () => {
    expect(inputs.reference?.usd["1"]?.v).toBeCloseTo(pos("aave-usdc").apy.stated?.v as number, 12);
    expect(inputs.reference?.usd["8453"]?.v).toBeGreaterThan(0);
    const x = await yieldCollect({ apyRef: 0.05 });
    expect(x.reference?.usd["1"]?.v).toBe(0.05);
    expect(x.facts["reference.usd.1"]?.source).toMatchObject({ kind: "assumption", name: "apy-ref-override" });
  });

  it("DefiLlama /pools is fetched once per cache lifetime", async () => {
    const cache = createYieldCache();
    let pools = 0;
    const counting =
      (inner: FetchLike): FetchLike =>
      async (url, init) => {
        if (url === "https://yields.llama.fi/pools") pools++;
        return inner(url, init);
      };
    await yieldCollect({ cache, fetch: counting });
    await yieldCollect({ cache, fetch: counting });
    expect(pools).toBe(1);
    if (cache.llama) cache.llama.fetchedAtMs -= 7 * 3_600_000;
    await yieldCollect({ cache, fetch: counting });
    expect(pools).toBe(2);
  });
});

describe("C-31 no-archive classification", () => {
  it("classifies archive refusals by code and wording, other errors stay jsonrpc", () => {
    expect(isNoArchiveError(-32602, "Archive requests require a personal token")).toBe(true);
    expect(isNoArchiveError(-32000, "missing trie node abc")).toBe(true);
    expect(isNoArchiveError(-32000, "header not found")).toBe(true);
    expect(isNoArchiveError(-32602, "invalid argument 0")).toBe(false);
    expect(isNoArchiveError(3, "execution reverted")).toBe(false);
  });

  it("jsonRpcRequest keeps only the kind, never the provider text", async () => {
    const fetchMock = (async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: yieldRec().noArchiveError.__rpcError }), {
        status: 200,
      })) as unknown as typeof fetch;
    const req = jsonRpcRequest("https://rpc.example.org/key-123", { fetch: fetchMock, retries: 0 });
    const e = await req({ method: "eth_call", params: [] }).catch((x: unknown) => x);
    expect(isNoArchive(e)).toBe(true);
    expect(String((e as Error).message)).toBe("archive reads not available");
    expect(JSON.stringify(e)).not.toContain("personal");
  });

  it("replays a recorded refusal as the same structured error", async () => {
    const req = replayRequest({ "eth_call []": yieldRec().noArchiveError });
    expect(isNoArchive(await req({ method: "eth_call", params: [] }).catch((x: unknown) => x))).toBe(true);
  });
});

describe("blockAt: time → block search", () => {
  const chain = (genesis: number, bt: number, jitter: (n: number) => number): RequestFn => {
    return async ({ params }) => {
      const n = Number.parseInt((params as string[])[0] as string, 16);
      return { timestamp: `0x${(genesis + n * bt + jitter(n)).toString(16)}` };
    };
  };
  it("finds a block within two block times of the target", async () => {
    const req = chain(1_000_000, 12, (n) => (n % 7) * 3);
    const r = await blockAt(req, 2_000_000, 1_000_000 + 1_500_000 * 12, 12);
    expect(Math.abs(r.timestamp - (1_000_000 + 1_500_000 * 12))).toBeLessThanOrEqual(24);
  });
  it("corrects a drifting block time (Base, 2 s)", async () => {
    const req = chain(0, 2, (n) => Math.floor(n / 1000));
    const r = await blockAt(req, 5_000_000, 6_000_000, 2);
    expect(Math.abs(r.timestamp - 6_000_000)).toBeLessThanOrEqual(4);
  });
  it("gives up after four corrections", async () => {
    const req = chain(0, 12, (n) => (n > 500_000 ? 100_000 : 0));
    await expect(blockAt(req, 1_000_000, 6_050_000, 12)).rejects.toThrow(/no block found/);
  });
});
