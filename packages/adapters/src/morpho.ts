import { entityLabel, MAX_NAME_LENGTH, sanitizeLabel } from "@lookthrough/core";
import type { Address, ChainId, MarketInput, Num, PendingEffect, PendingInput, VenueInput } from "@lookthrough/schema";
import { morphoOracleAbi } from "./abis.ts";
import { CHAIN_SLUG, MORPHO_API, ZERO_ADDRESS } from "./addresses.ts";
import { readVault } from "./erc4626.ts";
import { type HttpResult, isoNow } from "./http.ts";
import type { Adapter, AdapterContext, AdapterOutput, PositionSpec } from "./types.ts";
import {
  errorText,
  failedSource,
  lltvLabel,
  marketFact,
  mul,
  needDecimals,
  okSource,
  tokenMeta,
  venueFact,
} from "./util.ts";

type Spec = Extract<PositionSpec, { protocol: "morpho-vault-v1" | "morpho-vault-v2" }>;

type Timed = { value: string; valid_at_timestamp: number } | null;
type V1Allocation = {
  market_id: string;
  supply_assets: string;
  /** current supply cap (raw asset units); absent in older recordings */
  supply_cap?: string;
  withdraw_queue_index: number | null;
  pending: { supply_cap: Timed; removal: { valid_at_timestamp: number } | null };
};
type V2Cap = {
  cap_type: string;
  market_id?: string;
  allocated_assets: string;
  absolute_cap: string;
  relative_cap_wad: string;
  pending: { absolute_cap: Timed; relative_cap_wad: Timed };
};
type V2Allocation = {
  adapter_address: string;
  adapter_kind: string;
  pending: { removal: { valid_at_timestamp: number } | null };
  caps: V2Cap[];
};
type MarketParams = {
  loan_token: string;
  collateral_token: string;
  oracle_address: string;
  lltv_wad: string;
};
type MarketState = { total_supply_assets: string; total_borrow_assets: string };
type MarketHistoryPoint = { timestamp: number; total_collateral_assets: string };

const lc = (a: string) => a.toLowerCase() as Address;
/** M-2: REST fields become node ids, fact ids and URL paths, so they are checked at the boundary */
const MARKET_ID = /^0x[0-9a-f]{64}$/;
const isAddress = (a: unknown): a is string => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a);
const restAddress = (a: unknown, what: string): Address => {
  if (!isAddress(a)) throw new Error(`malformed ${what} address from the Morpho API`);
  return lc(a);
};
const tsIso = (t: number) => isoNow(new Date(t * 1000));
const MIN_ALLOCATION_USD = 1;

function memo<T>(ctx: AdapterContext, key: string, make: () => Promise<T>): Promise<T> {
  const hit = ctx.cache.get(key);
  if (hit) return hit as Promise<T>;
  const p = make();
  ctx.cache.set(key, p);
  return p;
}

const api = <T>(ctx: AdapterContext, path: string) =>
  memo(ctx, `http:${path}`, () => ctx.http.getJson<{ data: T }>(`${MORPHO_API}/${path}`));

export type MorphoMarket = { input: MarketInput; liquidityLoan: number | null; liquidityFact: string | undefined };

/**
 * One Morpho Blue market: params and state from REST, collateral value through the market's own oracle at the
 * snapshot block. Returns null for the idle market (no collateral, no oracle).
 */
