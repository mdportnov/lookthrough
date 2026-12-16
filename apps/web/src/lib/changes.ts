import type {
  DiffExposureRow,
  ExposureAxisId,
  FutureView,
  PendingRef,
  Position,
  SnapshotDiff,
} from "@lookthrough/schema";
import { formatPct, formatUsd, MINUS } from "./format.ts";

/** `+$42`, `−$3`, `$0` — every dollar change on the Changes screen. Amounts under half a cent read `$0`. */
export function signedUsd(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "—";
  if (Math.abs(v) < 0.005) return "$0";
  return v > 0 ? `+${formatUsd(v)}` : formatUsd(v);
}

/** `+1.3 pp`, `−0.4 pp` */
export function signedPp(share: number): string {
  const pp = share * 100;
  const abs = Math.abs(pp);
  const text = abs >= 10 ? abs.toFixed(0) : abs >= 1 ? abs.toFixed(1) : abs.toFixed(2);
  if (Number(text) === 0) return "0 pp";
  return `${pp > 0 ? "+" : MINUS}${text} pp`;
}

export type Breakdown = { key: "yield" | "price" | "flows" | "unsplit"; label: string; usd: number }[];

/** Yield, price and flows, plus what could not be split, summing exactly to ΔV (spec §5.3). */
export function breakdown(diff: SnapshotDiff): Breakdown {
  const v = diff.totals.value;
  return [
    { key: "yield" as const, label: "Yield", usd: v.yieldUsd ?? 0 },
    { key: "price" as const, label: "Price", usd: v.priceUsd ?? 0 },
    { key: "flows" as const, label: "Deposits and withdrawals", usd: v.flowUsd ?? 0 },
    { key: "unsplit" as const, label: "Not split", usd: diff.totals.unattributedUsd },
  ].filter((r) => r.key !== "unsplit" || Math.abs(r.usd) >= 0.005);
}

/** "+$16 since 30 Nov, 12:00 UTC: +$12 yield, $0 price, no deposits or withdrawals." */
export function sinceSentence(diff: SnapshotDiff, when: string): string {
  const v = diff.totals.value;
  const delta = v.deltaUsd;
  if (delta === null) return `Since ${when} the total could not be compared: a position had no price in one snapshot.`;
  const parts: string[] = [];
  if (v.yieldUsd !== null) parts.push(`${signedUsd(v.yieldUsd)} yield`);
  if (v.priceUsd !== null) parts.push(`${signedUsd(v.priceUsd)} price`);
  if (v.flowUsd !== null)
    parts.push(
      Math.abs(v.flowUsd) < 0.005 ? "no deposits or withdrawals" : `${signedUsd(v.flowUsd)} deposits and withdrawals`,
    );
  if (Math.abs(diff.totals.unattributedUsd) >= 0.005) parts.push(`${signedUsd(diff.totals.unattributedUsd)} not split`);
  return `${signedUsd(delta)} since ${when}${parts.length ? `: ${parts.join(", ")}` : ""}.`;
}

export const AXIS_NOUN: Record<ExposureAxisId, string> = {
  protocol: "protocol",
  venue: "venue",
  denomination: "asset",
  chain: "chain",
  collateral: "collateral",
  issuer: "issuer",
  oracle: "oracle",
  curator: "curator",
};

/** One line per exposure row: "Exposure to sUSDS +$410 (+1.3 pp)". */
export function exposureLine(r: DiffExposureRow): string {
  if (r.change === "added") return `New exposure to ${r.label}: ${formatUsd(r.toUsd ?? 0)}`;
  if (r.change === "removed") return `No more exposure to ${r.label} (was ${formatUsd(r.fromUsd ?? 0)})`;
  return `Exposure to ${r.label} ${signedUsd(r.deltaUsd)} (${signedPp(r.deltaShare)})`;
}

export type FutureRow = {
  axis: ExposureAxisId;
  nodeId: string;
  label: string;
  nowUsd: number;
  exactUsd: number;
  upToUsd: number;
  nowShare: number | null;
  upToShare: number | null;
};

