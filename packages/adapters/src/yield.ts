// A8 (docs/phase2-spec.md §2): stated APY from protocol sources, realised APY from past share prices, the reference
// rate per chain (C-30) and Fluid's withdrawal limits (C-35). Runs after the adapters, inside one collect; a failing
// yield source never fails the position: its numbers are null.
import { REALIZED_WINDOWS, type RealizedWindow, realizedApy } from "@lookthrough/core";
import {
  type Address,
  archiveSourceId,
  type ChainId,
  type IsoTime,
  type Num,
  type PositionApy,
  type PositionInput,
  type RealizedSource,
  type Registry,
  type SourceHealth,
  type VenueInput,
} from "@lookthrough/schema";
import { decodeFunctionResult, encodeFunctionData, type Hex } from "viem";
import { aaveAddressesProviderAbi, aaveDataProviderAbi, aavePoolAbi, erc4626Abi, stethAbi } from "./abis.ts";
import { AAVE_V3_ADDRESSES_PROVIDER, MORPHO_API } from "./addresses.ts";
import type { FactBook } from "./facts.ts";
import { type HttpClient, type HttpResult, isoNow } from "./http.ts";
import type { PriceBook } from "./prices.ts";
import { isNoArchive, type ReadCall, type RequestFn, type RpcClient, refOf } from "./rpc.ts";
import type { AdapterOutput, YieldRead } from "./types.ts";
import { SafeError, safeErrorText } from "./util.ts";

const SECONDS_PER_YEAR = 31_536_000;
/** History points are accepted from t − Δ back to t − 1.25 Δ (spec §2.2). */
export const HISTORY_SLACK = 1.25;
/** DefiLlama /pools (10 MB) is fetched at most this often per process. */
export const LLAMA_TTL_MS = 6 * 3_600_000;
export const LLAMA_POOLS_URL = "https://yields.llama.fi/pools";
export const FLUID_API = "https://api.fluid.instadapp.io/v2/lending";
export const MAPLE_GRAPHQL = "https://api.maple.finance/v2/graphql";
/** Maple `monthlyApy` is scaled by 1e30 (derived by reconciliation with DefiLlama, not documented): checked range. */
export const MAPLE_SCALE = 1e30;
export const MAPLE_APY_RANGE: readonly [number, number] = [1e-4, 1];
/** Block times for the time → block search (spec §2.2). */
export const BLOCK_TIME: Partial<Record<ChainId, number>> = { 1: 12, 8453: 2 };
/** Aave v3 USDC per chain: the reference rate (C-30). */
export const REFERENCE_USDC: Partial<Record<ChainId, Address>> = {
  1: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  8453: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
};

/** A point of the server's own snapshot history (`points` table): the growth price of a position at `asOf`. */
export type HistoryPoint = { asOf: IsoTime; sharePrice: number; snapshotId: string };
export type HistoryQuery = { positionId: string; chainId: ChainId; tokenAddress: Address; from: IsoTime; to: IsoTime };
/** Latest own-history point with from ≤ asOf ≤ to, or null. */
export type HistoryLookup = (q: HistoryQuery) => HistoryPoint | null;

type LlamaRow = {
  pool: string;
  chain?: string;
  project?: string;
  symbol?: string;
  tvlUsd?: number | null;
  apy?: number | null;
  apyBase?: number | null;
  apyReward?: number | null;
};

/** State kept by a server across collects (DefiLlama /pools at most once per LLAMA_TTL_MS). */
export type YieldCache = {
  llama: { fetchedAtMs: number; ids: string; result: HttpResult<{ data: LlamaRow[] }> } | null;
};
export const createYieldCache = (): YieldCache => ({ llama: null });

export type YieldOptions = {
  registry: Registry;
  facts: FactBook;
  http: HttpClient;
  prices: PriceBook;
  rpcs: Map<ChainId, RpcClient>;
  /** a fresh transport per chain, for archive reads at past blocks */
  request: (chainId: ChainId) => RequestFn | null;
  collectedAt: IsoTime;
  now: () => Date;
  log: (line: string) => void;
  history?: HistoryLookup;
  cache?: YieldCache;
  reference?: { apyRef?: number };
};

