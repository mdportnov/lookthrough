import { entityLabel } from "@lookthrough/core";
import type { Address, MarketInput, Num, VenueInput } from "@lookthrough/schema";
import { aaveAddressesProviderAbi, aaveDataProviderAbi, aavePoolAbi, erc20Abi } from "./abis.ts";
import { AAVE_V3_ADDRESSES_PROVIDER } from "./addresses.ts";
import type { ReadResult } from "./rpc.ts";
import type { Adapter, AdapterOutput, PositionSpec } from "./types.ts";
import { failedSource, mul, okSource, slugPart, tokenMeta, venueFact } from "./util.ts";

type Spec = Extract<PositionSpec, { protocol: "aave-v3" }>;

const SECONDS_PER_YEAR = 31_536_000;
/** Collateral reserves below this share of the collateral base are left out of the pro-rata split. */
export const AAVE_MIN_COLLATERAL_SHARE = 0.01;
const MARKET_NAME: Record<number, string> = { 1: "proto_mainnet_v3", 8453: "proto_base_v3" };

type ReserveData = readonly bigint[];
type ReserveConfig = readonly [bigint, bigint, bigint, bigint, bigint, boolean, boolean, boolean, boolean, boolean];

const must = <T>(r: ReadResult | undefined, what: string): { value: T; ref: ReadResult["ref"] } => {
  if (!r?.ok) throw new Error(`${what} failed: ${r && !r.ok ? r.error : "no result"}`);
  return { value: r.value as T, ref: r.ref };
};

/**
 * Aave v3 reserve. Free liquidity = balanceOf(underlying, aToken); the pool is shared, so exposure to collateral is
 * a pro-rata split of the reserve over the pool's collateral base (supply USD of collateral-enabled reserves).
 */