export function fetchMarket(ctx: AdapterContext, chainId: ChainId, marketId: string): Promise<MorphoMarket | null> {
  return memo(ctx, `morpho-market:${chainId}:${marketId}`, async () => {
    if (!MARKET_ID.test(marketId.toLowerCase())) throw new Error("malformed market id from the Morpho API");
    const sel = `${chainId}:${marketId.toLowerCase()}`;
    const params = await api<MarketParams>(ctx, `blue/markets/${sel}`);
    const p = params.body.data;
    const collateral = restAddress(p.collateral_token, "collateral token");
    if (collateral === ZERO_ADDRESS) return null;
    const loan = restAddress(p.loan_token, "loan token");
    const oracle = restAddress(p.oracle_address, "oracle");
    const [state, history, meta, loanPrice] = await Promise.all([
      api<MarketState>(ctx, `blue/markets/${sel}/state`),
      api<MarketHistoryPoint[]>(ctx, `blue/markets/${sel}/state/history`).catch(() => null),
      tokenMeta(ctx, [loan, collateral]),
      ctx.prices.usd(chainId, loan),
    ]);
    const loanMeta = meta.get(loan);
    const collMeta = meta.get(collateral);
    const unit = 10 ** needDecimals(loanMeta, loan);
    const f = ctx.facts;
    const key = marketId.toLowerCase();
    const s = state.body.data;
    const supply = f.http(
      marketFact(chainId, key, "supplyAssets"),
      Number(s.total_supply_assets) / unit,
      "token",
      state,
      "$.data.total_supply_assets",
    );
    const borrow = f.http(
      marketFact(chainId, key, "borrowAssets"),
      Number(s.total_borrow_assets) / unit,
      "token",
      state,
      "$.data.total_borrow_assets",
    );
    const lltv = f.http(
      marketFact(chainId, key, "lltv"),
      Number(p.lltv_wad) / 1e18,
      "ratio",
      params,
      "$.data.lltv_wad",
    );
    const supplyUsd = f.derive(
      marketFact(chainId, key, "supplyUsd"),
      mul(supply, loanPrice),
      "usd",
      "totalSupplyAssets × loanPriceUsd",
      [supply.f, loanPrice.f],
    );
    const borrowUsd = f.derive(
      marketFact(chainId, key, "borrowUsd"),
      mul(borrow, loanPrice),
      "usd",
      "totalBorrowAssets × loanPriceUsd",
      [borrow.f, loanPrice.f],
    );
    const utilization = f.derive(
      marketFact(chainId, key, "utilization"),
      supply.v ? (borrow.v ?? 0) / supply.v : null,
      "ratio",
      "totalBorrowAssets / totalSupplyAssets",
      [borrow.f, supply.f],
    );
    const liquidity = f.derive(
      marketFact(chainId, key, "liquidityAssets"),
      supply.v === null || borrow.v === null ? null : Math.max(0, supply.v - borrow.v),
      "token",
      "max(0, totalSupplyAssets − totalBorrowAssets)",
      [supply.f, borrow.f],
    );
    let collateralUsd: Num | null = null;
    const points = history?.body.data ?? [];
    const last = points.reduce<MarketHistoryPoint | null>((a, b) => (a && a.timestamp >= b.timestamp ? a : b), null);
    if (history && last) {
      const idx = points.indexOf(last);
      const coll = f.http(
        marketFact(chainId, key, "collateralRaw"),
        Number(last.total_collateral_assets),
        "token",
        history,
        `$.data[${idx}].total_collateral_assets`,
        "estimate",
      );
      const [px] = await ctx.rpc.read([{ address: oracle, abi: morphoOracleAbi, functionName: "price" }]);
      if (px?.ok && typeof px.value === "bigint") {
        const priceFact = f.rpc(marketFact(chainId, key, "oraclePrice"), Number(px.value) / 1e36, "ratio", px.ref);
        const inLoan = Number((BigInt(last.total_collateral_assets) * px.value) / 10n ** 36n) / unit;
        collateralUsd = f.derive(
          marketFact(chainId, key, "collateralUsd"),
          loanPrice.v === null ? null : inLoan * loanPrice.v,
          "usd",
          "totalCollateral × oraclePrice / 1e36 × loanPriceUsd (daily collateral point)",
          [coll.f, priceFact.f, loanPrice.f],
        );
      }
    }
    const input: MarketInput = {
      chainId,
      key,
      label: `${collMeta?.symbol ?? "Unknown token"} / ${loanMeta?.symbol ?? "Unknown token"} (${lltvLabel(lltv.v ?? 0)})`,
      protocol: "morpho",
      pooled: false,
      loanAssetAddress: loan,
      collateralAssetAddress: collateral,
      oracleAddress: oracle,
      supplyUsd,
      borrowUsd,
      collateralUsd,
      lltv,
      utilization,
      url: `https://app.morpho.org/${CHAIN_SLUG[chainId]}/market/${key}`,
    };
    return { input, liquidityLoan: liquidity.v, liquidityFact: liquidity.f };
  });
}

