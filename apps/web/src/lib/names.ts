import type { GraphNode } from "@lookthrough/schema";

/** A display name split from any address the engine baked into a legacy label (§5.2, R-1 fallback). */
export type DisplayName = {
  name: string;
  /** short form for map labels and tight columns */
  short: string;
  /** true for assets without a registry record */
  unverified: boolean;
  /** address to show as a neutral chip next to a generic name */
  address: string | null;
};

const MASK = /0x[0-9a-f]{2,}…[0-9a-f]{2,}/i;
const HEX = /0x[0-9a-f]{40}/i;

const SHORT_NAMES: Record<string, string> = {
  "USD Coin": "USDC",
  "Tether USD": "USDT",
  "Wrapped Ether": "WETH",
  "Wrapped BTC": "WBTC",
  "Coinbase Wrapped BTC": "cbBTC",
  "Coinbase Wrapped BTC (Base)": "cbBTC",
  "Wrapped liquid staked Ether 2.0": "wstETH",
  "Lido Staked ETH": "stETH",
  "Savings USDS": "sUSDS",
  "Sky Dollar": "USDS",
  "USD Coin (Base)": "USDC",
  "Fluid USD Coin": "Fluid USDC",
};

function stripChainSuffix(s: string): string {
  return s.replace(/\s\((Ethereum|Base)\)$/, "");
}

/**
 * Turns engine labels into names: "weETH? (unregistered 0xcd5f…b7ee)" → "weETH" + unverified,
 * "Curator 0x3f32…1bba" → "Unknown curator" + address, "Unknown backing of X? (…)" → "X backing unknown".
 * Engine fields (R-1 `shortLabel`, `attrs.unverified`) win when present.
 */
export function displayName(node: GraphNode | undefined, fallback = "Unknown"): DisplayName {
  if (!node) return { name: fallback, short: fallback, unverified: false, address: null };
  const ext = node as GraphNode & { shortLabel?: string; attrs: GraphNode["attrs"] & { unverified?: boolean } };
  const raw = node.label;
  const address = node.address ?? raw.match(HEX)?.[0] ?? null;
  let name = raw;
  let unverified = ext.attrs.unverified === true;
  const unreg = raw.match(/^(?:Unknown backing of\s+)?(.*?)\?\s*\(unregistered[^)]*\)(.*)$/);
  if (unreg) {
    unverified = true;
    const sym = (unreg[1] ?? "").trim();
    name = raw.startsWith("Unknown backing of") ? `${sym} backing unknown` : `${sym}${unreg[2] ?? ""}`.trim();
  } else if (/^Curator\s+0x/i.test(raw)) {
    name = "Unknown curator";
  } else if (/^Oracle\s+0x/i.test(raw)) {
    name = "Unknown oracle";
  } else if (/^Unknown asset\s+0x/i.test(raw)) {
    name = "Unknown token";
    unverified = true;
  } else if (MASK.test(raw) && !/demo/i.test(raw)) {
    name =
      raw
        .replace(MASK, "")
        .replace(/\s{2,}/g, " ")
        .trim() || "Unknown";
  }
  name = stripChainSuffix(name);
  const pool = name.match(/^Aave v3 (\w+) pool · (.+?) collateral \(pro-rata\)$/);
  if (pool) name = `${pool[2]} (Aave ${pool[1]} pool)`;
  const short = ext.shortLabel ?? SHORT_NAMES[name] ?? (node.type === "asset" && node.symbol ? node.symbol : name);
  return {
    name,
    short: cleanShort(short),
    unverified,
    address: unverified || name.startsWith("Unknown") ? address : null,
  };
}

function cleanShort(s: string): string {
  return s.replace(/\?\s*\(unregistered[^)]*\)/, "").trim();
}

/** Plain text with legacy label fragments cleaned, for engine sentences shown as-is. */
export function cleanSentence(text: string): string {
  return text
    .replace(/(\S+)\?\s*\(unregistered\s+0x[0-9a-f]+…[0-9a-f]+\)/gi, "$1")
    .replace(/Curator\s+0x[0-9a-f]+…[0-9a-f]+/gi, "an unknown curator")
    .replace(/\s\((Ethereum|Base)\)/g, "");
}

/** Market labels for display: "wstETH / USDC (86%)" → "wstETH / USDC", pseudo-markets → collateral name. */
export function marketShort(label: string): string {
  const pool = label.match(/pool · (.+?)(\?\s*\(unregistered[^)]*\))? collateral/);
  if (pool) return pool[1] ?? label;
  return label.replace(/\s\(\d+(\.\d+)?%\)/, "").replace(/\s·\s.*$/, "");
}

/** Truncate by rule (§3.3.2 rule 7): middle ellipsis for pairs, end ellipsis keeping ≥ 6 characters. */
export function fitLabel(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const pair = text.split(" / ");
  if (pair.length === 2) {
    const [a, b] = pair as [string, string];
    const room = Math.max(3, Math.floor((maxChars - 3) / 2));
    return `${a.length > room ? `${a.slice(0, room - 1)}…` : a} / ${b.length > room ? `${b.slice(0, room - 1)}…` : b}`;
  }
  const keep = Math.max(6, maxChars - 1);
  return `${text.slice(0, keep).trimEnd()}…`;
}
