import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ChainId, CollectInputs } from "@lookthrough/schema";
import { collect } from "../src/collect.ts";
import { replayFetch } from "../src/http.ts";
import { loadRegistry } from "../src/registry.ts";
import { type RequestFn, replayRequest } from "../src/rpc.ts";
import type { PositionSpec } from "../src/types.ts";
import { RECORDED_POSITIONS, RECORDED_WALLET } from "./recorded-specs.ts";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export type Recorded = {
  recordedAt: string;
  blocks: Record<string, number>;
  rpc: Record<string, Record<string, unknown>>;
  http: Record<string, unknown>;
};

export const recorded = (): Recorded =>
  JSON.parse(readFileSync(join(ROOT, "fixtures", "recorded", "collect.json"), "utf8")) as Recorded;

export const registry = () => loadRegistry(join(ROOT, "registry"));

/** Collect from the recordings only: any call that was not recorded fails like a dead source. */
export async function replayCollect(
  opts: {
    positions?: PositionSpec[];
    rpc?: (chainId: ChainId, inner: RequestFn) => RequestFn | null;
    http?: Record<string, unknown>;
    log?: (line: string) => void;
  } = {},
): Promise<CollectInputs> {
  const rec = recorded();
  const blocks = Object.fromEntries(Object.entries(rec.blocks).map(([k, v]) => [Number(k), v]));
  return collect({
    wallets: [RECORDED_WALLET],
    positions: opts.positions ?? RECORDED_POSITIONS,
    registry: registry(),
    rpc: (chainId) => {
      const inner = replayRequest(rec.rpc[String(chainId)] ?? {});
      return opts.rpc ? opts.rpc(chainId, inner) : inner;
    },
    fetch: replayFetch(opts.http ?? rec.http),
    blocks,
    now: () => new Date(rec.recordedAt),
    httpRetries: 0,
    httpBackoffMs: 0,
    ...(opts.log ? { log: opts.log } : {}),
  });
}
