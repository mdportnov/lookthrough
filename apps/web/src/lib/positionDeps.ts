import type { ExposureAxisId, Position } from "@lookthrough/schema";
import type { SnapshotIndex } from "./snapshot-index.ts";

/**
 * Display-only: how one position's dollars spread over the rows of each "stands on" axis, used to light that
 * position up across the Overview bars (cross-highlight, §5.6). Follows allocation shares down the tree and
 * dependency links at full weight, the same reading the engine's look-through uses; never shown as a figure.
 */
export function positionAxisDollars(index: SnapshotIndex, p: Position): Map<ExposureAxisId, Map<string, number>> {
  const out = new Map<ExposureAxisId, Map<string, number>>();
  const add = (axis: ExposureAxisId, id: string, usd: number) => {
    if (usd <= 0) return;
    const m = out.get(axis) ?? new Map<string, number>();
    m.set(id, (m.get(id) ?? 0) + usd);
    out.set(axis, m);
  };
  const value = p.valueUsd.v ?? 0;
  if (value <= 0) return out;
  if (p.venueId) add("venue", p.venueId, value);
  const tree = new Map<string, number>();
  const walk = (id: string, usd: number, depth: number) => {
    if (depth > 6 || usd <= 0) return;
    tree.set(id, (tree.get(id) ?? 0) + usd);
    for (const e of index.outgoing(id)) {
      if (e.kind === "deposits_into" || e.kind === "allocates_to") {
        const to = index.node(e.to);
        if (to && (to.type === "venue" || to.type === "market")) walk(e.to, usd * (e.share?.v ?? 0), depth + 1);
      }
    }
  };
  walk(p.nodeId, value, 0);
  const issuers = new Map<string, number>();
  const assetDollars = new Map<string, number>();
  const addAsset = (id: string, usd: number, depth = 0) => {
    if (depth > 4 || usd <= 0) return;
    assetDollars.set(id, (assetDollars.get(id) ?? 0) + usd);
    for (const e of index.outgoing(id)) {
      if (e.kind === "backed_by") addAsset(e.to, usd * (e.share?.v ?? 1), depth + 1);
    }
  };
  addAsset(p.denomAssetId, value);
  for (const [id, usd] of tree) {
    for (const e of index.outgoing(id)) {
      if (e.kind === "collateralized_by") {
        add("collateral", e.to, usd);
        addAsset(e.to, usd);
      }
      if (e.kind === "priced_by") add("oracle", e.to, usd);
      if (e.kind === "curated_by") add("curator", e.to, usd);
    }
  }
  for (const [id, usd] of assetDollars) {
    for (const e of index.outgoing(id))
      if (e.kind === "issued_by") issuers.set(e.to, Math.max(issuers.get(e.to) ?? 0, 0) + usd);
  }
  for (const [id, usd] of issuers) add("issuer", id, Math.min(value, usd));
  return out;
}
