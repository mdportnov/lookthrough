import type { Address, ChainId } from "@lookthrough/schema";
import {
  type Abi,
  type AbiFunction,
  createPublicClient,
  custom,
  type PublicClient,
  toFunctionSelector,
  toFunctionSignature,
} from "viem";
import { arbitrum, base, mainnet } from "viem/chains";
import type { RpcRef } from "./facts.ts";

export type RequestFn = (args: { method: string; params?: unknown }) => Promise<unknown>;

export type ReadCall = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[] };
export type ReadResult<T = unknown> = { ok: true; value: T; ref: RpcRef } | { ok: false; error: string; ref: RpcRef };

export type RpcClient = {
  chainId: ChainId;
  /** the block every read of this snapshot is pinned to */
  block: number;
  /** batched through Multicall3 at `block`; one failing call does not fail the batch */
  read: (calls: ReadCall[]) => Promise<ReadResult[]>;
  /** single read that throws on failure */
  readOne: <T = unknown>(call: ReadCall) => Promise<{ value: T; ref: RpcRef }>;
};

const CHAINS = { 1: mainnet, 8453: base, 42161: arbitrum } as const;

const argString = (a: unknown): string => (typeof a === "string" ? a.toLowerCase() : String(a));

export function refOf(chainId: ChainId, block: number, call: ReadCall): RpcRef {
  const item = call.abi.find((x): x is AbiFunction => x.type === "function" && x.name === call.functionName);
  if (!item) throw new Error(`function ${call.functionName} is not in the ABI`);
  const ref: RpcRef = {
    chainId,
    block,
    to: call.address.toLowerCase(),
    fn: toFunctionSignature(item),
    selector: toFunctionSelector(item),
  };
  if (call.args && call.args.length > 0) ref.args = call.args.map(argString);
  return ref;
}

/** Pin a chain at its current (or a given) block and return a multicall reader. */
export async function createRpcClient(chainId: ChainId, request: RequestFn, block?: number): Promise<RpcClient> {
  const client = createPublicClient({
    chain: CHAINS[chainId],
    transport: custom({ request: request as never }, { retryCount: 0 }),
  }) as PublicClient;
  const pinned = block ?? Number(await client.getBlockNumber());
  const blockNumber = BigInt(pinned);
  const read = async (calls: ReadCall[]): Promise<ReadResult[]> => {
    if (calls.length === 0) return [];
    const results = (await client.multicall({
      contracts: calls.map((c) => ({
        address: c.address,
        abi: c.abi,
        functionName: c.functionName,
        args: c.args ?? [],
      })) as never,
      allowFailure: true,
      blockNumber,
    })) as unknown[];
    return results.map((r, i) => {
      const ref = refOf(chainId, pinned, calls[i] as ReadCall);
      const res = r as { status: "success" | "failure"; result?: unknown; error?: Error };
      return res.status === "success"
        ? { ok: true as const, value: res.result, ref }
        : { ok: false as const, error: res.error?.message.split("\n")[0] ?? "call failed", ref };
    });
  };
  return {
    chainId,
    block: pinned,
    read,
    async readOne<T>(call: ReadCall) {
      const [r] = await read([call]);
      if (!r?.ok) throw new Error(`${call.functionName} on ${call.address}: ${r && !r.ok ? r.error : "no result"}`);
      return { value: r.value as T, ref: r.ref };
    },
  };
}

export type JsonRpcOptions = { retries?: number; backoffMs?: number; timeoutMs?: number; fetch?: typeof fetch };

/** JSON-RPC error codes providers use for rate limits: retried with backoff like HTTP 429. */
const RATE_LIMIT_CODES = new Set([-32005, -32029, -32090, 429]);

/** C-31: `no-archive` — the endpoint refuses state older than its window (classified in memory, text never kept). */
export type RpcErrorKind = "http" | "jsonrpc" | "network" | "timeout" | "decode" | "no-archive";

/**
 * What is kept of a failed RPC call. Provider free text is never kept: it may echo the RPC URL, and with it an API
 * key, in forms no redaction catches reliably. `message` comes from the fixed tables below.
 */
export type RpcErrorInfo = { kind: RpcErrorKind; status?: number; rpcCode?: number; message: string };

const HTTP_TEXT: Record<number, string> = {
  400: "bad request",
  401: "unauthorized (check the RPC key)",
  403: "forbidden (check the RPC key or plan)",
  404: "not found (check the RPC URL)",
  413: "request too large",
  429: "rate limited",
  500: "provider internal error",
  502: "bad gateway",
  503: "provider unavailable",
  504: "gateway timeout",
};
const RPC_TEXT: Record<number, string> = {
  3: "execution reverted",
  [-32000]: "server error (e.g. execution reverted or block not available)",
  [-32001]: "resource not found",
  [-32002]: "resource unavailable",
  [-32003]: "transaction rejected",
  [-32004]: "method not supported",
  [-32005]: "rate limited",
  [-32600]: "invalid request",
  [-32601]: "method not found",
  [-32602]: "invalid params",
  [-32603]: "internal error",
  [-32700]: "parse error",
};