/** Rows that a scheduled change moves: now, exact (diffV) and at most (diffHigh). */
export function futureRows(view: FutureView): FutureRow[] {
  const key = (r: DiffExposureRow) => `${r.axis}|${r.nodeId}`;
  const exact = new Map(view.diffV.exposure.map((r) => [key(r), r]));
  const high = new Map(view.diffHigh.exposure.map((r) => [key(r), r]));
  const keys = [...new Set([...high.keys(), ...exact.keys()])];
  return keys
    .map((k) => {
      const h = high.get(k);
      const e = exact.get(k);
      const any = (h ?? e) as DiffExposureRow;
      const now = any.fromUsd ?? 0;
      return {
        axis: any.axis,
        nodeId: any.nodeId,
        label: any.label,
        nowUsd: now,
        exactUsd: e ? (e.toUsd ?? 0) : now,
        upToUsd: h ? (h.toUsd ?? 0) : e ? (e.toUsd ?? 0) : now,
        nowShare: any.fromShare,
        upToShare: h ? h.toShare : (e?.toShare ?? null),
      };
    })
    .sort(
      (a, b) => Math.abs(b.upToUsd - b.nowUsd) - Math.abs(a.upToUsd - a.nowUsd) || a.nodeId.localeCompare(b.nodeId),
    );
}

/** "in 3 days" from the snapshot. */
export function inDays(executableAt: string | null, asOf: string): string {
  if (!executableAt) return "no date";
  const d = (new Date(executableAt).getTime() - new Date(asOf).getTime()) / 86_400_000;
  if (d <= 0) return "executable now";
  const n = Math.round(d);
  if (n === 0) return "within a day";
  return `in ${n} day${n === 1 ? "" : "s"}`;
}

/**
 * The effect of one pending change on the user's exposure to the market's collateral, from the future diffs:
 * "Your exposure to yUSD-demo can become up to $15,000 (now $8,000)." (raised cap: a bound) or "becomes $N"
 * (exact effects). null when the change moves nothing the user holds.
 */
export function pendingEffect(
  ref: Pick<PendingRef, "f">,
  view: FutureView,
  collateralOf: (f: string) => { nodeId: string; label: string } | null,
  executableAt: string | null,
): string | null {
  const c = collateralOf(ref.f);
  if (!c) return null;
  const rows = futureRows(view).filter((r) => r.axis === "collateral" && r.nodeId === c.nodeId);
  const r = rows[0];
  if (!r) return null;
  const days = inDays(executableAt, view.now.asOf);
  const when = days.startsWith("in ") ? `${days[0]?.toUpperCase()}${days.slice(1)} your` : "Your";
  if (Math.abs(r.exactUsd - r.nowUsd) >= 0.5)
    return `${when} exposure to ${r.label} becomes ${formatUsd(r.exactUsd)} (now ${formatUsd(r.nowUsd)}).`;
  if (Math.abs(r.upToUsd - r.nowUsd) >= 0.5)
    return `${when} exposure to ${r.label} can become up to ${formatUsd(r.upToUsd)} (now ${formatUsd(r.nowUsd)}).`;
  return null;
}

/** Map a pending fact id to the collateral of its market, through the position's composition. */
export function collateralLookup(
  positions: Position[],
  label: (id: string) => string,
): (f: string) => { nodeId: string; label: string } | null {
  return (f) => {
    for (const p of positions) {
      const c = p.pending.find((x) => x.f === f);
      if (!c) continue;
      const marketId =
        c.marketId ??
        (c.effect && "market" in c.effect && typeof c.effect.market === "string" ? c.effect.market : null);
      const row = p.composition.find((r) => r.marketId === marketId);
      if (row?.collateralAssetId) return { nodeId: row.collateralAssetId, label: label(row.collateralAssetId) };
    }
    return null;
  };
}

export { formatPct };
