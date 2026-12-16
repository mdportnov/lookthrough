import type { ChainId, Registry } from "@lookthrough/schema";
import { FactBook } from "../src/facts.ts";
import { createHttpClient, replayFetch } from "../src/http.ts";
import { PriceBook } from "../src/prices.ts";
import { createRpcClient, type ReadCall, type ReadResult, type RpcClient, replayRequest } from "../src/rpc.ts";
import type { AdapterContext } from "../src/types.ts";
import { RECORDED_WALLET } from "./recorded-specs.ts";
import { registry as loadRegistry, recorded } from "./replay.ts";

export type Override = (call: ReadCall, result: ReadResult) => ReadResult;

/** An AdapterContext on recorded chain-1 data whose RPC results and HTTP bodies can be altered per call. */
export async function replayContext(
  opts: {
    override?: Override;
    http?: (url: string, body: unknown) => unknown;
    registry?: (r: Registry) => Registry;
    chainId?: ChainId;
  } = {},
): Promise<AdapterContext> {
  const rec = recorded();
  const chainId = opts.chainId ?? 1;
  const real = await createRpcClient(
    chainId,
    replayRequest(rec.rpc[String(chainId)] ?? {}),
    rec.blocks[String(chainId)],
  );
  const override = opts.override ?? ((_c, r) => r);
  const read = async (calls: ReadCall[]) => (await real.read(calls)).map((r, i) => override(calls[i] as ReadCall, r));
  const rpc: RpcClient = {
    ...real,
    read,
    async readOne<T>(call: ReadCall) {
      const [r] = await read([call]);
      if (!r?.ok) throw new Error(`${call.functionName} on ${call.address}: ${r && !r.ok ? r.error : "no result"}`);
      return { value: r.value as T, ref: r.ref };
    },
  };
  const bodies = Object.fromEntries(
    Object.entries(rec.http)
      .map(([url, body]) => [url, opts.http ? opts.http(url, body) : body] as const)
      .filter(([, body]) => body !== undefined),
  );
  const registry = opts.registry ? opts.registry(loadRegistry()) : loadRegistry();
  const facts = new FactBook(rec.recordedAt as `${string}Z`);
  return {
    chainId,
    rpc,
    http: createHttpClient({ fetch: replayFetch(bodies), retries: 0, backoffMs: 0 }),
    facts,
    prices: new PriceBook(new Map([[chainId, rpc]]), facts, registry),
    registry,
    wallet: RECORDED_WALLET,
    log: () => {},
    now: () => new Date(rec.recordedAt),
    cache: new Map(),
    tokens: new Map(),
    curators: new Map(),
  };
}

export const fail = (r: ReadResult, error = "execution reverted"): ReadResult => ({ ok: false, error, ref: r.ref });
export const value = (r: ReadResult, v: unknown): ReadResult => ({ ok: true, value: v, ref: r.ref });
