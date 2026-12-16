import type { CollectInputs, Fact, MarketInput, Num, PositionInput, Registry, VenueInput } from "@lookthrough/schema";

/**
 * A lender's portfolio shaped like the reference live one (synthetic numbers, public token addresses): an Aave v3
 * USDC deposit in the shared pool, a Morpho V2 USDT vault, a Fluid ERC-4626 vault whose insides are not read, a
 * stETH balance and an empty USDT balance. USDT is both a deposit and collateral of the Aave pool.
 */
export const OWNER_AS_OF = "2026-12-10T00:00:00Z";
export const A = {
  usdc: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  usdt: "0xdac17f958d2ee523a2206206994597c13d831ec7",
  weth: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  wsteth: "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0",
  weeth: "0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee",
  cbbtc: "0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf",
  steth: "0xae7ab96520de3a18e5e111b5eaab095312d7fe84",
  susds: "0xa3931d71877c0e7a3148cb7eb4463524fec27fbd",
  aUsdc: "0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c",
  aaveOracle: "0x54586be62e3c3580375ae3723c145253060ca0c2",
  v2: "0x2222222222222222222222222222222222222222",
  fluid: "0x9fb7b4477576fe5b32be4c1843afb1e55f251b33",
  navOracle: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  mktOracle: "0x7777777777777777777777777777777777777777",
  curator: "0xcccccccccccccccccccccccccccccccccccccccc",
  wallet: "0x1111111111111111111111111111111111111111",
} as const;
const M1 = `0x${"c1".repeat(32)}`;
const M2 = `0x${"c2".repeat(32)}`;

