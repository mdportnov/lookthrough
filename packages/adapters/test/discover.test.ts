import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChainId } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { DISCOVERY_STAGES, discoverPositions, type StageEvent } from "../src/discover.ts";
import { replayFetch } from "../src/http.ts";
import { type RequestFn, replayRequest } from "../src/rpc.ts";
import { PositionSpecSchema } from "../src/types.ts";
import { DISCOVER_WALLET } from "./recorded-specs.ts";
import { ROOT, registry } from "./replay.ts";

type Recorded = {
  recordedAt: string;
  blocks: Record<string, number>;
  rpc: Record<string, Record<string, unknown>>;
  http: Record<string, unknown>;
};
const rec = JSON.parse(readFileSync(join(ROOT, "fixtures", "recorded", "discover.json"), "utf8")) as Recorded;

function replay(
  opts: {
    http?: Record<string, unknown>;
    noChain?: ChainId;
    onStage?: (e: StageEvent) => void;
    log?: (line: string) => void;
    rpc?: (chainId: ChainId) => RequestFn | null;
  } = {},
) {
  return discoverPositions({
    address: DISCOVER_WALLET,
    walletId: "main",
    registry: registry(),
    rpc: opts.rpc ?? ((chainId) => (chainId === opts.noChain ? null : replayRequest(rec.rpc[String(chainId)] ?? {}))),
    ...(opts.log ? { log: opts.log } : {}),
    fetch: replayFetch(opts.http ?? rec.http),
    blocks: Object.fromEntries(Object.entries(rec.blocks).map(([k, v]) => [Number(k), v])),
    now: () => new Date(rec.recordedAt),
    httpRetries: 0,
    httpBackoffMs: 0,
    ...(opts.onStage ? { onStage: opts.onStage } : {}),
  });
}

describe("discoverPositions (recorded, public well-known address)", () => {
  it("finds Aave, Morpho and token positions, each a valid config spec, values above dust", async () => {
    const r = await replay();
    expect(r.failedStages).toEqual([]);
    const protocols = new Set(r.discovered.map((d) => d.protocol));
    expect(protocols.has("aave-v3")).toBe(true);
    expect(protocols.has("morpho-vault-v1")).toBe(true);
    expect(protocols.has("erc20")).toBe(true);
    for (const p of r.positions) expect(PositionSpecSchema.safeParse(p).success).toBe(true);
    for (const d of r.discovered) expect(d.valueUsd === null || d.valueUsd >= 1).toBe(true);
    expect(new Set(r.positions.map((p) => p.id)).size).toBe(r.positions.length);
    expect(r.positions.map((p) => p.id)).toEqual(r.discovered.map((d) => d.id));
    expect(r.ignoredDust).toBeGreaterThanOrEqual(1);
  });

  it("reports every stage in order, running then done", async () => {
    const events: StageEvent[] = [];
    await replay({ onStage: (e) => events.push(e) });
    expect(events.map((e) => `${e.id}:${e.status}`)).toEqual(
      DISCOVERY_STAGES.flatMap((id) => [`${id}:running`, `${id}:done`]),
    );
  });

  it("a failing stage is reported and the others still run", async () => {
    const r = await replay({ http: {} });
    expect(r.failedStages).toEqual(["morpho"]);
    expect(r.discovered.some((d) => d.protocol === "erc20")).toBe(true);
    const base = await replay({ noChain: 8453 });
    expect(base.failedStages).toEqual(["aave-v3:8453"]);
    expect(base.discovered.every((d) => d.chainId === 1)).toBe(true);
  });

  it("keeps ids unique against ids already taken", async () => {
    const first = await replay();
    const taken = new Set(first.positions.map((p) => p.id));
    const r = await discoverPositions({
      address: DISCOVER_WALLET,
      walletId: "second",
      registry: registry(),
      rpc: (chainId) => replayRequest(rec.rpc[String(chainId)] ?? {}),
      fetch: replayFetch(rec.http),
      blocks: Object.fromEntries(Object.entries(rec.blocks).map(([k, v]) => [Number(k), v])),
      now: () => new Date(rec.recordedAt),
      httpRetries: 0,
      httpBackoffMs: 0,
      takenIds: taken,
    });
    for (const p of r.positions) expect(taken.has(p.id)).toBe(false);
    expect(r.positions.every((p) => p.wallet === "second")).toBe(true);
  });

  it("a key in a thrown RPC URL or foreign error text never reaches the log or the stage stream", async () => {
    const secret = "https://eth.example.com/v2/SECRET-KEY-123";
    const events: StageEvent[] = [];
    const lines: string[] = [];
    await replay({
      rpc: (chainId) => {
        const inner = replayRequest(rec.rpc[String(chainId)] ?? {});
        return async (args) => {
          if (args.method === "eth_call") throw new Error(`fetch failed: ${secret}`);
          return inner(args);
        };
      },
      http: Object.fromEntries(
        Object.entries(rec.http).map(([url, body]) => [url, url.includes("/users/") ? { data: secret } : body]),
      ),
      onStage: (e) => events.push(e),
      log: (l) => lines.push(l),
    });
    const out = `${JSON.stringify(events)}\n${lines.join("\n")}`;
    expect(out).not.toContain("SECRET-KEY-123");
    expect(out).not.toContain("eth.example.com");
    expect(events.filter((e) => e.status === "failed").length).toBeGreaterThan(0);
  });

  it("rejects non-decimal Morpho share and asset amounts as a stage failure", async () => {
    for (const bad of ["1e30", "0x10", "-5", "12.5", "9".repeat(79)]) {
      const http = Object.fromEntries(
        Object.entries(rec.http).map(([url, body]) => {
          if (!url.includes("/users/")) return [url, body];
          const b = body as { data: Record<string, unknown>[]; cursor: unknown };
          return [url, { ...b, data: b.data.map((p, i) => (i === 0 ? { ...p, shares: bad } : p)) }];
        }),
      );
      const events: StageEvent[] = [];
      const r = await replay({ http, onStage: (e) => events.push(e) });
      expect(r.failedStages).toContain("morpho");
      expect(events.find((e) => e.id === "morpho" && e.status === "failed")?.error).toBe(
        "Morpho API returned a malformed position amount",
      );
    }
  });
});