const iso = (ms: number): IsoTime => isoNow(new Date(ms));
const lower = (a: string) => a.toLowerCase();
const pct = (x: number | null | undefined) => (typeof x === "number" && Number.isFinite(x) ? x / 100 : null);

/** Per-collect state of the yield phase. */
export class YieldPhase {
  private readonly o: YieldOptions;
  private readonly memo = new Map<string, Promise<unknown>>();
  /** archive state per chain: unknown until the first archive read (the probe) */
  private readonly archive = new Map<ChainId, "ok" | "none">();
  /** the probe in flight per chain: other archive reads wait for its verdict */
  private readonly probing = new Map<ChainId, Promise<unknown>>();
  private readonly cache: YieldCache;

  constructor(o: YieldOptions) {
    this.o = o;
    this.cache = o.cache ?? createYieldCache();
  }

  private once<T>(key: string, make: () => Promise<T>): Promise<T> {
    const hit = this.memo.get(key);
    if (hit) return hit as Promise<T>;
    const p = make();
    this.memo.set(key, p);
    return p;
  }

  /** SourceHealth of the archive probes (C-31): only for chains that were probed. */
  sources(): SourceHealth[] {
    return [...this.archive.entries()]
      .sort(([a], [b]) => a - b)
      .map(([chainId, state]) => ({
        id: archiveSourceId(chainId),
        label: `Archive reads (${chainId === 1 ? "Ethereum" : chainId === 8453 ? "Base" : `chain ${chainId}`})`,
        ok: state === "ok",
        fetchedAt: state === "ok" ? this.o.collectedAt : null,
        error: state === "ok" ? null : "archive reads not available",
      }));
  }

  /** stated/base/reward, realised 7d/30d and kind of one adapter output; Fluid exit limits on its venue. */
  async apply(out: AdapterOutput): Promise<void> {
    const p = out.position;
    const apy: PositionApy = { ...p.apy };
    try {
      await this.stated(p, out.venue, apy);
    } catch (e) {
      this.o.log(`yield: stated APY of ${p.id} not read: ${safeErrorText(e)}`);
    }
    apy.realized7d = null;
    apy.realized30d = null;
    apy.realizedSource = null;
    if (out.yieldRead && out.yieldRead.price.v !== null) {
      for (const w of ["7d", "30d"] as const) {
        try {
          const r = await this.realized(p, out.yieldRead.read, out.yieldRead.price, w);
          if (!r) continue;
          apy[w === "7d" ? "realized7d" : "realized30d"] = r.num;
          if (r.num.v !== null && (w === "30d" || apy.realizedSource === null)) apy.realizedSource = r.source;
        } catch (e) {
          this.o.log(`yield: realised ${w} of ${p.id} not read: ${safeErrorText(e)}`);
        }
      }
    }
    const done: PositionApy = apy;
    const known = done.stated?.v != null || done.realized30d?.v != null || done.realized7d?.v != null;
    apy.kind = known ? "yield" : p.protocol === "erc20" ? (p.apy.kind ?? "none") : "unknown";
    p.apy = apy;
  }

  // ── stated ────────────────────────────────────────────────────────────────────────────────
  private async stated(p: PositionInput, venue: VenueInput | null, apy: PositionApy): Promise<void> {
    const reg = this.o.registry;
    const rv = venue
      ? (reg.venues ?? []).find((v) => v.chainId === p.chainId && v.address === venue.address)
      : undefined;
    const asset =
      p.protocol === "erc20"
        ? reg.assets.find((a) => a.chainId === p.chainId && a.address === p.tokenAddress)
        : undefined;
    const source = rv?.yieldSource ?? (rv?.llamaPoolId ? "llama" : asset?.llamaPoolId ? "llama" : null);
    if (source === "fluid" && venue) {
      await this.fluid(p, venue, apy);
    } else if (source === "maple" && venue) {
      await this.maple(p, venue.address, apy);
    } else if (source === "llama") {
      const id = rv?.llamaPoolId ?? asset?.llamaPoolId;
      if (id && p.protocol !== "aave-v3") await this.llama(p, id, apy);
    }
  }