type VaultMeta = { name: string; curator: string | null };
type RestCurator = {
  curator_id: string;
  name: string;
  verified: boolean;
  addresses: { chain_id: number; curator_address: string }[];
};
const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/**
 * C-22: name of a curator address without a registry record, from Morpho's verified curator list (`/curators`).
 * The name is untrusted (M-1): sanitized here and again in the engine. A failing request only loses the name.
 */
export async function resolveCurator(
  ctx: AdapterContext,
  chainId: ChainId,
  address: Address,
): Promise<{ slug: string; name: string } | null> {
  if (ctx.registry.curators.some((c) => c.chainId === chainId && c.address === address)) return null;
  const key = `${chainId}:${address}`;
  const known = ctx.curators?.get(key);
  if (known) return known;
  let list: RestCurator[];
  try {
    list = (await api<RestCurator[]>(ctx, "curators")).body.data;
  } catch {
    return null;
  }
  if (!Array.isArray(list)) return null;
  for (const c of list) {
    if (c?.verified !== true || !Array.isArray(c.addresses)) continue;
    const hit = c.addresses.some(
      (a) => a?.chain_id === chainId && isAddress(a.curator_address) && lc(a.curator_address) === address,
    );
    if (!hit) continue;
    const name = sanitizeLabel(c.name, MAX_NAME_LENGTH);
    const slug = typeof c.curator_id === "string" && SLUG.test(c.curator_id) ? c.curator_id.slice(0, 48) : null;
    if (!name || !slug) return null;
    // a registry curator with the same name keeps its own slug, so one curator is one node
    const reg = ctx.registry.curators.find((r) => r.name.toLowerCase() === name.toLowerCase());
    const out = { slug: reg?.slug ?? slug, name: reg?.name ?? name };
    ctx.curators?.set(key, out);
    return out;
  }
  return null;
}

const fmtUsd = (n: number | null) =>
  n === null
    ? "?"
    : n >= 1e6
      ? `$${Number((n / 1e6).toFixed(1))}M`
      : n >= 1e3
        ? `$${Number((n / 1e3).toFixed(1))}K`
        : `$${n.toFixed(0)}`;

