export const MINUS = "−";
export const THIN = " ";
export const EM_DASH = "—";

export type FigureFormat = "usd" | "usdCompact" | "pct" | "ratio" | "number" | "token" | "price" | "count";

const usdFull0 = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const usdFull2 = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

function withMinus(text: string): string {
  if (!/[1-9]/.test(text)) return text.replace("-", "");
  return text.replace(/^-/, MINUS).replace(/-\$/, `${MINUS}$`);
}

/** Smallest non-zero dollar amount printed as a number; anything below reads `<$0.01`, never `$0.00`. */
export const USD_MIN_SHOWN = 0.005;

/**
 * `$100,000`; values under $100 keep cents. Zero (and −0) is `$0`, never `−$0`; a non-zero amount that would
 * round to `$0.00` is `<$0.01` (with its sign).
 */
export function formatUsd(v: number): string {
  const abs = Math.abs(v);
  if (abs === 0 || Number.isNaN(v)) return "$0";
  const sign = v < 0 ? MINUS : "";
  if (abs < USD_MIN_SHOWN) return `${sign}<$0.01`;
  if (abs >= 100) {
    const whole = Math.round(abs);
    return `${sign}${usdFull0.format(whole)}`;
  }
  return `${sign}${usdFull2.format(abs)}`;
}

/** Whole dollars, for figures in motion (a rolling counter never flashes cents). `$0` for anything under 50¢. */
export function formatUsdWhole(v: number): string {
  const whole = Math.round(Math.abs(v));
  if (whole === 0) return "$0";
  return `${v < 0 ? MINUS : ""}${usdFull0.format(whole)}`;
}

function sig3(n: number): string {
  if (n >= 100) return n.toFixed(0);
  if (n >= 10) return trimZeros(n.toFixed(1));
  return trimZeros(n.toFixed(2));
}

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

/** `$5.54k`, `$1.2M`, `$3B`: three significant digits, lowercase k. */
export function formatUsdCompact(v: number): string {
  const sign = v < 0 ? MINUS : "";
  const abs = Math.abs(v);
  if (abs < 1000) return sign + formatUsd(abs);
  const units: [number, string][] = [
    [1e3, "k"],
    [1e6, "M"],
    [1e9, "B"],
    [1e12, "T"],
  ];
  let i = units.length - 1;
  while (i > 0 && abs < (units[i] as [number, string])[0]) i--;
  let [size, suffix] = units[i] as [number, string];
  if (abs / size >= 999.5 && i < units.length - 1) [size, suffix] = units[i + 1] as [number, string];
  return `${sign}$${sig3(abs / size)}${suffix}`;
}

/**
 * 0.124 → `12.4%`; below 1% two decimals; tiny non-zero values → `<0.01%`. A share just under 100% that would
 * round up prints `>99.9%`, never `100.0%`, so "all of it" is only ever claimed for exactly 100%.
 */
export function formatPct(ratio: number): string {
  const pct = ratio * 100;
  const abs = Math.abs(pct);
  const sign = pct < 0 ? MINUS : "";
  if (abs === 0 || Number.isNaN(abs)) return "0%";
  if (abs < 0.01) return `${sign}<0.01%`;
  if (abs < 1) return `${sign}${abs.toFixed(2)}%`;
  if (abs < 100 && abs >= 99.95) return `${sign}>99.9%`;
  if (Math.abs(abs - Math.round(abs)) < 1e-9 && abs >= 10) return `${sign}${Math.round(abs)}%`;
  return `${sign}${abs.toFixed(1)}%`;
}

const plain = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const tokenFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

export function formatNumber(v: number): string {
  return withMinus(plain.format(v));
}

/** Up to four decimals; a non-zero balance below 0.0001 reads `<0.0001`, never `0`. */
export function formatToken(v: number): string {
  if (v !== 0 && Math.abs(v) < 0.00005) return `${v < 0 ? MINUS : ""}<0.0001`;
  return withMinus(tokenFmt.format(v === 0 ? 0 : v));
}

export function formatPrice(v: number): string {
  return withMinus(new Intl.NumberFormat("en-US", { maximumFractionDigits: 6, minimumFractionDigits: 3 }).format(v));
}

export function formatValue(v: number, format: FigureFormat): string {
  switch (format) {
    case "usd":
      return formatUsd(v);
    case "usdCompact":
      return formatUsdCompact(v);
    case "pct":
    case "ratio":
      return formatPct(v);
    case "token":
      return formatToken(v);
    case "price":
      return formatPrice(v);
    case "count":
      return Math.round(v).toLocaleString("en-US");
    default:
      return formatNumber(v);
  }
}

/** `$5,536 – $8,000` with thin spaces around an en dash. */
export function formatRange(low: number, high: number, format: FigureFormat = "usd"): string {
  return `${formatValue(low, format)}${THIN}–${THIN}${formatValue(high, format)}`;
}

export function shortAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function formatBlock(block: number): string {
  return block.toLocaleString("en-US");
}

/** Relative time between two instants, e.g. `9d ago`, `in 3d`. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const diff = new Date(iso).getTime() - now.getTime();
  if (Number.isNaN(diff)) return EM_DASH;
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  let text: string;
  if (abs < minute) text = "now";
  else if (abs < hour) text = `${Math.round(abs / minute)}m`;
  else if (abs < day) text = `${Math.round(abs / hour)}h`;
  else text = `${Math.round(abs / day)}d`;
  if (text === "now") return "just now";
  return diff < 0 ? `${text} ago` : `in ${text}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return EM_DASH;
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
}

export const CHAIN_NAMES: Record<number, string> = { 1: "Ethereum", 8453: "Base", 42161: "Arbitrum" };

export function explorerAddressUrl(chainId: number, address: string): string {
  const host = chainId === 8453 ? "https://basescan.org" : "https://etherscan.io";
  return `${host}/address/${address}`;
}

export function explorerBlockUrl(chainId: number, block: number): string {
  const host = chainId === 8453 ? "https://basescan.org" : "https://etherscan.io";
  return `${host}/block/${block}`;
}

/** Shortens every long hex run (addresses, market ids) inside an identifier. */
export function shortIds(text: string): string {
  return text.replace(/0x([0-9a-f]{4})[0-9a-f]{32,}([0-9a-f]{4})/gi, "0x$1\u2026$2");
}
