import { sanitizeText, tokenLabel, untrustedSymbol } from "@lookthrough/core";
import type { Address, ChainId, Num, SourceHealth } from "@lookthrough/schema";
import { erc20Abi } from "./abis.ts";
import { HttpError, isoNow } from "./http.ts";
import { RpcError } from "./rpc.ts";
import type { AdapterContext } from "./types.ts";

/**
 * `symbol` is a display label: the registry symbol, or an "unregistered" marker built by the shared sanitizer (M-1).
 * `decimals` is null when `decimals()` failed or is out of range: callers must fail the source, never guess.
 */
export type TokenMeta = { address: Address; symbol: string; decimals: number | null; registered: boolean };

const validDecimals = (r: { ok: boolean; value?: unknown } | undefined): number | null => {
  if (!r?.ok) return null;
  const n = Number(r.value);
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
};

/** Symbol (registry first, then sanitized on-chain) and decimals of a set of tokens, one multicall. */
export async function tokenMeta(ctx: AdapterContext, tokens: Address[]): Promise<Map<Address, TokenMeta>> {
  const unique = [...new Set(tokens)];
  const reads = await ctx.rpc.read(
    unique.flatMap((address) => [
      { address, abi: erc20Abi, functionName: "decimals" },
      { address, abi: erc20Abi, functionName: "symbol" },
    ]),
  );
  const out = new Map<Address, TokenMeta>();
  const registrySymbols = new Set(ctx.registry.assets.map((a) => a.symbol.toLowerCase()));
  unique.forEach((address, i) => {
    const decimals = validDecimals(reads[2 * i]);
    const sym = reads[2 * i + 1];
    const raw = sym?.ok ? sym.value : null;
    const record = ctx.registry.assets.find((a) => a.chainId === ctx.chainId && a.address === address);
    const clean = untrustedSymbol(raw, registrySymbols);
    if (clean && decimals !== null) ctx.tokens.set(`${ctx.chainId}:${address}`, { symbol: clean, decimals });
    out.set(address, {
      address,
      decimals,
      symbol: tokenLabel(record?.symbol, raw, address, registrySymbols),
      registered: record !== undefined,
    });
  });
  return out;
}

export const okSource = (id: string, label: string, at: Date): SourceHealth => ({
  id,
  label,
  ok: true,
  fetchedAt: isoNow(at),
  error: null,
});

/** Error text stored in SourceHealth: control/bidi characters stripped, non-ASCII shown as "?", capped (L-5). */
export const errorText = (error: unknown): string =>
  sanitizeText(error instanceof Error ? error.message : String(error), 200) ?? "error";

/** An error whose message we wrote ourselves from fixed text and validated values: safe to show. */
export class SafeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SafeError";
  }
}

/**
 * Error text for logs and anything a UI shows: only fixed descriptions and structured kind/code. Never the raw
 * message of a foreign error, which can carry an RPC URL with its key or text from a REST body.
 */
export function safeErrorText(error: unknown): string {
  if (error instanceof RpcError) return error.info.message;
  if (error instanceof HttpError) return `HTTP ${error.status}`;
  if (error instanceof SafeError) return sanitizeText(error.message, 200) ?? "error";
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return "timeout";
  if (error instanceof TypeError) return "network error";
  return "unexpected error";
}

export const failedSource = (id: string, label: string, error: unknown): SourceHealth => ({
  id,
  label,
  ok: false,
  fetchedAt: null,
  error: errorText(error),
});

/** decimals or a thrown error: a wrong guess would misprice a balance by orders of magnitude (M5) */
export function needDecimals(meta: TokenMeta | undefined, token: Address): number {
  if (meta?.decimals == null) throw new Error(`decimals() of ${token} failed`);
  return meta.decimals;
}

export const mul = (a: Num, b: Num): number | null => (a.v === null || b.v === null ? null : a.v * b.v);

export const slugPart = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "x";

export const lltvLabel = (lltv: number) => `${Number((lltv * 100).toFixed(2))}%`;

export const venueFact = (chainId: ChainId, address: Address, field: string) => `venue:${chainId}:${address}.${field}`;
export const marketFact = (chainId: ChainId, key: string, field: string) => `market:${chainId}:${key}.${field}`;

export const chainName = (chainId: ChainId) => (chainId === 1 ? "Ethereum" : "Base");
