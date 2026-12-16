import type { Address, Registry } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { STETH } from "../src/addresses.ts";
import { FactBook } from "../src/facts.ts";
import { MAX_RATE_DEPTH, PriceBook } from "../src/prices.ts";
import type { ReadCall, ReadResult, RpcClient } from "../src/rpc.ts";

const ORACLE = "0x54586be62e3c3580375ae3723c145253060ca0c2";
const STETH_USD = "0xcfe54b5cd566ab89272946f602d76ea879cab4a8";
const STETH_ETH = "0x86392dc19c0b719886221c78ab11eb8cf5c52812";
const ETH_USD = "0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419";
const WSTETH = "0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";

type Answers = Record<string, unknown>;

/** An RpcClient answering `{address}.{functionName}` from a table; anything else fails like a revert. */
function fakeRpc(answers: Answers): RpcClient {
  const read = async (calls: ReadCall[]): Promise<ReadResult[]> =>
    calls.map((c) => {
      const ref = { chainId: 1 as const, block: 100, to: c.address, fn: `${c.functionName}()`, selector: "0x00000000" };
      const k = `${c.address}.${c.functionName}`;
      return Object.hasOwn(answers, k)
        ? { ok: true as const, value: answers[k], ref }
        : { ok: false as const, error: "execution reverted", ref };
    });
  return {
    chainId: 1,
    block: 100,
    read,
    async readOne<T>(call: ReadCall) {
      const [r] = await read([call]);
      if (!r?.ok) throw new Error("reverted");
      return { value: r.value as T, ref: r.ref };
    },
  };
}

const PROVIDER = "0x2f39d218133afab8f2b819b1066c7e434ad94e9e";
const round = (answer: bigint) => [1n, answer, 0n, 0n, 1n];
const EMPTY: Registry = { assets: [], oracles: [], curators: [] };

const book = (answers: Answers, registry: Registry = EMPTY) => {
  const facts = new FactBook("2026-12-10T00:00:00Z");
  return { facts, prices: new PriceBook(new Map([[1, fakeRpc(answers)]]), facts, registry) };
};

describe("PriceBook (A: LST pricing)", () => {
  it("prices stETH from the Chainlink STETH / USD feed when the AaveOracle has none", async () => {
    const { facts, prices } = book({
      [`${PROVIDER}.getPriceOracle`]: ORACLE,
      [`${STETH_USD}.decimals`]: 8,
      [`${STETH_USD}.latestRoundData`]: round(148_506_511_316n),
    });
    const p = await prices.usd(1, STETH as Address);
    expect(p.v).toBeCloseTo(1485.06511316, 8);
    const fact = facts.facts[p.f];
    expect(fact?.confidence).toBe("exact");
    expect(fact?.source).toMatchObject({ kind: "rpc", to: STETH_USD, fn: "latestRoundData()" });
  });

  it("falls back to STETH / ETH × ETH / USD with derived provenance", async () => {
    const { facts, prices } = book({
      [`${STETH_ETH}.decimals`]: 18,
      [`${STETH_ETH}.latestRoundData`]: round(999_100_000_000_000_000n),
      [`${ETH_USD}.decimals`]: 8,
      [`${ETH_USD}.latestRoundData`]: round(150_000_000_000n),
    });
    const p = await prices.usd(1, STETH as Address);
    expect(p.v).toBeCloseTo(0.9991 * 1500, 6);
    const fact = facts.facts[p.f];
    expect(fact?.source.kind).toBe("derived");
    if (fact?.source.kind === "derived") {
      expect(fact.source.inputs).toEqual([`chainlink:1:${STETH_ETH}.answer`, `chainlink:1:${ETH_USD}.answer`]);
    }
  });

  it("prices a registry LST wrapper through its ERC-4626 rate when no feed lists it", async () => {
    const registry: Registry = {
      ...EMPTY,
      assets: [
        {
          chainId: 1,
          address: WSTETH,
          symbol: "wstETH",
          name: "wstETH",
          kind: "lst",
          issuer: { slug: "lido", name: "Lido" },
          backing: [{ target: { kind: "asset", address: STETH }, share: 1, source: "https://docs.lido.fi/" }],
          source: "https://docs.lido.fi/",
          reviewedAt: "2026-12-10",
        },
      ],
    };
    const { facts, prices } = book(
      {
        [`${STETH_USD}.decimals`]: 8,
        [`${STETH_USD}.latestRoundData`]: round(100_000_000_000n),
        [`${WSTETH}.decimals`]: 18,
        [`${STETH}.decimals`]: 18,
        [`${WSTETH}.convertToAssets`]: 1_220_000_000_000_000_000n,
      },
      registry,
    );
    const p = await prices.usd(1, WSTETH as Address);
    expect(p.v).toBeCloseTo(1220, 6);
    const fact = facts.facts[p.f];
    expect(fact?.source.kind === "derived" && fact.source.inputs).toEqual([`rate:1:${WSTETH}`, `price:1:${STETH}`]);
  });

  it("the AaveOracle price wins; an unknown asset is a null fact, never a guess", async () => {
    const { prices } = book({
      [`${PROVIDER}.getPriceOracle`]: ORACLE,
      [`${ORACLE}.getAssetPrice`]: 100_000_000n,
      [`${STETH_USD}.decimals`]: 8,
      [`${STETH_USD}.latestRoundData`]: round(1n),
    });
    expect((await prices.usd(1, USDC as Address)).v).toBe(1);
    const { facts, prices: none } = book({
      [`${STETH_USD}.decimals`]: 8,
      [`${STETH_USD}.latestRoundData`]: round(-5n),
    });
    const p = await none.usd(1, STETH as Address);
    expect(p.v).toBeNull();
    expect(facts.facts[p.f]?.confidence).toBe("unknown");
  });
});

