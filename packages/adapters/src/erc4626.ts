import { entityLabel, MAX_NAME_LENGTH, sanitizeLabel } from "@lookthrough/core";
import type { Address } from "@lookthrough/schema";
import { erc4626Abi } from "./abis.ts";
import type { Adapter, AdapterContext, AdapterOutput, PositionSpec } from "./types.ts";
import { mul, needDecimals, okSource, tokenMeta, venueFact } from "./util.ts";

type Spec = Extract<PositionSpec, { protocol: "erc4626" }>;

export type VaultReads = {
  asset: Address;
  shareDecimals: number;
  assetDecimals: number;
  assetSymbol: string;
  name: string | null;
  balance: ReturnType<AdapterContext["facts"]["rpc"]>;
  assets: ReturnType<AdapterContext["facts"]["rpc"]>;
  sharePrice: ReturnType<AdapterContext["facts"]["rpc"]>;
  totalAssets: ReturnType<AdapterContext["facts"]["rpc"]>;
  maxWithdraw: ReturnType<AdapterContext["facts"]["rpc"]> | null;
};

/** ERC-4626 reads shared by the generic and the Morpho adapters, all pinned to the snapshot block. */
export async function readVault(ctx: AdapterContext, positionId: string, vault: Address): Promise<VaultReads> {
  const owner = ctx.wallet.address;
  const first = await ctx.rpc.read([
    { address: vault, abi: erc4626Abi, functionName: "asset" },
    { address: vault, abi: erc4626Abi, functionName: "decimals" },
    { address: vault, abi: erc4626Abi, functionName: "balanceOf", args: [owner] },
    { address: vault, abi: erc4626Abi, functionName: "totalAssets" },
    { address: vault, abi: erc4626Abi, functionName: "maxWithdraw", args: [owner] },
    { address: vault, abi: erc4626Abi, functionName: "name" },
  ]);
  const [assetR, decR, balR, totalR, maxR, nameR] = first;
  if (!assetR?.ok || !decR?.ok || !balR?.ok || !totalR?.ok) {
    const bad = first.find((r) => !r.ok);
    throw new Error(`ERC-4626 reads failed: ${bad && !bad.ok ? bad.error : "no result"}`);
  }
  const asset = (assetR.value as string).toLowerCase() as Address;
  const shareDecimals = Number(decR.value);
  const meta = (await tokenMeta(ctx, [asset])).get(asset);
  const assetDecimals = needDecimals(meta, asset);
  const shares = balR.value as bigint;
  const second = await ctx.rpc.read([
    { address: vault, abi: erc4626Abi, functionName: "convertToAssets", args: [shares] },
    { address: vault, abi: erc4626Abi, functionName: "convertToAssets", args: [10n ** BigInt(shareDecimals)] },
  ]);
  const [assetsR, priceR] = second;
  if (!assetsR?.ok || !priceR?.ok) throw new Error("convertToAssets failed");
  const unit = 10 ** assetDecimals;
  const f = ctx.facts;
  return {
    asset,
    shareDecimals,
    assetDecimals,
    assetSymbol: meta?.symbol ?? "asset",
    name: nameR?.ok ? sanitizeLabel(nameR.value, MAX_NAME_LENGTH) : null,
    balance: f.rpc(`pos:${positionId}.balanceToken`, Number(shares) / 10 ** shareDecimals, "token", balR.ref),
    assets: f.rpc(`pos:${positionId}.assets`, Number(assetsR.value as bigint) / unit, "token", assetsR.ref),
    sharePrice: f.rpc(`pos:${positionId}.sharePrice`, Number(priceR.value as bigint) / unit, "ratio", priceR.ref),
    totalAssets: f.rpc(
      venueFact(ctx.chainId, vault, "totalAssets"),
      Number(totalR.value as bigint) / unit,
      "token",
      totalR.ref,
    ),
    maxWithdraw: maxR?.ok
      ? f.rpc(`pos:${positionId}.maxWithdraw`, Number(maxR.value as bigint) / unit, "token", maxR.ref)
      : null,
  };
}

/** Generic ERC-4626: free liquidity is the whole vault unless maxWithdraw caps the position (A4). */
export const erc4626Adapter: Adapter<Spec> = async (spec, ctx): Promise<AdapterOutput> => {
  const { vault, chainId } = spec;
  const r = await readVault(ctx, spec.id, vault);
  const price = await ctx.prices.usd(chainId, r.asset);
  const f = ctx.facts;
  const valueUsd = f.derive(
    `pos:${spec.id}.valueUsd`,
    mul(r.assets, price),
    "usd",
    "convertToAssets(balance) × priceUsd",
    [r.assets.f, price.f],
  );
  const tvlUsd = f.derive(
    venueFact(chainId, vault, "tvlUsd"),
    mul(r.totalAssets, price),
    "usd",
    "totalAssets × priceUsd",
    [r.totalAssets.f, price.f],
  );
  const capped =
    r.maxWithdraw !== null && r.maxWithdraw.v !== null && r.assets.v !== null && r.maxWithdraw.v < r.assets.v;
  const freeUsd = capped
    ? f.derive(
        venueFact(chainId, vault, "freeUsd"),
        mul(r.maxWithdraw as typeof r.assets, price),
        "usd",
        "maxWithdraw(owner) × priceUsd",
        [r.maxWithdraw?.f, price.f],
      )
    : f.derive(
        venueFact(chainId, vault, "freeUsd"),
        tvlUsd.v,
        "usd",
        "tvlUsd (maxWithdraw does not cap the position)",
        [tvlUsd.f, r.maxWithdraw?.f],
      );
  const shareSymbol = ctx.registry.assets.find((a) => a.chainId === chainId && a.address === vault)?.symbol ?? null;
  // C-24 (R-1.3): a vault in registry/venues.yaml takes its canonical name and protocol from there
  const known = (ctx.registry.venues ?? []).find((v) => v.chainId === chainId && v.address === vault);
  const protocolSlug = spec.protocolSlug !== "erc4626" ? spec.protocolSlug : (known?.protocolSlug ?? spec.protocolSlug);
  const venueLabel =
    known?.name ??
    entityLabel({
      kind: "erc4626",
      chainId,
      assetSymbol: r.assetSymbol,
      protocolSlug,
      shareSymbol,
      name: r.name,
      address: vault,
    });
  const label = spec.label ?? venueLabel;
  return {
    position: {
      id: spec.id,
      label,
      wallet: spec.wallet,
      protocol: "erc4626",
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
      read: { kind: "vault", vault, shareDecimals: r.shareDecimals, assetDecimals: r.assetDecimals },
      price: r.sharePrice,
    },
    venue: {
      chainId,
      address: vault,
      label: venueLabel,
      protocol: "erc4626",
      kind: "erc4626",
      protocolSlug,
      denomAssetAddress: r.asset,
      curatorAddress: null,
      pooled: false,
      tvlUsd,
      utilization: null,
      freeUsd,
      paused: false,
      frozen: false,
      ...(spec.url || known?.url ? { url: spec.url ?? known?.url } : {}),
      // C-35 (T3): a request queue (Maple) withdraws beyond maxWithdraw only through the queue
      ...(known?.exit === "queue" ? { exitMechanism: "queue" as const } : {}),
      allocations: [],
      pending: [],
    },
    markets: [],
    sources: [okSource(`erc4626:${chainId}:${vault}`, `ERC-4626 ${label}`, ctx.now())],
  };
};
