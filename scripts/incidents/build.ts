// Frame builder of the incident replay datasets (docs/phase2-spec.md §6.3, I2–I3). Reads every number through a
// `Source` (lib.ts): online it records, offline it answers from recorded.json only, so the same code both records the
// dataset and rebuilds frames/*.json byte for byte. Output: one ReplayFrame (CollectInputs of one vault at one moment)
// per vault and frame time; the depositor is synthetic (rules.json `depositor`).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRpcClient, FactBook, type RpcClient } from "../../packages/adapters/src/index.ts";
import { MAX_NAME_LENGTH, sanitizeLabel, tokenLabel } from "../../packages/core/src/index.ts";
import {
  type CollectInputs,
  type MarketInput,
  type Num,
  type PendingInput,
  type Registry,
  RegistrySchema,
  type ReplayFrame,
  type ReplayManifest,
  ReplayManifestSchema,
  type ReplayRules,
  ReplayRulesSchema,
  type VenueInput,
} from "../../packages/schema/src/index.ts";
import { erc20MetaAbi, metaMorphoAbi, morphoBlueAbi, oracleAbi, type Source } from "./lib.ts";

const MORPHO_GRAPHQL = "https://api.morpho.org/graphql";
const LLAMA = "https://coins.llama.fi";
const CHAIN: Record<number, { llama: string; app: string; explorer: string }> = {
  1: { llama: "ethereum", app: "ethereum", explorer: "https://etherscan.io" },
  42161: { llama: "arbitrum", app: "arbitrum", explorer: "https://arbiscan.io" },
};
const ZERO = "0x0000000000000000000000000000000000000000";
const HOUR = 3600;
/** a market price older than this at the frame time is not used (no look-ahead: only points at or before t) */
const PRICE_MAX_AGE = 2 * HOUR;
const MIN_ALLOCATION_USD = 1;
/** calls per multicall request: the free Arbitrum archive endpoint refuses large request bodies (HTTP 403) */
const CHUNK: Record<number, number> = { 1: Number.POSITIVE_INFINITY, 42161: 5 };

async function readChunked(client: RpcClient, calls: Parameters<RpcClient["read"]>[0]) {
  const size = CHUNK[client.chainId] ?? Number.POSITIVE_INFINITY;
  if (calls.length <= size) return client.read(calls);
  const out: Awaited<ReturnType<RpcClient["read"]>> = [];
  for (let i = 0; i < calls.length; i += size) out.push(...(await client.read(calls.slice(i, i + size))));
  return out;
}

type Addr = `0x${string}`;
const lc = (a: string) => a.toLowerCase() as Addr;
const iso = (s: number) => `${new Date(s * 1000).toISOString().slice(0, 19)}Z`;
const secs = (t: string) => Date.parse(t) / 1000;
const hex = (n: number) => `0x${n.toString(16)}`;

export type DatasetFiles = { manifest: ReplayManifest; rules: ReplayRules; registry: Registry };

export function loadDatasetFiles(dir: string): DatasetFiles {
  const read = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
  return {
    manifest: ReplayManifestSchema.parse(read("manifest.json")),
    rules: ReplayRulesSchema.parse(read("rules.json")),
    registry: RegistrySchema.parse(read("registry.json")),
  };
}

/** Frame times of one vault: the window at `cadenceHours`, plus its dense ranges; sorted, unique. */
export function frameTimes(manifest: ReplayManifest, vaultKey: string): string[] {
  const out = new Set<number>();
  const add = (from: string, to: string, hours: number) => {
    for (let s = secs(from); s <= secs(to); s += hours * HOUR) out.add(s);
  };
  add(manifest.window.from, manifest.window.to, manifest.cadenceHours);
  for (const d of manifest.dense) if (d.vault === vaultKey) add(d.from, d.to, d.cadenceHours);
  return [...out].sort((a, b) => a - b).map(iso);
}

const trimRpc = (method: string, result: unknown) => {
  if (method === "eth_getBlockByNumber" && result && typeof result === "object") {
    const b = result as { number: string; timestamp: string };
    return { number: b.number, timestamp: b.timestamp };
  }
  return result;
};

