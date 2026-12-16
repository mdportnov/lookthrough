import { buildSnapshot } from "@lookthrough/core";
import { checkSnapshotInvariants } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { aaveV3Adapter } from "../src/aave-v3.ts";
import { erc20Adapter } from "../src/erc20.ts";
import { erc4626Adapter } from "../src/erc4626.ts";
import { morphoAdapter } from "../src/morpho.ts";
import { fail, replayContext, value } from "./context.ts";
import { HYPERITHM_USDC, STEAKHOUSE_USDC, SUSDS, USDC, WSTETH } from "./recorded-specs.ts";
import { recorded, registry, replayCollect } from "./replay.ts";

const aave = { protocol: "aave-v3", id: "aave-usdc", wallet: "demo", chainId: 1, asset: USDC } as const;
const isAsset = (call: { args?: readonly unknown[] }) => String(call.args?.[0] ?? "").toLowerCase() === USDC;
type Cfg = readonly unknown[];

describe("aave-v3 pause and frozen state (M4)", () => {
  it("a failed getPaused is unknown, not 'not paused': free liquidity unknown and a failed source", async () => {
    const ctx = await replayContext({ override: (c, r) => (c.functionName === "getPaused" ? fail(r) : r) });
    const out = await aaveV3Adapter(aave, ctx);
    expect(out.venue?.paused).toBe(false);
    expect(out.venue?.freeUsd?.v).toBeNull();
    const failed = out.sources.find((s) => !s.ok);
    expect(failed?.id).toBe(`aave-v3-paused:1:${out.venue?.address}`);
    expect(failed?.error).toContain("getPaused");
  });

  it("an inactive reserve is not withdrawable; a frozen-only reserve still is", async () => {
    const setCfg = (index: number, v: boolean) =>
      replayContext({
        override: (c, r) => {
          if (c.functionName !== "getReserveConfigurationData" || !isAsset(c) || !r.ok) return r;
          const cfg = [...(r.value as Cfg)];
          cfg[index] = v;
          return value(r, cfg);
        },
      });
    const inactive = await aaveV3Adapter(aave, await setCfg(8, false));
    expect(inactive.venue?.paused).toBe(true);
    const frozen = await aaveV3Adapter(aave, await setCfg(9, true));
    expect(frozen.venue?.frozen).toBe(true);
    expect(frozen.venue?.paused).toBe(false);
    expect(frozen.venue?.freeUsd?.v).toBeGreaterThan(0);
  });
});

describe("decimals() failure is a source error, never 18 (M5)", () => {
  const noDecimals = (token: string) =>
    replayContext({
      override: (c, r) => (c.functionName === "decimals" && c.address.toLowerCase() === token ? fail(r) : r),
    });
  it("erc20", async () => {
    await expect(
      erc20Adapter(
        { protocol: "erc20", id: "wsteth", wallet: "demo", chainId: 1, token: WSTETH },
        await noDecimals(WSTETH),
      ),
    ).rejects.toThrow(/decimals/);
  });
  it("erc4626 asset", async () => {
    const ctx = await noDecimals("0xdc035d45d973e3ec169d2276ddab16f1e407384f");
    await expect(
      erc4626Adapter(
        { protocol: "erc4626", id: "s", wallet: "demo", chainId: 1, vault: SUSDS, protocolSlug: "sky" },
        ctx,
      ),
    ).rejects.toThrow(/decimals/);
  });
});

describe("morpho V1 (M6, M8)", () => {
  const v1 = {
    protocol: "morpho-vault-v1",
    id: "steakhouse-usdc",
    wallet: "demo",
    chainId: 1,
    vault: STEAKHOUSE_USDC,
  } as const;
  const queueMarket = "0x64d65c9a2d91c36d56fbc42d69e979335320169b3df63bf92789e2c8883fcc64";

  it("freeUsd is unknown when a withdraw-queue market's liquidity is unknown", async () => {
    const ctx = await replayContext({
      http: (url, body) =>
        url.endsWith(`${queueMarket}/state`) ? { data: { total_supply_assets: "x", total_borrow_assets: "x" } } : body,
    });
    const out = await morphoAdapter(v1, ctx);
    expect(out.venue?.freeUsd?.v).toBeNull();
  });

  it("one failing market request isolates that market only", async () => {
    const rec = recorded();
    const http = Object.fromEntries(Object.entries(rec.http).filter(([url]) => !url.endsWith(`1:${queueMarket}`)));
    const out = await replayCollect({ http });
    const pos = out.positions.find((p) => p.id === "steakhouse-usdc");
    expect(pos?.valueUsd.v).not.toBeNull();
    expect(out.sources.find((s) => s.id === `morpho-vault-v1:1:${STEAKHOUSE_USDC}`)?.ok).toBe(true);
    const venue = out.venues.find((v) => v.address === STEAKHOUSE_USDC);
    expect(venue?.allocations.some((a) => a.market === queueMarket)).toBe(true);
    expect(out.markets.some((m) => m.key === queueMarket)).toBe(false);
    expect(out.markets.filter((m) => venue?.allocations.some((a) => a.market === m.key)).length).toBeGreaterThan(3);
    expect(venue?.freeUsd?.v).toBeNull();
    const failed = out.sources.filter((s) => !s.ok);
    expect(failed.map((s) => s.id)).toEqual([`morpho-markets:1:${STEAKHOUSE_USDC}`]);
    expect(failed[0]?.error).toContain("HTTP 404");
    const snap = buildSnapshot(out, registry(), out.collectedAt);
    expect(checkSnapshotInvariants(snap)).toEqual([]);
    expect(snap.graph.nodes.find((n) => n.id === `venue:1:${STEAKHOUSE_USDC}`)?.flags).toContain("source-error");
  });
});