export function rpcErrorInfo(kind: RpcErrorKind, code?: number): RpcErrorInfo {
  switch (kind) {
    case "http":
      return {
        kind,
        status: code ?? 0,
        message: `HTTP ${code ?? "?"}: ${HTTP_TEXT[code ?? 0] ?? "unexpected status"}`,
      };
    case "jsonrpc": {
      const rpcCode = Number.isInteger(code) ? (code as number) : 0;
      const text = RPC_TEXT[rpcCode] ?? (RATE_LIMIT_CODES.has(rpcCode) ? "rate limited" : "provider error");
      return { kind, rpcCode, message: `RPC error ${rpcCode}: ${text}` };
    }
    case "network":
      return { kind, message: "network error" };
    case "timeout":
      return { kind, message: "timeout" };
    case "decode":
      return { kind, message: "invalid JSON response" };
    case "no-archive":
      return {
        kind,
        ...(Number.isInteger(code) ? { rpcCode: code as number } : {}),
        message: "archive reads not available",
      };
  }
}

/** Provider wordings of "this node does not keep that old state" (matched in memory, never stored). */
const NO_ARCHIVE_TEXT =
  /personal token|archive|missing trie node|header not found|state (is )?not available|pruned|historical state/i;

/** C-31: is this JSON-RPC error a refusal to read historical state? */
export const isNoArchiveError = (code: number, message: unknown): boolean =>
  (code === -32602 || code === -32000 || code === -32001 || code === -32002) &&
  typeof message === "string" &&
  NO_ARCHIVE_TEXT.test(message);

/** Structured error for a JSON-RPC error body: the provider text is only used to classify, then dropped. */
export function jsonRpcError(method: string, error: { code?: unknown; message?: unknown }): RpcError {
  const code = typeof error.code === "number" ? error.code : 0;
  if (isNoArchiveError(code, error.message)) return new RpcError(method, rpcErrorInfo("no-archive", code), false);
  return new RpcError(method, rpcErrorInfo("jsonrpc", code), RATE_LIMIT_CODES.has(code));
}

/** True when `e` (or an error in its `cause` chain, as viem wraps transport errors) is a no-archive RpcError. */
export function isNoArchive(e: unknown): boolean {
  for (let x: unknown = e, i = 0; x && i < 10; x = (x as { cause?: unknown }).cause, i++) {
    if (x instanceof RpcError && x.info.kind === "no-archive") return true;
  }
  return false;
}

/** Error thrown by `jsonRpcRequest`: its message is built only from `info` and our own method name. */
export class RpcError extends Error {
  readonly info: RpcErrorInfo;
  readonly retryable: boolean;
  constructor(method: string, info: RpcErrorInfo, retryable: boolean) {
    super(
      info.kind === "jsonrpc" || info.kind === "no-archive" ? info.message : `RPC ${method} failed: ${info.message}`,
    );
    this.name = "RpcError";
    this.info = info;
    this.retryable = retryable;
  }
}

/**
 * JSON-RPC over HTTP with retries. Retried: network errors, timeouts, HTTP 429 and 5xx, JSON-RPC rate-limit codes.
 * Not retried: other 4xx and other JSON-RPC errors. Errors are structured (`RpcError.info`); neither the URL nor any
 * text the provider sent ever appears in them.
 */
export function jsonRpcRequest(url: string, opts: JsonRpcOptions = {}): RequestFn {
  const doFetch = opts.fetch ?? fetch;
  const retries = opts.retries ?? 3;
  const backoff = opts.backoffMs ?? 500;
  let id = 0;
  return async ({ method, params }) => {
    let last: RpcError | undefined;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, backoff * 2 ** (attempt - 1)));
      try {
        let res: Response;
        try {
          res = await doFetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params: params ?? [] }),
            signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
          });
        } catch (e) {
          const timeout = e instanceof Error && e.name === "TimeoutError";
          throw new RpcError(method, rpcErrorInfo(timeout ? "timeout" : "network"), true);
        }
        if (!res.ok) {
          throw new RpcError(method, rpcErrorInfo("http", res.status), res.status === 429 || res.status >= 500);
        }
        let body: { result?: unknown; error?: { code?: unknown; message?: unknown } };
        try {
          body = (await res.json()) as typeof body;
        } catch {
          throw new RpcError(method, rpcErrorInfo("decode"), true);
        }
        if (body.error) throw jsonRpcError(method, body.error);
        return body.result;
      } catch (e) {
        last = e instanceof RpcError ? e : new RpcError(method, rpcErrorInfo("network"), false);
        if (!last.retryable) break;
      }
    }
    throw last ?? new RpcError(method, rpcErrorInfo("network"), false);
  };
}

export const rpcKey = (method: string, params: unknown) => `${method} ${JSON.stringify(params ?? [])}`;

/** A recorded JSON-RPC error (fixtures): replayed as the same structured RpcError. */
export type RecordedRpcError = { __rpcError: { code: number; message: string } };
const isRecordedError = (x: unknown): x is RecordedRpcError => typeof x === "object" && x !== null && "__rpcError" in x;

/** Wrap a request function to record every answer (contract-test fixtures). */
export function recordingRequest(inner: RequestFn, sink: Record<string, unknown>): RequestFn {
  return async (args) => {
    const result = await inner(args);
    sink[rpcKey(args.method, args.params)] = result;
    return result;
  };
}

/** Answer from recorded results only; anything not recorded is an error (no network in tests). */
export function replayRequest(recorded: Record<string, unknown>): RequestFn {
  return async ({ method, params }) => {
    const key = rpcKey(method, params);
    if (!Object.hasOwn(recorded, key)) throw new Error(`not recorded: ${method}`);
    const value = recorded[key];
    if (isRecordedError(value)) throw jsonRpcError(method, value.__rpcError);
    return value;
  };
}