export const aaveV3Adapter: Adapter<Spec> = async (spec, ctx): Promise<AdapterOutput> => {
  const { chainId, asset } = spec;
  const provider = AAVE_V3_ADDRESSES_PROVIDER[chainId];
  if (!provider) throw new Error(`Aave v3 is not configured on chain ${chainId}`);
  const f = ctx.facts;
  const [dpR, oracleR] = await ctx.rpc.read([
    { address: provider, abi: aaveAddressesProviderAbi, functionName: "getPoolDataProvider" },
    { address: provider, abi: aaveAddressesProviderAbi, functionName: "getPriceOracle" },
  ]);
  const dataProvider = must<string>(dpR, "getPoolDataProvider").value.toLowerCase() as Address;
  const priceOracle = must<string>(oracleR, "getPriceOracle").value.toLowerCase() as Address;

  const [tokensR, dataR, cfgR, pausedR, listR] = await ctx.rpc.read([
    { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getReserveTokensAddresses", args: [asset] },
    { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getReserveData", args: [asset] },
    { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getReserveConfigurationData", args: [asset] },
    { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getPaused", args: [asset] },
    { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getAllReservesTokens" },
  ]);
  const aToken = (
    must<readonly string[]>(tokensR, "getReserveTokensAddresses").value[0] as string
  ).toLowerCase() as Address;
  const data = must<ReserveData>(dataR, "getReserveData");
  const cfg = must<ReserveConfig>(cfgR, "getReserveConfigurationData");
  /** M4: a failed getPaused is unknown, not "not paused" */
  const pausedKnown = pausedR?.ok === true;
  const paused = pausedKnown ? Boolean(pausedR.value) : false;
  const reserves = must<readonly { symbol: string; tokenAddress: string }[]>(listR, "getAllReservesTokens").value.map(
    (r) => r.tokenAddress.toLowerCase() as Address,
  );

  const meta = await tokenMeta(ctx, [asset]);
  const decimals = meta.get(asset)?.decimals ?? Number(cfg.value[0]);
  const symbol = meta.get(asset)?.symbol ?? "asset";
  const unit = 10 ** decimals;
  const [balR, freeR] = await ctx.rpc.read([
    { address: aToken, abi: erc20Abi, functionName: "balanceOf", args: [ctx.wallet.address] },
    { address: asset, abi: erc20Abi, functionName: "balanceOf", args: [aToken] },
  ]);
  const bal = must<bigint>(balR, "aToken.balanceOf(owner)");
  const free = must<bigint>(freeR, "underlying.balanceOf(aToken)");
  const price = await ctx.prices.usd(chainId, asset);
  const vf = (field: string) => venueFact(chainId, aToken, field);

  const d = data.value;
  const supply = f.rpc(vf("totalAToken"), Number(d[2] as bigint) / unit, "token", data.ref);
  const debtTokens = (Number(d[3] as bigint) + Number(d[4] as bigint)) / unit;
  const debt = f.rpc(vf("totalDebt"), debtTokens, "token", data.ref);
  const freeTok = f.rpc(vf("freeToken"), Number(free.value) / unit, "token", free.ref);
  const tvlUsd = f.derive(vf("tvlUsd"), mul(supply, price), "usd", "totalAToken × priceUsd", [supply.f, price.f]);
  const utilization = f.derive(
    vf("utilization"),
    supply.v ? (debt.v ?? 0) / supply.v : null,
    "ratio",
    "(totalStableDebt + totalVariableDebt) / totalAToken",
    [debt.f, supply.f],
  );
  const freeUsd = pausedKnown
    ? f.derive(vf("freeUsd"), mul(freeTok, price), "usd", "balanceOf(underlying, aToken) × priceUsd", [
        freeTok.f,
        price.f,
      ])
    : f.derive(vf("freeUsd"), null, "usd", "unknown: getPaused failed, the reserve may be paused", [
        freeTok.f,
        price.f,
      ]);
  const apr = Number(d[5] as bigint) / 1e27;
  const aprFact = f.rpc(`pos:${spec.id}.apr`, apr, "ratio", data.ref);
  const apy = f.derive(
    `pos:${spec.id}.apy.stated`,
    (1 + apr / SECONDS_PER_YEAR) ** SECONDS_PER_YEAR - 1,
    "ratio",
    "(1 + liquidityRate / secondsPerYear)^secondsPerYear − 1",
    [aprFact.f],
  );
  const balance = f.rpc(`pos:${spec.id}.balanceToken`, Number(bal.value) / unit, "token", bal.ref);
  const valueUsd = f.derive(`pos:${spec.id}.valueUsd`, mul(balance, price), "usd", "aToken balance × priceUsd", [
    balance.f,
    price.f,
  ]);

  // ── collateral base of the pool (pro-rata estimate) ─────────────────────────────────────────
  const others = reserves.filter((r) => r !== asset);
  const reads = await ctx.rpc.read(
    others.flatMap((r) => [
      { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getReserveConfigurationData", args: [r] },
      { address: dataProvider, abi: aaveDataProviderAbi, functionName: "getReserveData", args: [r] },
    ]),
  );
  const otherMeta = await tokenMeta(ctx, others);
  const candidates: { asset: Address; usd: Num; symbol: string; keyPart: string; lt: Num; debtUsd: Num }[] = [];
  for (const [i, r] of others.entries()) {
    const c = reads[2 * i];
    const rd = reads[2 * i + 1];
    if (!c?.ok || !rd?.ok) continue;
    const conf = c.value as ReserveConfig;
    if (!conf[5] || conf[2] === 0n || !conf[8]) continue;
    const m = otherMeta.get(r);
    const amount = Number((rd.value as ReserveData)[2] as bigint) / 10 ** (m?.decimals ?? Number(conf[0]));
    const p = await ctx.prices.usd(chainId, r);
    if (p.v === null) continue;
    const sup = f.rpc(`aave:${chainId}:${r}.totalAToken`, amount, "token", rd.ref);
    const usd = f.derive(`aave:${chainId}:${r}.supplyUsd`, mul(sup, p), "usd", "totalAToken × priceUsd", [sup.f, p.f]);
    const lt = f.rpc(`aave:${chainId}:${r}.liquidationThreshold`, Number(conf[2]) / 10_000, "ratio", c.ref);
    const debtTok = f.rpc(
      `aave:${chainId}:${r}.totalDebt`,
      (Number((rd.value as ReserveData)[3] as bigint) + Number((rd.value as ReserveData)[4] as bigint)) /
        10 ** (m?.decimals ?? Number(conf[0])),
      "token",
      rd.ref,
    );
    const debtUsd = f.derive(`aave:${chainId}:${r}.debtUsd`, mul(debtTok, p), "usd", "debtUsd = totalDebt × priceUsd", [
      debtTok.f,
      p.f,
    ]);
    candidates.push({
      asset: r,
      usd,
      symbol: m?.symbol ?? "Unknown token",
      keyPart: m?.registered ? (m.symbol as string) : r.slice(2, 10),
      lt,
      debtUsd,
    });
  }
  const base = candidates.reduce((s, c) => s + (c.usd.v ?? 0), 0);
  const kept = candidates.filter((c) => base > 0 && (c.usd.v ?? 0) / base >= AAVE_MIN_COLLATERAL_SHARE);
  const keptBase = kept.reduce((s, c) => s + (c.usd.v ?? 0), 0);
  kept.sort((a, b) => (b.usd.v ?? 0) - (a.usd.v ?? 0) || (a.asset < b.asset ? -1 : 1));

  const markets: MarketInput[] = [];
  const allocations: VenueInput["allocations"] = [];
  for (const c of kept) {
    const key = `aave-v3-${slugPart(symbol)}-${slugPart(c.keyPart)}`;
    if (markets.some((m) => m.key === key)) continue;
    markets.push({
      chainId,
      key,
      label: `Aave v3 ${symbol} pool · ${c.symbol} collateral (pro-rata)`,
      protocol: "aave-v3",
      pooled: true,
      loanAssetAddress: asset,
      collateralAssetAddress: c.asset,
      oracleAddress: priceOracle,
      supplyUsd: null,
      borrowUsd: null,
      collateralUsd: null,
      lltv: null,
      utilization: null,
    });
    const share = (c.usd.v ?? 0) / keptBase;
    const allocationUsd = f.store.derive(
      `${vf(`alloc.${key}.usd`)}`,
      tvlUsd.v === null ? null : tvlUsd.v * share,
      "usd",
      `tvlUsd × collateralSupplyUsd / Σ collateralSupplyUsd (reserves ≥ ${AAVE_MIN_COLLATERAL_SHARE * 100}% of the base)`,
      [tvlUsd.f, c.usd.f, ...kept.map((k) => k.usd.f)].filter((x): x is string => !!x),
      { estimate: true },
    );
    allocations.push({ market: key, allocationUsd });
  }

  // C-23 (R-8): pool aggregates for the pooled bound — collateral-enabled reserves (this one included when it is
  // collateral) and their debt; debt of reserves that are not collateral is not read here
  const ownLt = Number(cfg.value[2]) / 10_000;
  const ownIsCollateral = Boolean(cfg.value[5]) && ownLt > 0;
  const ownLtFact = f.rpc(`aave:${chainId}:${asset}.liquidationThreshold`, ownLt, "ratio", cfg.ref);
  const ownDebtUsd = f.derive(
    `aave:${chainId}:${asset}.debtUsd`,
    mul(debt, price),
    "usd",
    "debtUsd = totalDebt × priceUsd",
    [debt.f, price.f],
  );
  const poolRows = [
    ...candidates.map((c) => ({ usd: c.usd, lt: c.lt })),
    ...(ownIsCollateral ? [{ usd: tvlUsd, lt: ownLtFact }] : []),
  ];
  const poolC = poolRows.reduce((s, r) => s + (r.usd.v ?? 0), 0);
  const collateralUsd = f.derive(
    `aave:${chainId}:pool.collateralUsd`,
    poolC,
    "usd",
    "collateralUsd = Σ supplyUsd of collateral-enabled reserves",
    poolRows.map((r) => r.usd.f),
  );
  const debtUsd = f.derive(
    `aave:${chainId}:pool.debtUsd`,
    candidates.reduce((s, c) => s + (c.debtUsd.v ?? 0), 0) + (ownDebtUsd.v ?? 0),
    "usd",
    "debtUsd = Σ debtUsd of the reserve and the collateral-enabled reserves",
    [ownDebtUsd.f, ...candidates.map((c) => c.debtUsd.f)],
  );
  const liquidationThreshold = f.derive(
    `aave:${chainId}:pool.liquidationThreshold`,
    poolC > 0 ? poolRows.reduce((s, r) => s + (r.usd.v ?? 0) * (r.lt.v ?? 0), 0) / poolC : null,
    "ratio",
    "LT = Σ (supplyUsd × liquidationThreshold) ÷ Σ supplyUsd",
    poolRows.flatMap((r) => [r.usd.f, r.lt.f]),
  );

  // A8: income index (ray) — a separate read, so a failure only loses the realised yield
  let yieldRead: AdapterOutput["yieldRead"];
  try {
    const pool = (
      await ctx.rpc.readOne<string>({ address: provider, abi: aaveAddressesProviderAbi, functionName: "getPool" })
    ).value.toLowerCase() as Address;
    const idx = await ctx.rpc.readOne<bigint>({
      address: pool,
      abi: aavePoolAbi,
      functionName: "getReserveNormalizedIncome",
      args: [asset],
    });
    const price = f.rpc(`pos:${spec.id}.yieldIndex`, Number(idx.value) / 1e27, "ratio", idx.ref);
    yieldRead = { read: { kind: "aave", pool, asset }, price };
  } catch {
    yieldRead = undefined;
  }

  const label = entityLabel({ kind: "aave-reserve", chainId, assetSymbol: symbol });
  return {
    ...(yieldRead ? { yieldRead } : {}),
    position: {
      id: spec.id,
      label: spec.label ?? label,
      wallet: spec.wallet,
      protocol: "aave-v3",
      chainId,
      tokenAddress: aToken,
      venueAddress: aToken,
      denomAssetAddress: asset,
      balanceToken: balance,
      valueUsd,
      sharePrice: null,
      apy: { stated: apy, base: apy, reward: null },
    },
    venue: {
      chainId,
      address: aToken,
      label,
      protocol: "aave-v3",
      kind: "aave-reserve",
      protocolSlug: "aave-v3",
      denomAssetAddress: asset,
      curatorAddress: null,
      pooled: true,
      tvlUsd,
      utilization,
      freeUsd,
      // an inactive reserve allows no withdrawals (exit ladder 0); a frozen one still allows them
      paused: paused || !cfg.value[8],
      frozen: Boolean(cfg.value[9]),
      url: `https://app.aave.com/reserve-overview/?underlyingAsset=${asset}&marketName=${MARKET_NAME[chainId]}`,
      allocations,
      pending: [],
      pool: { id: `aave-v3:${chainId}`, collateralUsd, debtUsd, liquidationThreshold },
    },
    markets,
    sources: [
      okSource(`aave-v3:${chainId}:${aToken}`, `Aave v3 ${symbol} reserve`, ctx.now()),
      ...(pausedKnown
        ? []
        : [
            failedSource(
              `aave-v3-paused:${chainId}:${aToken}`,
              `Aave v3 ${symbol} pause state`,
              `getPaused failed: ${pausedR && !pausedR.ok ? pausedR.error : "no result"}; withdrawable amount unknown`,
            ),
          ]),
    ],
  };
};
