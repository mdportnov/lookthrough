import { entityLabel, maskAddress } from "@lookthrough/core";
import { erc20Abi, stethAbi } from "./abis.ts";
import type { Adapter, AdapterOutput, PositionSpec } from "./types.ts";
import { mul, needDecimals, okSource, tokenMeta } from "./util.ts";

type Spec = Extract<PositionSpec, { protocol: "erc20" }>;

/** Plain token balance: value = balance × USD price at the snapshot block. */
export const erc20Adapter: Adapter<Spec> = async (spec, ctx): Promise<AdapterOutput> => {
  const { token } = spec;
  const [meta, [bal]] = await Promise.all([
    tokenMeta(ctx, [token]),
    ctx.rpc.read([{ address: token, abi: erc20Abi, functionName: "balanceOf", args: [ctx.wallet.address] }]),
  ]);
  if (!bal?.ok) throw new Error(`balanceOf failed: ${bal?.error ?? "no result"}`);
  const m = meta.get(token);
  const decimals = needDecimals(m, token);
  const balanceToken = ctx.facts.rpc(
    `pos:${spec.id}.balanceToken`,
    Number(bal.value as bigint) / 10 ** decimals,
    "token",
    bal.ref,
  );
  const price = await ctx.prices.usd(spec.chainId, token);
  const valueUsd = ctx.facts.derive(
    `pos:${spec.id}.valueUsd`,
    mul(balanceToken, price),
    "usd",
    "balanceToken × priceUsd",
    [balanceToken.f, price.f],
  );
  // T7 (C-27): a rebasing registry asset (stETH) earns; its share rate is the growth price
  const rebasing =
    ctx.registry.assets.find((a) => a.chainId === spec.chainId && a.address === token)?.yield === "rebasing";
  let yieldRead: AdapterOutput["yieldRead"];
  if (rebasing) {
    try {
      const r = await ctx.rpc.readOne<bigint>({
        address: token,
        abi: stethAbi,
        functionName: "getPooledEthByShares",
        args: [10n ** 18n],
      });
      yieldRead = {
        read: { kind: "rebasing", token },
        price: ctx.facts.rpc(`pos:${spec.id}.yieldIndex`, Number(r.value) / 1e18, "ratio", r.ref),
      };
    } catch {
      yieldRead = undefined;
    }
  }
  return {
    ...(yieldRead ? { yieldRead } : {}),
    position: {
      id: spec.id,
      label:
        spec.label ??
        entityLabel({ kind: "erc20", chainId: spec.chainId, assetSymbol: m?.symbol ?? `ERC-20 ${maskAddress(token)}` }),
      wallet: spec.wallet,
      protocol: "erc20",
      chainId: spec.chainId,
      tokenAddress: token,
      venueAddress: null,
      denomAssetAddress: token,
      balanceToken,
      valueUsd,
      sharePrice: null,
      apy: { stated: null, base: null, reward: null, kind: rebasing ? "unknown" : "none" },
    },
    venue: null,
    markets: [],
    sources: [okSource(`erc20:${spec.chainId}:${token}`, `ERC-20 ${m?.symbol ?? maskAddress(token)}`, ctx.now())],
  };
};