export function ownerInputs(opts: { aaveUsd?: number; withPool?: boolean } = {}): CollectInputs {
  const facts: Record<string, Fact> = {};
  const n = (id: string, v: number | null, unit: Fact["unit"] = "usd"): Num => {
    facts[id] = {
      id,
      value: v,
      unit,
      asOf: OWNER_AS_OF,
      confidence: "exact",
      source: { kind: "fixture", note: "owner-shaped test" },
    };
    return { v, f: id };
  };
  const aaveUsd = opts.aaveUsd ?? 40_000;
  const position = (
    id: string,
    protocol: PositionInput["protocol"],
    token: string,
    venue: string | null,
    denom: string,
    usd: number,
    apy: number | null,
  ): PositionInput => ({
    id,
    label: id,
    wallet: "main",
    protocol,
    chainId: 1,
    tokenAddress: token,
    venueAddress: venue,
    denomAssetAddress: denom,
    balanceToken: n(`pos:${id}.balanceToken`, usd, "token"),
    valueUsd: n(`pos:${id}.valueUsd`, usd),
    sharePrice: null,
    apy: { stated: apy === null ? null : n(`pos:${id}.apy`, apy, "ratio"), base: null, reward: null },
  });
  const venue = (v: Partial<VenueInput> & Pick<VenueInput, "address" | "label" | "kind">): VenueInput => ({
    chainId: 1,
    protocol: v.kind === "aave-reserve" ? "aave-v3" : v.kind === "erc4626" ? "erc4626" : "morpho",
    protocolSlug: v.kind === "aave-reserve" ? "aave-v3" : v.kind === "erc4626" ? "fluid" : "morpho",
    denomAssetAddress: A.usdc,
    curatorAddress: null,
    pooled: false,
    tvlUsd: n(`venue:${v.address}.tvl`, 1_000_000_000),
    utilization: null,
    freeUsd: n(`venue:${v.address}.free`, 500_000_000),
    paused: false,
    frozen: false,
    allocations: [],
    pending: [],
    ...v,
  });
  const pooledShares: [string, string, number][] = [
    ["weth", A.weth, 0.35],
    ["wsteth", A.wsteth, 0.25],
    ["weeth", A.weeth, 0.15],
    ["cbbtc", A.cbbtc, 0.15],
    ["usdt", A.usdt, 0.1],
  ];
  const pooledMarket = (slug: string, coll: string): MarketInput => ({
    chainId: 1,
    key: `aave-v3-usdc-${slug}`,
    label: `Aave v3 USDC pool · ${slug} collateral (pro-rata)`,
    protocol: "aave-v3",
    pooled: true,
    loanAssetAddress: A.usdc,
    collateralAssetAddress: coll,
    oracleAddress: A.aaveOracle,
    supplyUsd: null,
    borrowUsd: null,
    collateralUsd: null,
    lltv: null,
    utilization: null,
  });
  const morphoMarket = (key: string, coll: string, oracle: string): MarketInput => ({
    chainId: 1,
    key,
    label: "m",
    protocol: "morpho",
    pooled: false,
    loanAssetAddress: A.usdt,
    collateralAssetAddress: coll,
    oracleAddress: oracle,
    supplyUsd: n(`${key}.S`, 100_000_000),
    borrowUsd: n(`${key}.B`, 90_000_000),
    collateralUsd: n(`${key}.V`, 110_000_000),
    lltv: n(`${key}.L`, 0.915, "ratio"),
    utilization: n(`${key}.U`, 0.9, "ratio"),
  });
  const aave = venue({
    address: A.aUsdc,
    label: "Aave v3 USDC",
    kind: "aave-reserve",
    pooled: true,
    tvlUsd: n("aave.tvl", 3_000_000_000),
    utilization: n("aave.util", 0.8, "ratio"),
    freeUsd: n("aave.free", 600_000_000),
    allocations: pooledShares.map(([slug, , s]) => ({
      market: `aave-v3-usdc-${slug}`,
      allocationUsd: n(`aave.alloc.${slug}`, 3_000_000_000 * s),
    })),
    ...(opts.withPool === false
      ? {}
      : {
          pool: {
            id: "aave-v3:1",
            collateralUsd: n("aave.pool.C", 30_000_000_000),
            debtUsd: n("aave.pool.D", 15_000_000_000),
            liquidationThreshold: n("aave.pool.LT", 0.8, "ratio"),
          },
        }),
  });
  const v2 = venue({
    address: A.v2,
    label: "Sky USDT Savings",
    kind: "morpho-vault-v2",
    denomAssetAddress: A.usdt,
    curatorAddress: A.curator,
    tvlUsd: n("v2.tvl", 200_000_000),
    freeUsd: n("v2.free", 20_000_000),
    allocations: [
      { market: M1, allocationUsd: n("v2.alloc.m1", 100_000_000) },
      { market: M2, allocationUsd: n("v2.alloc.m2", 60_000_000) },
      { market: null, allocationUsd: n("v2.alloc.idle", 40_000_000), role: "idle" },
    ],
  });
  const fluid = venue({
    address: A.fluid,
    label: "Fluid USD Coin",
    kind: "erc4626",
    tvlUsd: n("fluid.tvl", 500_000_000),
  });
  const registry: Registry = {
    assets: [
      ["USDC", A.usdc, "fiat-stable", "usd"],
      ["USDT", A.usdt, "fiat-stable", "usd"],
      ["WETH", A.weth, "wrapped", "eth"],
      ["wstETH", A.wsteth, "lst", "eth"],
      ["stETH", A.steth, "lst", "eth"],
      ["cbBTC", A.cbbtc, "wrapped", "btc"],
      ["sUSDS", A.susds, "vault-share", undefined],
    ].map(([symbol, address, kind, priceGroup]) => ({
      chainId: 1 as const,
      address: address as string,
      symbol: symbol as string,
      name: symbol as string,
      kind: kind as Registry["assets"][number]["kind"],
      issuer: { slug: (symbol as string).toLowerCase(), name: symbol as string },
      backing: [],
      source: "synthetic:test",
      reviewedAt: "2026-12-01",
      ...(priceGroup ? { priceGroup: priceGroup as string } : {}),
    })),
    oracles: [
      {
        chainId: 1,
        address: A.aaveOracle,
        kind: "market",
        provider: "Chainlink",
        label: "Aave v3 price oracle (Ethereum)",
        source: "synthetic:test",
        reviewedAt: "2026-12-01",
      },
      {
        chainId: 1,
        address: A.navOracle,
        kind: "nav",
        provider: "x",
        label: "sUSDS NAV",
        source: "synthetic:test",
        reviewedAt: "2026-12-01",
      },
      {
        chainId: 1,
        address: A.mktOracle,
        kind: "market",
        provider: "Chainlink",
        label: "wstETH / USD",
        source: "synthetic:test",
        reviewedAt: "2026-12-01",
      },
    ],
    curators: [
      {
        chainId: 1,
        address: A.curator,
        slug: "sky-money",
        name: "Sky Money",
        source: "synthetic:test",
        reviewedAt: "2026-12-01",
      },
    ],
    venues: [
      {
        chainId: 1,
        address: A.fluid,
        name: "Fluid USDC",
        shortName: "Fluid USDC",
        protocolSlug: "fluid",
        source: "synthetic:test",
        reviewedAt: "2026-12-01",
      },
    ],
  };
  return {
    schemaVersion: "1.0",
    collectedAt: OWNER_AS_OF,
    synthetic: false,
    wallets: [{ id: "main", label: "Main", address: A.wallet }],
    blocks: { "1": 24_000_000 },
    positions: [
      position("steth", "erc20", A.steth, null, A.steth, 5_000, null),
      position("aave-usdc", "aave-v3", A.aUsdc, A.aUsdc, A.usdc, aaveUsd, 0.04),
      position("fluid-usdc", "erc4626", A.fluid, A.fluid, A.usdc, 25_000, null),
      position("sky-usdt", "morpho-vault-v2", A.v2, A.v2, A.usdt, 30_000, 0.06),
      position("usdt-dust", "erc20", A.usdt, null, A.usdt, 0.3, null),
    ],
    venues: [aave, v2, fluid],
    markets: [
      ...pooledShares.map(([slug, coll]) => pooledMarket(slug, coll)),
      morphoMarket(M1, A.susds, A.navOracle),
      morphoMarket(M2, A.wsteth, A.mktOracle),
    ],
    facts,
    sources: [{ id: "fixture", label: "owner-shaped", ok: true, fetchedAt: OWNER_AS_OF, error: null }],
    registry,
  } as CollectInputs;
}