  private async fluid(p: PositionInput, venue: VenueInput, apy: PositionApy): Promise<void> {
    const url = `${FLUID_API}/${p.chainId}/tokens`;
    const res = await this.once(`fluid:${p.chainId}`, () => this.o.http.getJson<{ data: FluidToken[] }>(url));
    const rows = Array.isArray(res.body?.data) ? res.body.data : [];
    const i = rows.findIndex((r) => typeof r?.address === "string" && lower(r.address) === venue.address);
    if (i < 0) throw new SafeError("vault not listed by the Fluid API");
    const row = rows[i] as FluidToken;
    const f = this.o.facts;
    const rate = (field: "supplyRate" | "rewardsRate" | "totalRate", name: "base" | "reward" | "stated") => {
      const n = Number(row[field]);
      return f.http(
        `pos:${p.id}.apy.${name}`,
        Number.isFinite(n) ? n / 1e4 : null,
        "ratio",
        res,
        `$.data[${i}].${field}`,
      );
    };
    apy.base = rate("supplyRate", "base");
    apy.reward = rate("rewardsRate", "reward");
    apy.stated = rate("totalRate", "stated");

    // C-35: withdrawal limit of the Fluid liquidity layer
    const l = row.liquiditySupplyData;
    const decimals = Number(row.asset?.decimals ?? row.decimals);
    if (!l || !Number.isInteger(decimals)) return;
    const price = await this.o.prices.usd(venue.chainId, venue.denomAssetAddress);
    const vf = (field: string) => `venue:${venue.chainId}:${venue.address}.exit.${field}`;
    const path = `$.data[${i}].liquiditySupplyData`;
    const tok = (field: "withdrawable" | "withdrawalLimit") =>
      f.http(vf(field), Number(l[field]) / 10 ** decimals, "token", res, `${path}.${field}`);
    const usd = (t: Num, name: string) =>
      f.derive(vf(`${name}Usd`), t.v === null || price.v === null ? null : t.v * price.v, "usd", `${name} × priceUsd`, [
        t.f,
        price.f,
      ]);
    const withdrawableUsd = usd(tok("withdrawable"), "withdrawable");
    const limitUsd = usd(tok("withdrawalLimit"), "withdrawalLimit");
    const expandShare = f.http(vf("expandShare"), Number(l.expandPercent) / 1e4, "ratio", res, `${path}.expandPercent`);
    const expandSeconds = f.http(
      vf("expandSeconds"),
      Number(l.expandDuration),
      "seconds",
      res,
      `${path}.expandDuration`,
    );
    venue.exitMechanism = "limit-expansion";
    venue.exitLimits = { withdrawableUsd, limitUsd, expandShare, expandSeconds };
  }

