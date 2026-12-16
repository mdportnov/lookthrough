import type { Confidence, ExposureRow } from "@lookthrough/schema";
import type { SnapshotIndex } from "./snapshot-index.ts";

const UPSTREAM = new Set(["wallet", "position", "venue"]);
const DIRECT_EDGES = new Set(["holds", "deposits_into"]);

/**
 * Confidence to show for a figure. The engine marks a look-through total `estimate` as soon as any pooled
 * composition sits anywhere below it, even when the dollars themselves are a plain sum of exact position
 * values (Ethereum = 30k + 25k + 20k + …). "≈" belongs to the estimate, not to sums of exact numbers, so:
 *
 * - a wallet, position or venue node is `exact` when its value equals the sum of its incoming holds /
 *   deposits_into edges and every one of those is exact;
 * - an exposure row is `exact` when each of its paths reaches the row node straight from wallet → position
 *   (→ venue) and every position on the way has an exact value.
 *
 * Anything else keeps the engine's confidence. Only ever upgrades `estimate` to `exact`, never the reverse.
 */
export function nodeConfidence(index: SnapshotIndex, nodeId: string): Confidence | undefined {
  const node = index.node(nodeId);
  if (!node) return undefined;
  const own = index.fact(node.usd.f)?.confidence;
  if (own !== "estimate" || !UPSTREAM.has(node.type)) return own;
  if (node.type === "wallet") {
    const positions = index.snapshot.positions;
    return positions.length > 0 && positions.every((p) => index.fact(p.valueUsd.f)?.confidence === "exact")
      ? "exact"
      : own;
  }
  const incoming = index.incoming(nodeId).filter((e) => DIRECT_EDGES.has(e.kind));
  if (incoming.length === 0) return own;
  const allExact = incoming.every((e) => index.fact(e.usd.f)?.confidence === "exact");
  const sum = incoming.reduce((s, e) => s + (e.usd.v ?? 0), 0);
  return allExact && Math.abs(sum - (node.usd.v ?? Number.NaN)) < 0.5 ? "exact" : own;
}

export function rowConfidence(index: SnapshotIndex, row: ExposureRow): Confidence | undefined {
  const own = index.fact(row.usd.f)?.confidence;
  if (own !== "estimate" || row.paths.length === 0) return own;
  const exact = row.paths.every((path) => {
    const upstream = path.nodeIds.slice(0, -1);
    if (!upstream.every((id) => UPSTREAM.has(index.node(id)?.type ?? ""))) return false;
    const positions = upstream.filter((id) => index.node(id)?.type === "position");
    return (
      positions.length > 0 &&
      positions.every((id) => {
        const p = index.positionByNode(id);
        return p !== undefined && index.fact(p.valueUsd.f)?.confidence === "exact";
      })
    );
  });
  return exact ? "exact" : own;
}
