import type { ChainId, Confidence, Flag, NodeType } from "@lookthrough/schema";

export const CHAIN_LABELS: Record<number, string> = { 1: "Ethereum", 8453: "Base", 42161: "Arbitrum" };

export const PROTOCOL_LABELS: Record<string, string> = {
  "aave-v3": "Aave v3",
  morpho: "Morpho",
  sky: "Sky",
  erc20: "Direct holdings (ERC-20)",
  erc4626: "ERC-4626 vaults",
  lido: "Lido",
  maple: "Maple",
  fluid: "Fluid",
  euler: "Euler",
  spark: "Spark",
  ethena: "Ethena",
  moonwell: "Moonwell",
};

export function protocolLabel(slug: string): string {
  return (
    PROTOCOL_LABELS[slug] ??
    slug.replace(/(^|-)([a-z])/g, (_m, sep: string, c: string) => `${sep ? " " : ""}${c.toUpperCase()}`)
  );
}

export function chainLabel(chainId: ChainId): string {
  return CHAIN_LABELS[chainId] ?? `Chain ${chainId}`;
}

/** 0x1234…abcd — the only form in which an address may appear in a log line. */
export function maskAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export const FLAG_ORDER: readonly Flag[] = [
  "loop",
  "unknown-backing",
  "stale-registry",
  "fixed-oracle",
  "nav-oracle",
  "paused",
  "frozen",
  "pending-change",
  "source-error",
  "pooled-estimate",
];

export function sortFlags(flags: Iterable<Flag>): Flag[] {
  const set = new Set(flags);
  return FLAG_ORDER.filter((f) => set.has(f));
}

export const NODE_TYPE_ORDER: readonly NodeType[] = [
  "wallet",
  "position",
  "venue",
  "market",
  "asset",
  "opaque",
  "issuer",
  "oracle",
  "curator",
  "protocol",
  "chain",
];

export const CONFIDENCE_ORDER: readonly Confidence[] = ["exact", "estimate", "bound", "unknown"];

export const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The one sanitizer for every untrusted label (on-chain `symbol()` / `name()`, Morpho REST names; M-1, C-16).
 * Line breaks become spaces; control, bidi and other format characters are removed; anything else outside printable
 * ASCII (a homoglyph such as a Cyrillic "С") rejects the whole label. Whitespace collapses, the result is capped at
 * `max` characters. Returns null when nothing clean is left.
 */
export function sanitizeLabel(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const stripped = raw.replace(/[\t\n\r\v\f]/g, " ").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
  if (/[^\x20-\x7e]/.test(stripped)) return null;
  const clean = stripped.replace(/ {2,}/g, " ").trim().slice(0, max).trim();
  return clean.length > 0 ? clean : null;
}

/** Longest on-chain symbol shown in a label. */
export const MAX_SYMBOL_LENGTH = 16;
/** Longest on-chain or REST name shown in a label. */
export const MAX_NAME_LENGTH = 64;

/** A clean on-chain symbol that does not impersonate a registry symbol (case-insensitive), else null. */
export function untrustedSymbol(raw: unknown, registrySymbols: ReadonlySet<string>): string | null {
  const clean = sanitizeLabel(raw, MAX_SYMBOL_LENGTH);
  return clean && !registrySymbols.has(clean.toLowerCase()) ? clean : null;
}

/**
 * Display label of a token: the registry symbol when there is a record, otherwise an explicit "unregistered" marker
 * with the masked address, keeping a clean non-colliding on-chain symbol as `SYM?`.
 */
export function tokenLabel(
  registrySymbol: string | null | undefined,
  rawSymbol: unknown,
  address: string,
  registrySymbols: ReadonlySet<string>,
): string {
  if (registrySymbol) return registrySymbol;
  const symbol = untrustedSymbol(rawSymbol, registrySymbols);
  // C-24 (R-1.6): structure, not a composed string — the node carries `attrs.unverified` and its address
  void address;
  return symbol ?? "Unknown token";
}

/**
 * Free-form untrusted text (provider and adapter error messages, L-5): like `sanitizeLabel`, but a non-ASCII
 * character becomes "?" instead of rejecting the whole text.
 */
export function sanitizeText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const ascii = raw
    .replace(/[\t\n\r\v\f]/g, " ")
    .replace(/[^\x20-\x7e]/g, (c) => (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(c) ? "" : "?"));
  return sanitizeLabel(ascii, max);
}

/**
 * C-24: the one labeling rule for positions and venues, used by every adapter and by wallet discovery.
 * Registry symbols beat token names ("Fluid USDC", not "Fluid USD Coin"); a curated vault name (Morpho) is kept;
 * the chain is named only off Ethereum ("Aave v3 USDC (Base)"). Inputs other than registry symbols must already be
 * sanitized (`sanitizeLabel`, `tokenLabel`).
 */
export type EntityLabelParts = {
  kind: "aave-reserve" | "morpho-vault" | "erc4626" | "erc20";
  chainId: ChainId;
  /** display symbol of the underlying (or held) token: registry symbol or a `tokenLabel` marker */
  assetSymbol: string;
  /** governing protocol slug of an ERC-4626 vault ("fluid", "maple", "sky"); "erc4626" or absent = generic */
  protocolSlug?: string | undefined;
  /** registry symbol of the vault's own share token, e.g. "syrupUSDC" */
  shareSymbol?: string | null | undefined;
  /** sanitized vault name (Morpho REST, ERC-4626 name()) */
  name?: string | null | undefined;
  /** the vault address, shown masked when there is no clean name (C-19 fallback) */
  address?: string | undefined;
};

export function entityLabel(p: EntityLabelParts): string {
  let base: string;
  switch (p.kind) {
    case "aave-reserve":
      base = `Aave v3 ${p.assetSymbol}`;
      break;
    case "morpho-vault":
      base = p.name ?? (p.address ? `Morpho vault ${maskAddress(p.address)}` : `Morpho ${p.assetSymbol} vault`);
      break;
    case "erc4626":
      base =
        p.protocolSlug && p.protocolSlug !== "erc4626"
          ? `${protocolLabel(p.protocolSlug)} ${p.shareSymbol ?? p.assetSymbol}`
          : (p.shareSymbol ??
            p.name ??
            (p.address ? `ERC-4626 vault ${maskAddress(p.address)}` : `ERC-4626 ${p.assetSymbol} vault`));
      break;
    case "erc20":
      base = p.assetSymbol;
      break;
  }
  return p.chainId === 1 ? base : `${base} (${chainLabel(p.chainId)})`;
}