  private async maple(p: PositionInput, pool: Address, apy: PositionApy): Promise<void> {
    const body = { query: `{ poolV2(id: "${pool}") { monthlyApy } }` };
    const res = await this.once(`maple:${pool}`, () =>
      this.o.http.postJson<{ data?: { poolV2?: { monthlyApy?: string } | null } }>(MAPLE_GRAPHQL, body),
    );
    const raw = res.body?.data?.poolV2?.monthlyApy;
    const v = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) / MAPLE_SCALE : Number.NaN;
    if (!(v >= MAPLE_APY_RANGE[0] && v <= MAPLE_APY_RANGE[1])) {
      throw new SafeError("Maple monthlyApy is not a ratio at the 1e30 scale (decode)");
    }
    const stated = this.o.facts.http(`pos:${p.id}.apy.stated`, v, "ratio", res, "$.data.poolV2.monthlyApy");
    apy.stated = stated;
    apy.base = stated;
    apy.reward = null;
  }

  private async llamaPools(): Promise<HttpResult<{ data: LlamaRow[] }>> {
    const ids = [
      ...new Set([
        ...(this.o.registry.venues ?? []).map((v) => v.llamaPoolId),
        ...this.o.registry.assets.map((a) => a.llamaPoolId),
      ]),
    ]
      .filter((x): x is string => !!x)
      .sort()
      .join(",");
    const nowMs = this.o.now().getTime();
    const c = this.cache.llama;
    if (c && c.ids === ids && nowMs - c.fetchedAtMs < LLAMA_TTL_MS) return c.result;
    return this.once("llama:pools", async () => {
      const res = await this.o.http.getJson<{ data: LlamaRow[] }>(LLAMA_POOLS_URL);
      const keep = new Set(ids.split(","));
      const rows = Array.isArray(res.body?.data) ? res.body.data.filter((r) => keep.has(r?.pool)) : [];
      const result = { ...res, body: { data: rows } };
      this.cache.llama = { fetchedAtMs: nowMs, ids, result };
      return result;
    });
  }

  private async llama(p: PositionInput, id: string, apy: PositionApy): Promise<void> {
    const res = await this.llamaPools();
    const row = res.body.data.find((r) => r.pool === id);
    if (!row) throw new SafeError("curated DefiLlama pool not found");
    const f = this.o.facts;
    const path = (field: string) => `$.data[?(@.pool=='${id}')].${field}`;
    const fact = (name: string, field: keyof LlamaRow, v: number | null, unit: "ratio" | "usd" = "ratio") =>
      f.http(`pos:${p.id}.apy.${name}`, v, unit, res, path(field), "estimate");
    apy.stated = fact("stated", "apy", pct(row.apy));
    apy.base = fact("base", "apyBase", pct(row.apyBase));
    apy.reward = row.apyReward == null ? null : fact("reward", "apyReward", pct(row.apyReward));
    // core compares this with the venue TVL (`yield-source-mismatch`, spec §2.2)
    if (typeof row.tvlUsd === "number") fact("sourceTvlUsd", "tvlUsd", row.tvlUsd, "usd");
  }

  // ── realised ──────────────────────────────────────────────────────────────────────────────
  private async realized(
    p: PositionInput,
    read: YieldRead,
    price: Num,
    w: RealizedWindow,
  ): Promise<{ num: Num; source: RealizedSource } | null> {
    const t = Date.parse(this.o.collectedAt);
    const nominal = REALIZED_WINDOWS[w] * 1000;
    const to = t - nominal;
    const from = t - HISTORY_SLACK * nominal;
    const f = this.o.facts;
    const atId = `pos:${p.id}.sharePriceAt.${w}`;
    let past: { ms: number; price: Num; source: RealizedSource } | null = null;

    // 1) own history
    const h = this.o.history?.({
      positionId: p.id,
      chainId: p.chainId,
      tokenAddress: p.tokenAddress,
      from: iso(from),
      to: iso(to),
    });
    if (h && Number.isFinite(h.sharePrice)) {
      const num = f.derive(atId, h.sharePrice, "ratio", `snapshot ${h.snapshotId} sharePrice`, []);
      past = { ms: Date.parse(h.asOf), price: num, source: "history" };
    }
    // 2) Morpho REST daily history
    if (!past && read.kind === "vault" && read.morpho) {
      const url = `${MORPHO_API}/${read.morpho}/${p.chainId}:${read.vault}/state/history`;
      try {
        const res = await this.once(`morpho-history:${url}`, () =>
          this.o.http.getJson<{ data: { timestamp: number; share_price_ray: string }[] }>(url),
        );
        const points = Array.isArray(res.body?.data) ? res.body.data : [];
        let best = -1;
        points.forEach((pt, i) => {
          const ms = Number(pt?.timestamp) * 1000;
          if (!(ms <= to && ms >= from) || typeof pt.share_price_ray !== "string") return;
          if (best < 0 || ms > Number((points[best] as { timestamp: number }).timestamp) * 1000) best = i;
        });
        if (best >= 0) {
          const pt = points[best] as { timestamp: number; share_price_ray: string };
          const num = f.http(atId, Number(pt.share_price_ray) / 1e27, "ratio", res, `$.data[${best}].share_price_ray`);
          past = { ms: pt.timestamp * 1000, price: num, source: "morpho-rest" };
        }
      } catch (e) {
        this.o.log(`yield: Morpho history of ${p.id} not read: ${safeErrorText(e)}`);
      }
    }
    // 3) archive read at the block of t − Δ
    if (!past) past = await this.archiveRead(p, read, atId, to);
    if (!past || past.price.v === null) return null;

    const delta = (t - past.ms) / 1000;
    const windowFact = f.derive(`pos:${p.id}.apy.window.${w}`, delta, "seconds", "seconds between the two prices", [
      past.price.f,
    ]);
    const r = realizedApy(past.price.v, price.v as number, delta, w);
    const num = f.derive(
      `pos:${p.id}.apy.realized${w}`,
      r.v,
      "ratio",
      `(P_t / P_{t−Δ})^(${SECONDS_PER_YEAR}/Δ) − 1${r.reason ? ` (null: ${r.reason})` : ""}`,
      [past.price.f, price.f, windowFact.f],
    );
    return { num, source: past.source };
  }

  private async archiveRead(
    p: PositionInput,
    read: YieldRead,
    atId: string,
    targetMs: number,
  ): Promise<{ ms: number; price: Num; source: RealizedSource } | null> {
    const chainId = p.chainId;
    const inFlight = this.probing.get(chainId);
    if (inFlight && !this.archive.has(chainId)) await inFlight.catch(() => {});
    if (this.archive.get(chainId) === "none") return null;
    if (!this.archive.has(chainId) && !this.probing.has(chainId)) {
      const probe = this.archiveReadNow(p, read, atId, targetMs);
      this.probing.set(chainId, probe);
      return probe;
    }
    if (!this.archive.has(chainId)) await this.probing.get(chainId)?.catch(() => {});
    if (this.archive.get(chainId) === "none") return null;
    return this.archiveReadNow(p, read, atId, targetMs);
  }

  private async archiveReadNow(
    p: PositionInput,
    read: YieldRead,
    atId: string,
    targetMs: number,
  ): Promise<{ ms: number; price: Num; source: RealizedSource } | null> {
    const chainId = p.chainId;
    const head = this.o.rpcs.get(chainId);
    const request = this.o.request(chainId);
    const blockTime = BLOCK_TIME[chainId];
    if (!head || !request || !blockTime) return null;
    try {
      const found = await this.once(`block:${chainId}:${targetMs}`, () =>
        blockAt(request, head.block, Math.floor(targetMs / 1000), blockTime),
      );
      // a plain eth_call (no multicall): a refusal must reach us as the transport's own structured error
      const call = pastCall(read);
      const value = await ethCallAt(request, found.number, call.call);
      this.archive.set(chainId, "ok");
      const num = this.o.facts.rpc(atId, Number(value) / call.scale, "ratio", refOf(chainId, found.number, call.call));
      return { ms: found.timestamp * 1000, price: num, source: "archive" };
    } catch (e) {
      if (isNoArchive(e)) {
        this.archive.set(chainId, "none");
        this.o.log(`yield: chain ${chainId} has no archive reads; realised yield needs history`);
      } else {
        this.o.log(`yield: archive read for ${p.id} failed: ${safeErrorText(e)}`);
      }
      return null;
    }
  }

  // ── reference rate (C-30) ─────────────────────────────────────────────────────────────────
  async reference(chains: ChainId[]): Promise<Record<string, Num>> {
    const out: Record<string, Num> = {};
    const f = this.o.facts;
    for (const chainId of [...chains].sort((a, b) => a - b)) {
      const id = `reference.usd.${chainId}`;
      const override = this.o.reference?.apyRef;
      if (typeof override === "number" && Number.isFinite(override)) {
        out[String(chainId)] = f.assumption(
          id,
          override,
          "ratio",
          "apy-ref-override",
          "reference APY set in the config (apyRef)",
        );
        continue;
      }
      try {
        const rpc = this.o.rpcs.get(chainId);
        const provider = AAVE_V3_ADDRESSES_PROVIDER[chainId];
        const usdc = REFERENCE_USDC[chainId];
        if (!rpc || !provider || !usdc) throw new SafeError("no Aave v3 USDC reserve on this chain");
        const dp = await rpc.readOne<string>({
          address: provider,
          abi: aaveAddressesProviderAbi,
          functionName: "getPoolDataProvider",
        });
        const data = await rpc.readOne<readonly bigint[]>({
          address: lower(dp.value) as Address,
          abi: aaveDataProviderAbi,
          functionName: "getReserveData",
          args: [usdc],
        });
        const apr = f.rpc(`${id}.liquidityRate`, Number(data.value[5] as bigint) / 1e27, "ratio", data.ref);
        out[String(chainId)] = f.derive(
          id,
          apr.v === null ? null : (1 + apr.v / SECONDS_PER_YEAR) ** SECONDS_PER_YEAR - 1,
          "ratio",
          "Aave v3 USDC supply APY: (1 + liquidityRate / secondsPerYear)^secondsPerYear − 1",
          [apr.f],
        );
      } catch (e) {
        this.o.log(`yield: reference rate of chain ${chainId} not read: ${safeErrorText(e)}`);
        out[String(chainId)] = f.missing(id, "ratio", "Aave v3 USDC rate could not be read");
      }
    }
    return out;
  }
}