describe("morpho V2: one market through two adapters (M7)", () => {
  it("aggregates allocated_assets per market and never reuses a fact id", async () => {
    const ctx = await replayContext({
      http: (url, body) => {
        if (!url.endsWith(`vaults-v2/1:${HYPERITHM_USDC}/allocations`)) return body;
        const b = JSON.parse(JSON.stringify(body)) as { data: { allocations: { adapter_address: string }[] } };
        const first = b.data.allocations[0];
        if (first) b.data.allocations.push({ ...first, adapter_address: `0x${"0".repeat(38)}a2` });
        return b;
      },
    });
    const base = await morphoAdapter(
      { protocol: "morpho-vault-v2", id: "h", wallet: "demo", chainId: 1, vault: HYPERITHM_USDC },
      await replayContext(),
    );
    const out = await morphoAdapter(
      { protocol: "morpho-vault-v2", id: "h", wallet: "demo", chainId: 1, vault: HYPERITHM_USDC },
      ctx,
    );
    const keys = out.venue?.allocations.map((a) => a.market) ?? [];
    expect(new Set(keys).size).toBe(keys.length);
    const facts = out.venue?.allocations.map((a) => a.allocationUsd.f) ?? [];
    expect(new Set(facts).size).toBe(facts.length);
    for (const a of base.venue?.allocations.filter((x) => x.market) ?? []) {
      const doubled = out.venue?.allocations.find((x) => x.market === a.market);
      expect(doubled?.allocationUsd.v).toBeCloseTo(2 * (a.allocationUsd.v ?? 0), 2);
      expect(ctx.facts.facts[doubled?.allocationUsd.f ?? ""]?.value).toBeCloseTo(2 * (a.allocationUsd.v ?? 0), 2);
    }
  });
});

describe("Morpho REST fields are validated at the adapter boundary (M-2)", () => {
  it("a malformed market id is a failed market, never a URL path or node id; a bad curator is dropped", async () => {
    const rec = recorded();
    const allocUrl = Object.keys(rec.http).find((u) =>
      u.endsWith(`vaults-v1/1:${STEAKHOUSE_USDC}/allocations`),
    ) as string;
    const metaUrl = Object.keys(rec.http).find((u) => u.endsWith(`vaults-v1/1:${STEAKHOUSE_USDC}`)) as string;
    const alloc = JSON.parse(JSON.stringify(rec.http[allocUrl])) as {
      data: { allocations: { market_id: string; supply_assets: string }[] };
    };
    const first = alloc.data.allocations.find((a) => a.supply_assets !== "0");
    if (!first) throw new Error("no allocation");
    first.market_id = "../../vaults-v1/x y";
    const meta = JSON.parse(JSON.stringify(rec.http[metaUrl])) as { data: { curator: string } };
    meta.data.curator = "not an address";
    const out = await replayCollect({ http: { ...rec.http, [allocUrl]: alloc, [metaUrl]: meta } });
    const venue = out.venues.find((v) => v.address === STEAKHOUSE_USDC);
    expect(venue?.curatorAddress).toBeNull();
    expect(venue?.allocations.some((a) => a.market?.includes(" "))).toBe(false);
    expect(out.sources.find((s) => s.id === `morpho-markets:1:${STEAKHOUSE_USDC}`)?.error).toContain("malformed");
    const snap = buildSnapshot(out, registry(), out.collectedAt);
    expect(checkSnapshotInvariants(snap)).toEqual([]);
  });
});
