import { buildSnapshot } from "@lookthrough/core";
import {
  type CollectInputs,
  CollectInputsSchema,
  checkSnapshotConsistency,
  checkSnapshotInvariants,
  type Fact,
  type Num,
} from "@lookthrough/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { HYPERITHM_USDC, RECORDED_POSITIONS, STEAKHOUSE_USDC, SUSDS } from "./recorded-specs.ts";
import { recorded, registry, replayCollect } from "./replay.ts";

let inputs: CollectInputs;
const logs: string[] = [];

beforeAll(async () => {
  inputs = await replayCollect({ log: (l) => logs.push(l) });
});

const venue = (address: string) => {
  const v = inputs.venues.find((x) => x.address === address);
  if (!v) throw new Error(`no venue ${address}`);
  return v;
};
const fact = (n: Num | null | undefined): Fact => {
  const f = n ? inputs.facts[n.f] : undefined;
  if (!f) throw new Error(`no fact ${n?.f}`);
  return f;
};
const sum = (xs: { allocationUsd: Num }[]) => xs.reduce((s, a) => s + (a.allocationUsd.v ?? 0), 0);

/** Leaves of a derived fact's input tree. */
function leaves(id: string, out = new Set<Fact>()): Set<Fact> {
  const f = inputs.facts[id];
  if (!f) throw new Error(`dangling input ${id}`);
  if (f.source.kind === "derived") for (const i of f.source.inputs) leaves(i, out);
  else out.add(f);
  return out;
}