type FluidToken = {
  address: string;
  decimals?: number | string;
  asset?: { decimals?: number | string };
  supplyRate?: string;
  rewardsRate?: string;
  totalRate?: string;
  liquiditySupplyData?: {
    withdrawable: string;
    withdrawalLimit: string;
    expandPercent: string;
    expandDuration: string;
  };
};

/** The growth-price call of a position (spec §2.1) and its scale. */
export function pastCall(read: YieldRead): { call: ReadCall; scale: number } {
  switch (read.kind) {
    case "vault":
      return {
        call: {
          address: read.vault,
          abi: erc4626Abi,
          functionName: "convertToAssets",
          args: [10n ** BigInt(read.shareDecimals)],
        },
        scale: 10 ** read.assetDecimals,
      };
    case "aave":
      return {
        call: { address: read.pool, abi: aavePoolAbi, functionName: "getReserveNormalizedIncome", args: [read.asset] },
        scale: 1e27,
      };
    case "rebasing":
      return {
        call: { address: read.token, abi: stethAbi, functionName: "getPooledEthByShares", args: [10n ** 18n] },
        scale: 1e18,
      };
  }
}

const hex = (n: number) => `0x${n.toString(16)}`;

/** eth_call of one view function at `block`, decoded to a bigint. */
export async function ethCallAt(request: RequestFn, block: number, call: ReadCall): Promise<bigint> {
  const data = encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args ?? [] } as never);
  const raw = (await request({ method: "eth_call", params: [{ to: call.address, data }, hex(block)] })) as Hex;
  const value = decodeFunctionResult({ abi: call.abi, functionName: call.functionName, data: raw } as never);
  if (typeof value !== "bigint") throw new SafeError(`${call.functionName} did not return a number`);
  return value;
}
async function blockTimestamp(request: RequestFn, n: number): Promise<number> {
  const b = (await request({ method: "eth_getBlockByNumber", params: [hex(n), false] })) as {
    timestamp?: string;
  } | null;
  const ts = b?.timestamp ? Number.parseInt(b.timestamp, 16) : Number.NaN;
  if (!Number.isFinite(ts)) throw new SafeError("block not available");
  return ts;
}

/**
 * Block at time `target` (unix seconds): a guess from the head and the block time, then up to 4 corrections by the
 * timestamp error; accepted within 2 block times (spec §2.2).
 */
export async function blockAt(
  request: RequestFn,
  headBlock: number,
  target: number,
  blockTime: number,
): Promise<{ number: number; timestamp: number }> {
  const headTs = await blockTimestamp(request, headBlock);
  let guess = Math.min(headBlock, headBlock - Math.round((headTs - target) / blockTime));
  for (let i = 0; i <= 4; i++) {
    if (guess < 1) throw new SafeError("time before the chain's first block");
    const ts = await blockTimestamp(request, guess);
    if (Math.abs(ts - target) <= 2 * blockTime) return { number: guess, timestamp: ts };
    if (i === 4) break;
    guess = Math.min(headBlock, guess - Math.round((ts - target) / blockTime));
  }
  throw new SafeError("no block found near the target time");
}