/** Last block with timestamp ≤ t: DefiLlama's block-by-time, checked and corrected with eth_getBlockByNumber. */
async function blockAt(src: Source, chainId: number, t: string): Promise<{ block: number; ts: number }> {
  const req = src.request(chainId, trimRpc);
  const target = secs(t);
  const guess = await src.get<{ height: number }>(`${LLAMA}/block/${CHAIN[chainId]?.llama}/${target}`, (b) => {
    const x = b as { height: number; timestamp: number };
    return { height: x.height, timestamp: x.timestamp };
  });
  const tsOf = async (n: number) =>
    Number.parseInt(
      ((await req({ method: "eth_getBlockByNumber", params: [hex(n), false] })) as { timestamp: string }).timestamp,
      16,
    );
  let h = guess.body.height;
  let ts = await tsOf(h);
  for (let i = 0; ts > target; i++) {
    if (i > 400) throw new Error(`block search on chain ${chainId} at ${t} did not converge`);
    h -= 1;
    ts = await tsOf(h);
  }
  for (let i = 0; i < 400; i++) {
    const next = await tsOf(h + 1);
    if (next > target) break;
    h += 1;
    ts = next;
  }
  return { block: h, ts };
}

type Ok<T> = { ok: true; value: T; ref: Parameters<FactBook["rpc"]>[3] } | { ok: false; error: string; ref: unknown };

type MarketRead = {
  id: Addr;
  params: { loan: Addr; collateral: Addr; oracle: Addr; lltv: bigint } | null;
  market: { tsa: bigint; tss: bigint; tba: bigint } | null;
  supplyShares: bigint | null;
  config: { cap: bigint; removableAt: bigint } | null;
  refs: Record<string, Ok<unknown>["ref"]>;
  price?: Ok<bigint>;
};

type FrameRead = {
  t: string;
  block: number;
  blockTs: number;
  totalAssets: Ok<bigint>;
  totalSupply: Ok<bigint>;
  sharePrice: Ok<bigint>;
  curator: Addr | null;
  lostAssets?: Ok<bigint>;
  markets: MarketRead[];
};

const v = <T>(r: Ok<unknown> | undefined): T | null => (r?.ok ? (r.value as T) : null);

async function readFrame(
  client: RpcClient,
  vault: Addr,
  morpho: Addr,
  v11: boolean,
  t: string,
  blockTs: number,
): Promise<FrameRead> {
  const V = { address: vault, abi: metaMorphoAbi as never };
  const one = [
    { ...V, functionName: "totalAssets" },
    { ...V, functionName: "totalSupply" },
    { ...V, functionName: "convertToAssets", args: [10n ** 18n] },
    { ...V, functionName: "withdrawQueueLength" },
    { ...V, functionName: "curator" },
    ...(v11 ? [{ ...V, functionName: "lostAssets" }] : []),
  ];
  const r1 = (await readChunked(client, one)) as Ok<unknown>[];
  const len = Number(v<bigint>(r1[3]) ?? 0n);
  const r2 = (await readChunked(
    client,
    Array.from({ length: len }, (_, i) => ({ ...V, functionName: "withdrawQueue", args: [BigInt(i)] })),
  )) as Ok<unknown>[];
  const ids = r2.map((r) => (r.ok ? lc(r.value as string) : null)).filter((x): x is Addr => x !== null);
  const M = { address: morpho, abi: morphoBlueAbi as never };
  const r3 = (await readChunked(
    client,
    ids.flatMap((id) => [
      { ...M, functionName: "idToMarketParams", args: [id] },
      { ...M, functionName: "market", args: [id] },
      { ...M, functionName: "position", args: [id, vault] },
      { ...V, functionName: "config", args: [id] },
    ]),
  )) as Ok<unknown>[];
  const markets: MarketRead[] = ids.map((id, i) => {
    const [pr, mr, po, co] = r3.slice(4 * i, 4 * i + 4) as [Ok<unknown>, Ok<unknown>, Ok<unknown>, Ok<unknown>];
    const params = v<readonly [string, string, string, string, bigint]>(pr);
    const market = v<readonly bigint[]>(mr);
    const position = v<readonly bigint[]>(po);
    const config = v<readonly [bigint, boolean, bigint]>(co);
    return {
      id,
      params: params
        ? { loan: lc(params[0]), collateral: lc(params[1]), oracle: lc(params[2]), lltv: params[4] }
        : null,
      market: market ? { tsa: market[0] as bigint, tss: market[1] as bigint, tba: market[2] as bigint } : null,
      supplyShares: position ? (position[0] as bigint) : null,
      config: config ? { cap: config[0], removableAt: config[2] } : null,
      refs: { market: mr.ref, position: po.ref, params: pr.ref, config: co.ref },
    };
  });
  const priced = markets.filter((m) => m.params && m.params.oracle !== ZERO && (m.supplyShares ?? 0n) > 0n);
  const r4 = (await readChunked(
    client,
    priced.map((m) => ({ address: m.params?.oracle as Addr, abi: oracleAbi as never, functionName: "price" })),
  )) as Ok<bigint>[];
  priced.forEach((m, i) => {
    m.price = r4[i];
  });
  const curator = v<string>(r1[4]);
  return {
    t,
    block: client.block,
    blockTs,
    totalAssets: r1[0] as Ok<bigint>,
    totalSupply: r1[1] as Ok<bigint>,
    sharePrice: r1[2] as Ok<bigint>,
    curator: curator && lc(curator) !== ZERO ? lc(curator) : null,
    ...(v11 ? { lostAssets: r1[5] as Ok<bigint> } : {}),
    markets,
  };
}