describe("collect on recorded public data", () => {
  it("produces valid CollectInputs with every source healthy", () => {
    expect(CollectInputsSchema.safeParse(inputs).success).toBe(true);
    expect(inputs.synthetic).toBe(false);
    expect(inputs.positions.map((p) => p.id)).toEqual(RECORDED_POSITIONS.map((p) => p.id));
    expect(inputs.sources.every((s) => s.ok)).toBe(true);
    expect(inputs.blocks).toEqual(recorded().blocks);
  });

  it("pins every RPC read of a chain to the snapshot block", () => {
    const rpcFacts = Object.values(inputs.facts).filter((f) => f.source.kind === "rpc");
    expect(rpcFacts.length).toBeGreaterThan(20);
    for (const f of rpcFacts) {
      if (f.source.kind !== "rpc") continue;
      expect(f.source.block, f.id).toBe(inputs.blocks[String(f.source.chainId)]);
      expect(f.source.selector).toMatch(/^0x[0-9a-f]{8}$/);
    }
  });

  it("backs every number with an rpc or http fact (assumptions only for stablecoin par)", () => {
    const nums: Num[] = [];
    for (const p of inputs.positions) nums.push(p.balanceToken, p.valueUsd, ...(p.sharePrice ? [p.sharePrice] : []));
    for (const v of inputs.venues) {
      nums.push(v.tvlUsd, ...(v.freeUsd ? [v.freeUsd] : []), ...v.allocations.map((a) => a.allocationUsd));
    }
    for (const m of inputs.markets)
      for (const n of [m.supplyUsd, m.borrowUsd, m.collateralUsd, m.lltv]) if (n) nums.push(n);
    for (const n of nums) {
      for (const leaf of leaves(n.f)) {
        expect(["rpc", "http", "assumption"], `${n.f} ← ${leaf.id}`).toContain(leaf.source.kind);
        if (leaf.source.kind === "assumption") expect(leaf.source.name).toBe("stablecoin-par");
      }
    }
    for (const f of Object.values(inputs.facts)) {
      if (f.source.kind === "http") expect(f.source.url).toMatch(/^https:\/\/api\.morpho\.org\/v0\//);
    }
  });

  it("aave-v3: reserve totals, free liquidity and a pro-rata collateral split", () => {
    const pos = inputs.positions.find((p) => p.id === "aave-usdc");
    const v = venue(pos?.venueAddress ?? "");
    expect(v.kind).toBe("aave-reserve");
    expect(v.pooled).toBe(true);
    const price = inputs.facts["price:1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"];
    const supply = inputs.facts[`venue:1:${v.address}.totalAToken`];
    expect(v.tvlUsd.v).toBeCloseTo((supply?.value as number) * (price?.value as number), 0);
    expect(v.freeUsd?.v).toBeGreaterThan(0);
    expect(v.freeUsd?.v).toBeLessThanOrEqual(v.tvlUsd.v as number);
    expect(v.utilization?.v).toBeGreaterThan(0);
    expect(v.utilization?.v).toBeLessThan(1);
    expect(v.allocations.length).toBeGreaterThan(1);
    expect(sum(v.allocations)).toBeCloseTo(v.tvlUsd.v as number, -1);
    for (const a of v.allocations) expect(fact(a.allocationUsd).confidence).toBe("estimate");
    const keys = new Set(v.allocations.map((a) => a.market));
    const markets = inputs.markets.filter((m) => keys.has(m.key));
    expect(markets.length).toBe(v.allocations.length);
    expect(markets.every((m) => m.pooled && m.protocol === "aave-v3" && m.lltv === null)).toBe(true);
    expect(pos?.apy.stated?.v).toBeGreaterThan(0);
  });

  it("morpho V1: allocations by market, idle, withdraw-queue liquidity, curator", () => {
    const v = venue(STEAKHOUSE_USDC);
    expect(v.kind).toBe("morpho-vault-v1");
    expect(v.curatorAddress).toBe("0x827e86072b06674a077f592a531dce4590adecdb");
    expect(v.allocations.length).toBeGreaterThan(3);
    expect(sum(v.allocations)).toBeLessThanOrEqual((v.tvlUsd.v as number) * 1.001);
    expect(sum(v.allocations)).toBeGreaterThan((v.tvlUsd.v as number) * 0.99);
    expect(v.freeUsd?.v).toBeGreaterThan(0);
    expect(v.freeUsd?.v).toBeLessThanOrEqual(v.tvlUsd.v as number);
    for (const a of v.allocations.filter((x) => x.market)) {
      const m = inputs.markets.find((x) => x.key === a.market);
      expect(m?.pooled).toBe(false);
      expect(m?.lltv?.v).toBeGreaterThan(0.5);
      expect(m?.collateralUsd?.v ?? 0).toBeGreaterThan(0);
      expect(fact(a.allocationUsd).source.kind).toBe("http");
    }
    const pos = inputs.positions.find((p) => p.id === "steakhouse-usdc");
    expect(pos?.sharePrice?.v).toBeGreaterThan(1);
  });

  it("morpho V2: market caps, liquidity adapter and pending cap changes", () => {
    const v = venue(HYPERITHM_USDC);
    expect(v.kind).toBe("morpho-vault-v2");
    expect(v.allocations.length).toBeGreaterThan(0);
    expect(sum(v.allocations)).toBeLessThanOrEqual((v.tvlUsd.v as number) * 1.001);
    expect(v.pending.length).toBe(2);
    for (const p of v.pending) {
      expect(p.kind).toBe("cap-change");
      expect(p.executableAt).toMatch(/Z$/);
      expect(inputs.markets.some((m) => m.key === p.market)).toBe(true);
      expect(fact({ v: null, f: p.f }).source.kind).toBe("http");
    }
    const free = fact(v.freeUsd);
    expect(free.source.kind === "derived" && free.source.formula).toBe("idle + liquidity adapter available");
  });

  it("erc4626 and erc20", () => {
    const v = venue(SUSDS);
    expect(v.protocolSlug).toBe("sky");
    expect(v.freeUsd?.v).toBe(v.tvlUsd.v);
    const wsteth = inputs.positions.find((p) => p.id === "wsteth");
    expect(wsteth?.venueAddress).toBeNull();
    expect(fact(wsteth?.balanceToken).source.kind).toBe("rpc");
    const base = inputs.positions.find((p) => p.id === "usdc-base");
    expect(base?.chainId).toBe(8453);
    expect(fact(base?.valueUsd).confidence).not.toBe("unknown");
  });

  it("carries on-chain token symbols and decimals for labels (C-16)", () => {
    const tokens = inputs.tokens ?? {};
    expect(Object.keys(tokens).length).toBeGreaterThan(0);
    for (const [k, t] of Object.entries(tokens)) {
      expect(k).toMatch(/^\d+:0x[0-9a-f]{40}$/);
      expect(t.symbol.length).toBeGreaterThan(0);
      expect(Number.isInteger(t.decimals)).toBe(true);
    }
  });

  it("builds a snapshot that passes the schema invariants", () => {
    const snap = buildSnapshot(inputs, registry(), inputs.collectedAt);
    expect(checkSnapshotInvariants(snap)).toEqual([]);
    expect(checkSnapshotConsistency(snap)).toEqual([]);
    expect(snap.status.signals.some((s) => s.code === "pending-change")).toBe(true);
  });

  it("masks the wallet address in logs", () => {
    expect(logs.length).toBeGreaterThan(0);
    expect(logs.some((l) => l.includes("0x1111…1111"))).toBe(true);
    expect(logs.some((l) => l.includes("0x1111111111111111111111111111111111111111"))).toBe(false);
  });
});

describe("source failures", () => {
  it("a failed HTTP source marks its position and keeps the others", async () => {
    const rec = recorded();
    const http = Object.fromEntries(
      Object.entries(rec.http).filter(([url]) => !url.includes(`vaults-v1/1:${STEAKHOUSE_USDC}/allocations`)),
    );
    const out = await replayCollect({ http });
    const failed = out.sources.filter((s) => !s.ok);
    expect(failed.map((s) => s.id)).toEqual([`morpho-vault-v1:1:${STEAKHOUSE_USDC}`]);
    expect(failed[0]?.error).toContain("HTTP 404");
    const pos = out.positions.find((p) => p.id === "steakhouse-usdc");
    expect(pos?.valueUsd.v).toBeNull();
    expect(out.positions.filter((p) => p.valueUsd.v !== null).length).toBe(RECORDED_POSITIONS.length - 1);
    const snap = buildSnapshot(out, registry(), out.collectedAt);
    expect(checkSnapshotInvariants(snap)).toEqual([]);
    const node = snap.graph.nodes.find((n) => n.id === "position:steakhouse-usdc");
    expect(node?.flags).toContain("source-error");
    const signal = snap.status.signals.find((s) => s.code === "source-error");
    expect(signal?.nodeId).toBe("position:steakhouse-usdc");
  });

  it("a dead chain fails only the positions on that chain", async () => {
    const out = await replayCollect({ rpc: (chainId, inner) => (chainId === 8453 ? null : inner) });
    const failed = out.sources.filter((s) => !s.ok);
    expect(failed.map((s) => s.id)).toEqual(["erc20:8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"]);
    expect(failed[0]?.error).toContain("no RPC configured for chain 8453");
    expect(out.blocks["8453"]).toBeUndefined();
  });

  it("an unmodelled V2 adapter kind is reported as a failed source on the vault", async () => {
    const rec = recorded();
    const url = Object.keys(rec.http).find((u) => u.includes(`vaults-v2/1:${HYPERITHM_USDC}/allocations`)) as string;
    const body = JSON.parse(JSON.stringify(rec.http[url])) as { data: { allocations: { adapter_kind: string }[] } };
    for (const a of body.data.allocations) a.adapter_kind = "morpho_vault_v1";
    const out = await replayCollect({ http: { ...rec.http, [url]: body } });
    const failed = out.sources.find((s) => !s.ok);
    expect(failed?.id).toBe(`morpho-v2-adapters:1:${HYPERITHM_USDC}`);
    expect(failed?.error).toContain("morpho_vault_v1");
    const snap = buildSnapshot(out, registry(), out.collectedAt);
    expect(snap.graph.nodes.find((n) => n.id === `venue:1:${HYPERITHM_USDC}`)?.flags).toContain("source-error");
  });
});