/** Morpho vault V1 (MetaMorpho) and V2: ERC-4626 reads over RPC, allocations, liquidity and pending from REST v0. */
export const morphoAdapter: Adapter<Spec> = async (spec, ctx): Promise<AdapterOutput> => {
  const { vault, chainId } = spec;
  const v2 = spec.protocol === "morpho-vault-v2";
  const route = v2 ? "vaults-v2" : "vaults-v1";
  const sel = `${chainId}:${vault}`;
  const [r, metaRes] = await Promise.all([readVault(ctx, spec.id, vault), api<VaultMeta>(ctx, `${route}/${sel}`)]);
  /** REST names are untrusted (M-1): sanitized, or a neutral label with the masked address */
  const vaultName = entityLabel({
    kind: "morpho-vault",
    chainId,
    assetSymbol: r.assetSymbol,
    name: sanitizeLabel(metaRes.body.data.name, MAX_NAME_LENGTH),
    address: vault,
  });
  const price = await ctx.prices.usd(chainId, r.asset);
  const f = ctx.facts;
  const unit = 10 ** r.assetDecimals;
  const vf = (field: string) => venueFact(chainId, vault, field);
  const tvlUsd = f.derive(vf("tvlUsd"), mul(r.totalAssets, price), "usd", "totalAssets × priceUsd", [
    r.totalAssets.f,
    price.f,
  ]);
  const valueUsd = f.derive(
    `pos:${spec.id}.valueUsd`,
    mul(r.assets, price),
    "usd",
    "convertToAssets(balance) × priceUsd",
    [r.assets.f, price.f],
  );
  const usdOf = (raw: string | number) => (price.v === null ? null : (Number(raw) / unit) * price.v);
  /** worth a market fetch: at least MIN_ALLOCATION_USD allocated (any amount when unpriced), or a pending change */
  const relevant = (raw: string, hasPending: boolean) => {
    const usd = usdOf(raw);
    return hasPending || (usd === null ? Number(raw) > 0 : usd >= MIN_ALLOCATION_USD);
  };

  const allocations: VenueInput["allocations"] = [];
  const pending: PendingInput[] = [];
  const markets = new Map<string, MarketInput>();
  const sources: AdapterOutput["sources"] = [];
  let freeUsd: Num;

  /** C-28: the structured effect of a pending action; numbers are http facts `{pending fact}.fromUsd|toUsd|from|to` */
  type EffectSpec =
    | { kind: "supply-cap"; market: string; from: [string | null, string]; to: [string, string] }
    | { kind: "relative-cap"; market: string; from: [string, string]; to: [string, string] }
    | { kind: "market-removal"; market: string }
    | { kind: "adapter-removal"; adapter: Address; markets: string[] }
    | { kind: "other"; note: string };
  const addPending = (
    kind: PendingInput["kind"],
    description: string,
    at: number | null,
    market: string | null,
    src: HttpResult,
    path: string,
    effect: EffectSpec,
  ) => {
    const id = vf(`pending.${pending.length}`);
    f.store.facts[id] = {
      id,
      value: description,
      unit: "text",
      asOf: f.store.asOf,
      confidence: "exact",
      source: { kind: "http", url: src.url, jsonPath: path, fetchedAt: src.fetchedAt },
    };
    const usdFact = (field: string, [raw, jsonPath]: [string | null, string]) =>
      raw === null
        ? f.missing(`${id}.${field}`, "usd", "current cap not reported")
        : f.http(`${id}.${field}`, usdOf(raw), "usd", src, jsonPath);
    const wadFact = (field: string, [raw, jsonPath]: [string, string]) =>
      f.http(`${id}.${field}`, Number(raw) / 1e18, "ratio", src, jsonPath);
    let e: PendingEffect;
    switch (effect.kind) {
      case "supply-cap":
        e = {
          kind: "supply-cap",
          market: effect.market,
          fromUsd: usdFact("fromUsd", effect.from),
          toUsd: usdFact("toUsd", effect.to),
        };
        break;
      case "relative-cap":
        e = {
          kind: "relative-cap",
          market: effect.market,
          from: wadFact("from", effect.from),
          to: wadFact("to", effect.to),
        };
        break;
      default:
        e = effect;
    }
    pending.push({
      kind,
      description,
      executableAt: at === null ? null : tsIso(at),
      market,
      f: id,
      effect: e,
      revocable: true,
    });
  };

  /** M8: one failing market request fails that market only; its allocation stays, counted as unallocated */
  const failedMarkets: string[] = [];
  const load = (marketId: string): Promise<{ m: MorphoMarket | null } | { error: unknown }> =>
    fetchMarket(ctx, chainId, marketId).then(
      (m) => ({ m }),
      (error: unknown) => ({ error }),
    );
  const shortId = (id: string) => `${id.slice(0, 10)}…`;

  if (!v2) {
    const res = await api<{ allocations: V1Allocation[] }>(ctx, `vaults-v1/${sel}/allocations`);
    const rows = res.body.data.allocations;
    const loaded = await Promise.all(
      rows.map((a) =>
        relevant(a.supply_assets, !!(a.pending.supply_cap || a.pending.removal))
          ? load(a.market_id)
          : Promise.resolve(undefined),
      ),
    );
    const freeParts: { v: number; f: string[] }[] = [];
    /** M6: any unknown part of the withdraw queue makes the whole free liquidity unknown */
    let freeUnknown = false;
    rows.forEach((a, i) => {
      const l = loaded[i];
      if (l === undefined) return;
      const usd = usdOf(a.supply_assets);
      const path = `$.data.allocations[${i}].supply_assets`;
      const m = "m" in l ? l.m : undefined;
      let label = "idle market";
      if ("error" in l) {
        const key = String(a.market_id).toLowerCase();
        const valid = MARKET_ID.test(key);
        failedMarkets.push(`${valid ? shortId(key) : "malformed id"}: ${errorText(l.error)}`);
        if (valid) {
          allocations.push({ market: key, allocationUsd: f.http(vf(`alloc.${key}.usd`), usd, "usd", res, path) });
        }
        if (a.withdraw_queue_index !== null) freeUnknown = true;
        label = valid ? `market ${shortId(key)}` : "a market with a malformed id";
      } else if (!m) {
        const idle = f.http(vf("alloc.idle.usd"), usd, "usd", res, path);
        allocations.push({ market: null, allocationUsd: idle, role: "idle" });
        if (idle.v !== null) freeParts.push({ v: idle.v, f: [idle.f] });
        else freeUnknown = true;
      } else {
        markets.set(m.input.key, m.input);
        label = m.input.label;
        const alloc = f.http(vf(`alloc.${m.input.key}.usd`), usd, "usd", res, path);
        allocations.push({ market: m.input.key, allocationUsd: alloc });
        if (a.withdraw_queue_index !== null) {
          if (alloc.v !== null && m.liquidityLoan !== null && price.v !== null) {
            freeParts.push({ v: Math.min(alloc.v, m.liquidityLoan * price.v), f: [alloc.f, m.liquidityFact ?? ""] });
          } else {
            freeUnknown = true;
          }
        }
      }
      const marketKey = m ? m.input.key : null;
      if (a.pending.supply_cap) {
        const description = `Supply cap of ${label} changes to ${fmtUsd(usdOf(a.pending.supply_cap.value))}`;
        addPending(
          "cap-change",
          description,
          a.pending.supply_cap.valid_at_timestamp,
          marketKey,
          res,
          `$.data.allocations[${i}].pending.supply_cap`,
          marketKey
            ? {
                kind: "supply-cap",
                market: marketKey,
                from: [typeof a.supply_cap === "string" ? a.supply_cap : null, `$.data.allocations[${i}].supply_cap`],
                to: [a.pending.supply_cap.value, `$.data.allocations[${i}].pending.supply_cap.value`],
              }
            : { kind: "other", note: description },
        );
      }
      if (a.pending.removal) {
        const description = `Market ${label} is scheduled for removal`;
        addPending(
          "other",
          description,
          a.pending.removal.valid_at_timestamp,
          marketKey,
          res,
          `$.data.allocations[${i}].pending.removal`,
          marketKey ? { kind: "market-removal", market: marketKey } : { kind: "other", note: description },
        );
      }
    });
    freeUsd = f.derive(
      vf("freeUsd"),
      freeUnknown || price.v === null ? null : freeParts.reduce((s, x) => s + x.v, 0),
      "usd",
      "idle + Σ min(allocation, market liquidity) over the withdraw queue",
      [price.f, ...freeParts.flatMap((x) => x.f)],
    );
  } else {
    const [res, wo] = await Promise.all([
      api<{ allocations: V2Allocation[] }>(ctx, `vaults-v2/${sel}/allocations`),
      api<{ idle_assets: string; liquidity_adapter_available_assets: string }>(
        ctx,
        `vaults-v2/${sel}/withdrawal-options`,
      ),
    ]);
    const rows = res.body.data.allocations;
    const unsupported = new Set<string>();
    /** M7: one market can sit behind several adapters; allocated_assets are summed per market key */
    const perMarket = new Map<string, { raw: string; path: string }[]>();
    for (const [ai, a] of rows.entries()) {
      if (a.adapter_kind !== "morpho_market_v1_v2") {
        unsupported.add(a.adapter_kind);
        continue;
      }
      if (a.pending.removal) {
        addPending(
          "adapter-removal",
          `Adapter ${lc(a.adapter_address).slice(0, 10)}… is scheduled for removal`,
          a.pending.removal.valid_at_timestamp,
          null,
          res,
          `$.data.allocations[${ai}].pending.removal`,
          isAddress(a.adapter_address)
            ? {
                kind: "adapter-removal",
                adapter: lc(a.adapter_address),
                markets: a.caps
                  .filter((c) => c.cap_type === "market_v1" && typeof c.market_id === "string")
                  .map((c) => (c.market_id as string).toLowerCase())
                  .filter((k) => MARKET_ID.test(k)),
              }
            : { kind: "other", note: "adapter scheduled for removal" },
        );
      }
      const caps = a.caps
        .map((c, ci) => ({ c, ci }))
        .filter(
          ({ c }) =>
            c.cap_type === "market_v1" &&
            c.market_id &&
            relevant(c.allocated_assets, !!(c.pending.absolute_cap || c.pending.relative_cap_wad)),
        );
      const loaded = await Promise.all(caps.map(({ c }) => load(c.market_id as string)));
      caps.forEach(({ c, ci }, k) => {
        const l = loaded[k];
        if (!l) return;
        if ("error" in l) {
          const key = String(c.market_id).toLowerCase();
          failedMarkets.push(`${MARKET_ID.test(key) ? shortId(key) : "malformed id"}: ${errorText(l.error)}`);
          return;
        }
        const m = l.m;
        if (!m) return;
        markets.set(m.input.key, m.input);
        const list = perMarket.get(m.input.key) ?? [];
        list.push({ raw: c.allocated_assets, path: `$.data.allocations[${ai}].caps[${ci}].allocated_assets` });
        perMarket.set(m.input.key, list);
        const pa = c.pending.absolute_cap;
        if (pa) {
          addPending(
            "cap-change",
            `Absolute cap of ${m.input.label} changes from ${fmtUsd(usdOf(c.absolute_cap))} to ${fmtUsd(usdOf(pa.value))}`,
            pa.valid_at_timestamp,
            m.input.key,
            res,
            `$.data.allocations[${ai}].caps[${ci}].pending.absolute_cap`,
            {
              kind: "supply-cap",
              market: m.input.key,
              from: [c.absolute_cap, `$.data.allocations[${ai}].caps[${ci}].absolute_cap`],
              to: [pa.value, `$.data.allocations[${ai}].caps[${ci}].pending.absolute_cap.value`],
            },
          );
        }
        const pr = c.pending.relative_cap_wad;
        if (pr) {
          const pct = (w: string) => `${Number(((Number(w) / 1e18) * 100).toFixed(2))}%`;
          addPending(
            "cap-change",
            `Relative cap of ${m.input.label} changes from ${pct(c.relative_cap_wad)} to ${pct(pr.value)}`,
            pr.valid_at_timestamp,
            m.input.key,
            res,
            `$.data.allocations[${ai}].caps[${ci}].pending.relative_cap_wad`,
            {
              kind: "relative-cap",
              market: m.input.key,
              from: [c.relative_cap_wad, `$.data.allocations[${ai}].caps[${ci}].relative_cap_wad`],
              to: [pr.value, `$.data.allocations[${ai}].caps[${ci}].pending.relative_cap_wad.value`],
            },
          );
        }
      });
    }
    for (const [key, parts] of perMarket) {
      const usds = parts.map((p) => usdOf(p.raw));
      const total = usds.some((u) => u === null) ? null : usds.reduce<number>((a, u) => a + (u ?? 0), 0);
      if ((total ?? 0) < MIN_ALLOCATION_USD) continue;
      const id = vf(`alloc.${key}.usd`);
      const allocationUsd =
        parts.length === 1
          ? f.http(id, total, "usd", res, (parts[0] as { path: string }).path)
          : f.derive(
              id,
              total,
              "usd",
              "Σ allocated_assets over the adapters holding the market",
              parts.map((p, n) => f.http(`${id}.${n}`, usdOf(p.raw), "usd", res, p.path).f),
            );
      allocations.push({ market: key, allocationUsd });
    }
    if (unsupported.size > 0) {
      sources.push({
        id: `morpho-v2-adapters:${chainId}:${vault}`,
        label: `Morpho V2 adapters of ${vaultName}`,
        ok: false,
        fetchedAt: null,
        error: `adapter kind ${[...unsupported].sort().join(", ")} is not modelled; those allocations are missing from the graph`,
      });
    }
    const w = wo.body.data;
    const idle = f.http(vf("alloc.idle.usd"), usdOf(w.idle_assets), "usd", wo, "$.data.idle_assets");
    if ((idle.v ?? 0) > 0) allocations.push({ market: null, allocationUsd: idle, role: "idle" });
    const liq = f.http(
      vf("liquidityAdapterUsd"),
      usdOf(w.liquidity_adapter_available_assets),
      "usd",
      wo,
      "$.data.liquidity_adapter_available_assets",
    );
    freeUsd = f.derive(
      vf("freeUsd"),
      idle.v === null || liq.v === null ? null : idle.v + liq.v,
      "usd",
      "idle + liquidity adapter available",
      [idle.f, liq.f],
    );
  }
  if (failedMarkets.length > 0) {
    sources.push(
      failedSource(
        `morpho-markets:${chainId}:${vault}`,
        `Morpho markets of ${vaultName}`,
        `${failedMarkets.length} market(s) not loaded, counted as unallocated: ${failedMarkets.join("; ")}`,
      ),
    );
  }

  const meta = metaRes.body.data;
  const curatorAddress = isAddress(meta.curator) ? lc(meta.curator) : null;
  if (curatorAddress) await resolveCurator(ctx, chainId, curatorAddress);
  const label = spec.label ?? vaultName;
  const venue: VenueInput = {
    chainId,
    address: vault,
    label: vaultName,
    protocol: "morpho",
    kind: spec.protocol,
    protocolSlug: "morpho",
    denomAssetAddress: r.asset,
    curatorAddress,
    pooled: false,
    tvlUsd,
    utilization: null,
    freeUsd,
    paused: false,
    frozen: false,
    url: `https://app.morpho.org/${CHAIN_SLUG[chainId]}/vault/${vault}`,
    allocations,
    pending: pending.map((p) => ({ ...p, market: p.market && markets.has(p.market) ? p.market : null })),
  };
  return {
    position: {
      id: spec.id,
      label,
      wallet: spec.wallet,
      protocol: spec.protocol,
      chainId,
      tokenAddress: vault,
      venueAddress: vault,
      denomAssetAddress: r.asset,
      balanceToken: r.balance,
      valueUsd,
      sharePrice: r.sharePrice,
      apy: { stated: null, base: null, reward: null },
    },
    yieldRead: {
      read: { kind: "vault", vault, shareDecimals: r.shareDecimals, assetDecimals: r.assetDecimals, morpho: route },
      price: r.sharePrice,
    },
    venue,
    markets: [...markets.values()],
    sources: [
      okSource(`${spec.protocol}:${chainId}:${vault}`, `Morpho ${v2 ? "V2" : "V1"} ${vaultName}`, ctx.now()),
      ...sources,
    ],
  };
};