type PricePoint = { timestamp: number; price: number };
type LlamaChart = { coins: Record<string, { symbol?: string; prices: PricePoint[] }> };

/** Latest DefiLlama point at or before t, no older than PRICE_MAX_AGE; with its index for the jsonPath. */
function priceAt(chart: LlamaChart, coin: string, t: string): { price: number; i: number } | null {
  const pts = chart.coins[coin]?.prices ?? [];
  const target = secs(t);
  let best: { price: number; i: number; ts: number } | null = null;
  pts.forEach((pt, i) => {
    if (pt.timestamp <= target && pt.timestamp >= target - PRICE_MAX_AGE && (!best || pt.timestamp > best.ts)) {
      best = { price: pt.price, i, ts: pt.timestamp };
    }
  });
  return best ? { price: (best as { price: number }).price, i: (best as { i: number }).i } : null;
}

const MARKET_ID = /^0x[0-9a-f]{64}$/;
const pctLabel = (x: number) => `${Number((x * 100).toFixed(2))}%`;

/** Records (online) or replays (offline) the dataset and returns its frames, in vault order then time order. */
export async function buildFrames(dir: string, src: Source): Promise<ReplayFrame[]> {
  const { manifest, rules, registry } = loadDatasetFiles(dir);
  const regSymbols = new Set(registry.assets.map((a) => a.symbol.toLowerCase()));
  const regAsset = (chainId: number, a: string) =>
    registry.assets.find((x) => x.chainId === chainId && x.address === a);
  const frames: ReplayFrame[] = [];
  let index = 0;

  for (const vault of manifest.vaults) {
    const chainId = vault.chainId;
    const vaultAddr = lc(vault.address);
    const v11 = vault.version.includes("v1.1");
    const times = frameTimes(manifest, vault.key);
    const req = src.request(chainId, trimRpc);
    log(src, `${vault.label}: ${times.length} frames`);

    const blocks: { block: number; ts: number }[] = [];
    for (const t of times) blocks.push(await blockAt(src, chainId, t));

    // static reads at the first frame block: Morpho Blue address, asset, name
    const first = await createRpcClient(chainId, req, (blocks[0] as { block: number }).block);
    const V = { address: vaultAddr, abi: metaMorphoAbi as never };
    const [morphoR, assetR, nameR] = (await readChunked(first, [
      { ...V, functionName: "MORPHO" },
      { ...V, functionName: "asset" },
      { ...V, functionName: "name" },
    ])) as Ok<unknown>[];
    const morpho = lc(v<string>(morphoR) ?? ZERO);
    const asset = lc(v<string>(assetR) ?? ZERO);
    if (morpho === ZERO || asset === ZERO) throw new Error(`${vault.label}: MORPHO() or asset() failed`);

    const reads: FrameRead[] = [];
    for (const [i, t] of times.entries()) {
      const b = blocks[i] as { block: number; ts: number };
      const client = await createRpcClient(chainId, req, b.block);
      reads.push(await readFrame(client, vaultAddr, morpho, v11, t, b.ts));
      if (i % 10 === 0) log(src, `  frame ${i + 1}/${times.length} ${t} block ${b.block}`);
    }

    // token metadata at the last frame block (decimals and symbols do not change)
    const tokens = new Set<Addr>([asset]);
    const allocated = new Set<Addr>();
    for (const r of reads) {
      for (const m of r.markets) {
        if (!m.params) continue;
        tokens.add(m.params.loan);
        if (m.params.collateral !== ZERO) tokens.add(m.params.collateral);
        if ((m.supplyShares ?? 0n) > 0n && m.params.collateral !== ZERO) allocated.add(m.id);
      }
    }
    const tokenList = [...tokens].sort();
    const last = await createRpcClient(chainId, req, (blocks.at(-1) as { block: number }).block);
    const metaR = (await readChunked(
      last,
      tokenList.flatMap((address) => [
        { address, abi: erc20MetaAbi as never, functionName: "decimals" },
        { address, abi: erc20MetaAbi as never, functionName: "symbol" },
      ]),
    )) as Ok<unknown>[];
    const meta = new Map<Addr, { decimals: number | null; symbol: string | null }>();
    tokenList.forEach((a, i) => {
      const d = v<number | bigint>(metaR[2 * i]);
      const s = v<string>(metaR[2 * i + 1]);
      meta.set(a, { decimals: d === null ? null : Number(d), symbol: s });
    });

    // Morpho GraphQL: collateral of each allocated market at the frame times (no on-chain aggregate exists)
    const timeSet = new Set(times.map(secs));
    const winFrom = secs(times[0] as string);
    const winTo = secs(times.at(-1) as string);
    const opts = `options:{startTimestamp:${winFrom},endTimestamp:${winTo},interval:HOUR}`;
    const keepFramePoints = (pts: { x: number; y: unknown }[]) =>
      pts.filter((pt) => timeSet.has(pt.x)).sort((a, b) => a.x - b.x);
    const collateral = new Map<
      Addr,
      Awaited<
        ReturnType<
          typeof src.graphql<{
            data: { marketById: { historicalState: { collateralAssets: { x: number; y: string | null }[] } } };
          }>
        >
      >
    >();
    for (const id of [...allocated].sort()) {
      const g = await src.graphql<{
        data: { marketById: { historicalState: { collateralAssets: { x: number; y: string | null }[] } } };
      }>(
        MORPHO_GRAPHQL,
        `market-collateral:${chainId}:${id}`,
        `{ marketById(marketId:"${id}", chainId:${chainId}){ historicalState{ collateralAssets(${opts}){x y} } } }`,
        (b) => {
          const body = b as {
            data: { marketById: { historicalState: { collateralAssets: { x: number; y: unknown }[] } } };
          };
          return {
            data: {
              marketById: {
                historicalState: {
                  collateralAssets: keepFramePoints(body.data.marketById.historicalState.collateralAssets),
                },
              },
            },
          };
        },
      );
      collateral.set(id, g);
    }
    // Morpho GraphQL hourly share price: a cross-check of the on-chain convertToAssets (kept, not used in frames)
    await src.graphql(
      MORPHO_GRAPHQL,
      `vault-share-price:${chainId}:${vaultAddr}`,
      `{ vaultByAddress(address:"${vaultAddr}", chainId:${chainId}){ historicalState{ sharePriceNumber(${opts}){x y} } } }`,
      (b) => {
        const body = b as {
          data: { vaultByAddress: { historicalState: { sharePriceNumber: { x: number; y: unknown }[] } } };
        };
        return {
          data: {
            vaultByAddress: {
              historicalState: {
                sharePriceNumber: keepFramePoints(body.data.vaultByAddress.historicalState.sharePriceNumber),
              },
            },
          },
        };
      },
    );

    // DefiLlama: USD price of the vault asset and the market price of every allocated collateral
    const coins = [
      asset,
      ...[...allocated].sort().flatMap((id) => {
        const c = reads.flatMap((r) => r.markets).find((m) => m.id === id)?.params?.collateral;
        return c ? [c] : [];
      }),
    ];
    const charts = new Map<Addr, Awaited<ReturnType<typeof src.get<LlamaChart>>>>();
    for (const c of [...new Set(coins)].sort()) {
      const coin = `${CHAIN[chainId]?.llama}:${c}`;
      const start = winFrom - 3 * HOUR;
      const span = Math.ceil((winTo - start) / HOUR) + 1;
      const url = `${LLAMA}/chart/${coin}?start=${start}&span=${span}&period=1h`;
      const res = await src.get<LlamaChart>(url, (b) => {
        const body = b as LlamaChart;
        const out: LlamaChart = { coins: {} };
        for (const [k, x] of Object.entries(body.coins ?? {})) {
          out.coins[k] = { prices: x.prices.map((pt) => ({ timestamp: pt.timestamp, price: pt.price })) };
          if (x.symbol) (out.coins[k] as { symbol?: string }).symbol = x.symbol;
        }
        return out;
      });
      charts.set(c, res);
    }

    // ── compose the frames ──────────────────────────────────────────────────────────────────────
    const assetDec = meta.get(asset)?.decimals;
    if (assetDec == null) throw new Error(`${vault.label}: decimals() of the asset failed`);
    const unit = 10 ** assetDec;
    const posId = slugOf(vault.label, chainId);
    const vaultName = sanitizeLabel(v<string>(nameR), MAX_NAME_LENGTH) ?? `Morpho vault ${vaultAddr.slice(0, 8)}…`;
    let shares: number | null = null;
    let sharesFact: string | null = null;

    for (const r of reads) {
      const t = r.t;
      const f = new FactBook(t as never);
      const vf = (field: string) => `venue:${chainId}:${vaultAddr}.${field}`;
      const mf = (id: string, field: string) => `market:${chainId}:${id}.${field}`;
      const rpcNum = (
        id: string,
        res: Ok<unknown> | undefined,
        scale: number,
        unitName: "token" | "ratio" = "token",
      ) =>
        res?.ok
          ? f.rpc(id, Number(res.value as bigint) / scale, unitName, res.ref)
          : f.missing(id, unitName, "the archive call failed");

      const usdcChart = charts.get(asset);
      const usdcPt = usdcChart ? priceAt(usdcChart.body, `${CHAIN[chainId]?.llama}:${asset}`, t) : null;
      const usd: Num = usdcPt
        ? f.http(
            `price:${chainId}:${asset}`,
            usdcPt.price,
            "usd",
            usdcChart as never,
            `$.coins["${CHAIN[chainId]?.llama}:${asset}"].prices[${usdcPt.i}].price`,
          )
        : f.missing(`price:${chainId}:${asset}`, "usd", "no DefiLlama price within 2 h before the frame");
      const totalAssets = rpcNum(vf("totalAssets"), r.totalAssets, unit);
      const sharePrice = rpcNum(`pos:${posId}.sharePrice`, r.sharePrice, unit, "ratio");

      if (shares === null) {
        if (sharePrice.v === null || usd.v === null)
          throw new Error(`${vault.label}: no share price or USD price at the first frame`);
        shares = rules.depositor.depositUsd / (sharePrice.v * usd.v);
        sharesFact = `pos:${posId}.balanceToken`;
      }
      const balance = f.derive(
        sharesFact as string,
        shares,
        "token",
        `synthetic depositor: ${rules.depositor.depositUsd} USD / (sharePrice × assetPriceUsd) at the first frame (${times[0]}), share count held constant`,
        [],
      );
      const valueUsd = f.derive(
        `pos:${posId}.valueUsd`,
        sharePrice.v === null || usd.v === null ? null : shares * sharePrice.v * usd.v,
        "usd",
        "balanceToken × sharePrice × assetPriceUsd",
        [balance.f, sharePrice.f, usd.f],
      );
      const tvlUsd = f.derive(
        vf("tvlUsd"),
        totalAssets.v === null || usd.v === null ? null : totalAssets.v * usd.v,
        "usd",
        "totalAssets × assetPriceUsd",
        [totalAssets.f, usd.f],
      );

      const allocations: VenueInput["allocations"] = [];
      const markets: MarketInput[] = [];
      const pending: PendingInput[] = [];
      const freeParts: string[] = [];
      let free = 0;
      let freeUnknown = usd.v === null;
      const marketPrices: Record<string, Num> = {};
      const tokenMeta: NonNullable<CollectInputs["tokens"]> = {};

      for (const m of r.markets) {
        if (!MARKET_ID.test(m.id)) continue;
        if (!m.params || !m.market || m.supplyShares === null) {
          freeUnknown = true;
          continue;
        }
        const allocRaw = m.market.tss > 0n ? (m.supplyShares * m.market.tsa) / m.market.tss : 0n;
        const allocTok = f.derive(
          mf(m.id, "vaultSupplyAssets"),
          Number(allocRaw) / unit,
          "token",
          "position.supplyShares × market.totalSupplyAssets / market.totalSupplyShares (interest since lastUpdate not accrued)",
          [
            f.rpc(mf(m.id, "vaultSupplyShares"), Number(m.supplyShares), "count", m.refs.position as never).f,
            f.rpc(mf(m.id, "totalSupplyAssets"), Number(m.market.tsa) / unit, "token", m.refs.market as never).f,
            f.rpc(mf(m.id, "totalSupplyShares"), Number(m.market.tss), "count", m.refs.market as never).f,
          ],
        );
        const allocUsd = usd.v === null ? null : (allocTok.v ?? 0) * usd.v;
        const liquidityTok = Number(m.market.tsa > m.market.tba ? m.market.tsa - m.market.tba : 0n) / unit;
        const liquidity = f.derive(
          mf(m.id, "liquidityAssets"),
          liquidityTok,
          "token",
          "max(0, totalSupplyAssets − totalBorrowAssets)",
          [
            mf(m.id, "totalSupplyAssets"),
            f.rpc(mf(m.id, "totalBorrowAssets"), Number(m.market.tba) / unit, "token", m.refs.market as never).f,
          ],
        );
        const idle = m.params.collateral === ZERO;
        const removal = m.config && m.config.removableAt > 0n ? Number(m.config.removableAt) : null;
        const loanMeta = meta.get(m.params.loan);
        const collMeta = meta.get(m.params.collateral);
        const label = idle
          ? "idle market"
          : `${tokenLabel(regAsset(chainId, m.params.collateral)?.symbol, collMeta?.symbol, m.params.collateral, regSymbols)} / ${tokenLabel(regAsset(chainId, m.params.loan)?.symbol, loanMeta?.symbol, m.params.loan, regSymbols)} (${pctLabel(Number(m.params.lltv) / 1e18)})`;

        if (allocUsd !== null && allocUsd >= MIN_ALLOCATION_USD) {
          const a = f.derive(
            idle ? vf("alloc.idle.usd") : vf(`alloc.${m.id}.usd`),
            allocUsd,
            "usd",
            "vaultSupplyAssets × assetPriceUsd",
            [allocTok.f, usd.f],
          );
          if (idle) allocations.push({ market: null, allocationUsd: a, role: "idle" });
          else allocations.push({ market: m.id, allocationUsd: a });
          free += Math.min(allocUsd, liquidityTok * (usd.v as number));
          freeParts.push(a.f, liquidity.f);
          if (!idle) {
            const collDec = collMeta?.decimals;
            const oracleRaw = m.price?.ok ? m.price.value : null;
            const oraclePrice = m.price?.ok
              ? f.rpc(mf(m.id, "oraclePrice"), Number(oracleRaw) / 1e36, "ratio", m.price.ref)
              : f.missing(mf(m.id, "oraclePrice"), "ratio", "price() of the market oracle failed");
            void (oraclePrice.v === null || collDec == null || usd.v === null
              ? f.missing(mf(m.id, "oraclePriceUsd"), "usd", "oracle price, collateral decimals or asset price missing")
              : f.derive(
                  mf(m.id, "oraclePriceUsd"),
                  oraclePrice.v * 10 ** (collDec - assetDec) * usd.v,
                  "usd",
                  "oraclePrice × 10^(collateralDecimals − loanDecimals) × loanPriceUsd (USD per collateral token, as the market sees it)",
                  [oraclePrice.f, usd.f],
                ));
            const g = collateral.get(m.id);
            const pts = g?.body.data.marketById.historicalState.collateralAssets ?? [];
            const gi = pts.findIndex((pt) => pt.x === secs(t));
            let collateralUsd: Num | null = null;
            if (gi >= 0 && pts[gi]?.y != null && oracleRaw !== null && usd.v !== null) {
              const raw = BigInt(pts[gi]?.y as string);
              const coll = f.http(
                mf(m.id, "collateralRaw"),
                Number(raw),
                "count",
                g as never,
                `$.data.marketById.historicalState.collateralAssets[${gi}].y`,
              );
              collateralUsd = f.derive(
                mf(m.id, "collateralUsd"),
                (Number((raw * oracleRaw) / 10n ** 36n) / unit) * usd.v,
                "usd",
                "totalCollateral × oraclePrice / 1e36 × loanPriceUsd (Morpho GraphQL hourly collateral)",
                [coll.f, oraclePrice.f, usd.f],
              );
            }
            const supplyUsd = f.derive(
              mf(m.id, "supplyUsd"),
              usd.v === null ? null : (Number(m.market.tsa) / unit) * usd.v,
              "usd",
              "totalSupplyAssets × loanPriceUsd",
              [mf(m.id, "totalSupplyAssets"), usd.f],
            );
            const borrowUsd = f.derive(
              mf(m.id, "borrowUsd"),
              usd.v === null ? null : (Number(m.market.tba) / unit) * usd.v,
              "usd",
              "totalBorrowAssets × loanPriceUsd",
              [mf(m.id, "totalBorrowAssets"), usd.f],
            );
            const lltv = f.rpc(mf(m.id, "lltv"), Number(m.params.lltv) / 1e18, "ratio", m.refs.params as never);
            const utilization = f.derive(
              mf(m.id, "utilization"),
              m.market.tsa > 0n ? Number(m.market.tba) / Number(m.market.tsa) : null,
              "ratio",
              "totalBorrowAssets / totalSupplyAssets",
              [mf(m.id, "totalBorrowAssets"), mf(m.id, "totalSupplyAssets")],
            );
            markets.push({
              chainId: chainId as never,
              key: m.id,
              label,
              protocol: "morpho",
              pooled: false,
              loanAssetAddress: m.params.loan,
              collateralAssetAddress: m.params.collateral,
              oracleAddress: m.params.oracle,
              supplyUsd,
              borrowUsd,
              collateralUsd,
              lltv,
              utilization,
              url: `https://app.morpho.org/${CHAIN[chainId]?.app}/market/${m.id}`,
            });
            for (const tok of [m.params.loan, m.params.collateral]) {
              const mt = meta.get(tok);
              const sym = sanitizeLabel(mt?.symbol, 16);
              if (sym && mt?.decimals != null) tokenMeta[`${chainId}:${tok}`] = { symbol: sym, decimals: mt.decimals };
            }
            const chart = charts.get(m.params.collateral);
            const coin = `${CHAIN[chainId]?.llama}:${m.params.collateral}`;
            const mp = chart ? priceAt(chart.body, coin, t) : null;
            if (mp && chart) {
              marketPrices[`${chainId}:${m.params.collateral}`] = f.http(
                `marketPrice:${chainId}:${m.params.collateral}`,
                mp.price,
                "usd",
                chart as never,
                `$.coins["${coin}"].prices[${mp.i}].price`,
              );
            }
          }
        }
        if (removal !== null) {
          const id = vf(`pending.${pending.length}`);
          f.store.facts[id] = {
            id,
            value: `config(${m.id}).removableAt = ${removal}`,
            unit: "text",
            asOf: t as never,
            confidence: "exact",
            source: { kind: "rpc", ...(m.refs.config as object), to: vaultAddr } as never,
          };
          pending.push({
            kind: "other",
            description: `Market ${label} is scheduled for removal`,
            executableAt: iso(removal) as never,
            market: allocUsd !== null && allocUsd >= MIN_ALLOCATION_USD && !idle ? m.id : null,
            f: id,
          });
        }
      }
      const freeUsd = f.derive(
        vf("freeUsd"),
        freeUnknown ? null : free,
        "usd",
        "idle + Σ min(allocation, market liquidity) over the withdraw queue",
        [usd.f, ...freeParts],
      );
      const venue: VenueInput = {
        chainId: chainId as never,
        address: vaultAddr,
        label: vaultName,
        protocol: "morpho",
        kind: "morpho-vault-v1",
        protocolSlug: "morpho",
        denomAssetAddress: asset,
        curatorAddress: r.curator,
        pooled: false,
        tvlUsd,
        utilization: null,
        freeUsd,
        paused: false,
        frozen: false,
        url: `https://app.morpho.org/${CHAIN[chainId]?.app}/vault/${vaultAddr}`,
        allocations,
        pending,
      };
      if (r.lostAssets) {
        const lost = rpcNum(vf("lostAssets"), r.lostAssets, unit);
        venue.lostAssetsUsd = f.derive(
          vf("lostAssetsUsd"),
          lost.v === null || usd.v === null ? null : lost.v * usd.v,
          "usd",
          "lostAssets × assetPriceUsd",
          [lost.f, usd.f],
        );
      }
      const assetMeta = meta.get(asset);
      const inputs: CollectInputs = {
        schemaVersion: "1.0",
        collectedAt: t as never,
        synthetic: false,
        wallets: [{ id: rules.depositor.walletId, label: "Synthetic depositor", address: rules.depositor.address }],
        blocks: { [String(chainId)]: r.block },
        positions: [
          {
            id: posId,
            label: vaultName,
            wallet: rules.depositor.walletId,
            protocol: "morpho-vault-v1",
            chainId: chainId as never,
            tokenAddress: vaultAddr,
            venueAddress: vaultAddr,
            denomAssetAddress: asset,
            balanceToken: balance,
            valueUsd,
            sharePrice,
            apy: { stated: null, base: null, reward: null },
          },
        ],
        venues: [venue],
        markets,
        facts: f.facts as never,
        sources: [
          {
            id: `morpho-vault-v1:${chainId}:${vaultAddr}`,
            label: `Morpho vault ${vaultName} (archive eth_call)`,
            ok: true,
            fetchedAt: t as never,
            error: null,
          },
        ],
        tokens: {
          ...(assetMeta?.symbol && assetMeta.decimals != null && !regAsset(chainId, asset)
            ? {
                [`${chainId}:${asset}`]: {
                  symbol: sanitizeLabel(assetMeta.symbol, 16) ?? "token",
                  decimals: assetMeta.decimals,
                },
              }
            : {}),
          ...tokenMeta,
        },
        marketPrices,
      };
      frames.push({ index, vault: vault.key, t: t as never, blocks: { [String(chainId)]: r.block }, inputs });
      index++;
    }
  }
  return frames;
}

export const slugOf = (label: string, chainId: number) =>
  `${label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}-${chainId}`;

function log(src: Source, msg: string) {
  if (!src.offline) process.stderr.write(`${msg}\n`);
}

export const frameFile = (index: number) => `${String(index).padStart(3, "0")}.json`;
export const serializeFrame = (frame: ReplayFrame) => `${JSON.stringify(frame)}\n`;