describe("PriceBook rate recursion is bounded", () => {
  const share = (address: string, underlying: string) => ({
    chainId: 1 as const,
    address,
    symbol: `s${address.slice(2, 6)}`,
    name: "vault share",
    kind: "vault-share" as const,
    issuer: { slug: "x", name: "X" },
    backing: [{ target: { kind: "asset" as const, address: underlying }, share: 1, source: "https://example.org/" }],
    source: "https://example.org/",
    reviewedAt: "2026-12-10",
  });
  const addr = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
  const rates = (n: number): Answers =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [
        [`${addr(i + 1)}.decimals`, 18],
        [`${addr(i + 1)}.convertToAssets`, 10n ** 18n],
      ]).flat(),
    );
  const price = (assets: Registry["assets"], answers: Answers, asset: string) =>
    book(answers, { ...EMPTY, assets }).prices.usd(1, asset as Address);

  it("a share backed by itself is a missing price, not a hang", async () => {
    const p = await price([share(addr(1), addr(1))], rates(1), addr(1));
    expect(p.v).toBeNull();
  }, 2000);

  it("a 2-cycle A → B → A resolves to missing prices", async () => {
    const p = await price([share(addr(1), addr(2)), share(addr(2), addr(1))], rates(2), addr(1));
    expect(p.v).toBeNull();
  }, 2000);

  it(`a chain deeper than ${MAX_RATE_DEPTH} hops stops at the cap`, async () => {
    const n = MAX_RATE_DEPTH + 2;
    const terminal = { ...share(addr(n + 1), addr(99)), kind: "fiat-stable" as const, backing: [] };
    const assets = [...Array.from({ length: n }, (_, i) => share(addr(i + 1), addr(i + 2))), terminal];
    const answers = {
      ...rates(n + 1),
      [`${STETH_USD}.decimals`]: 8,
    };
    const p = await price(assets, answers, addr(1));
    expect(p.v).toBeNull();
    const shallow = Array.from({ length: 2 }, (_, i) => share(addr(i + 1), addr(i + 2)));
    const ok = await price(
      [...shallow, { ...share(addr(3), addr(9)), kind: "fiat-stable" as const, backing: [] }],
      rates(3),
      addr(1),
    );
    expect(ok.v).toBe(1);
  }, 2000);
});
