import type { ExposureAxis, ExposureAxisId, Fact, GraphEdge, GraphNode, Position, Snapshot } from "@lookthrough/schema";
import { createContext, useContext } from "react";

export type SnapshotIndex = {
  snapshot: Snapshot;
  node: (id: string) => GraphNode | undefined;
  edge: (id: string) => GraphEdge | undefined;
  fact: (id: string) => Fact | undefined;
  position: (id: string) => Position | undefined;
  positionByNode: (nodeId: string) => Position | undefined;
  axis: (id: ExposureAxisId) => ExposureAxis | undefined;
  outgoing: (nodeId: string) => GraphEdge[];
  incoming: (nodeId: string) => GraphEdge[];
  label: (id: string) => string;
};

export function buildIndex(snapshot: Snapshot): SnapshotIndex {
  const nodes = new Map(snapshot.graph.nodes.map((n) => [n.id, n]));
  const edges = new Map(snapshot.graph.edges.map((e) => [e.id, e]));
  const positions = new Map(snapshot.positions.map((p) => [p.id, p]));
  const positionsByNode = new Map(snapshot.positions.map((p) => [p.nodeId, p]));
  const axes = new Map(snapshot.exposure.map((a) => [a.axis, a]));
  const out = new Map<string, GraphEdge[]>();
  const inc = new Map<string, GraphEdge[]>();
  for (const e of snapshot.graph.edges) {
    if (!out.has(e.from)) out.set(e.from, []);
    if (!inc.has(e.to)) inc.set(e.to, []);
    out.get(e.from)?.push(e);
    inc.get(e.to)?.push(e);
  }
  return {
    snapshot,
    node: (id) => nodes.get(id),
    edge: (id) => edges.get(id),
    fact: (id) => snapshot.facts[id],
    position: (id) => positions.get(id),
    positionByNode: (id) => positionsByNode.get(id),
    axis: (id) => axes.get(id),
    outgoing: (id) => out.get(id) ?? [],
    incoming: (id) => inc.get(id) ?? [],
    label: (id) => nodes.get(id)?.label ?? id,
  };
}

export const SnapshotIndexContext = createContext<SnapshotIndex | null>(null);

export function useSnapshotIndex(): SnapshotIndex {
  const ctx = useContext(SnapshotIndexContext);
  if (!ctx) throw new Error("SnapshotIndexContext missing");
  return ctx;
}

export function useOptionalSnapshotIndex(): SnapshotIndex | null {
  return useContext(SnapshotIndexContext);
}

export const AXIS_LABELS: Record<ExposureAxisId, string> = {
  protocol: "Protocol",
  venue: "Venue",
  denomination: "Asset",
  chain: "Chain",
  collateral: "Collateral",
  issuer: "Issuer",
  oracle: "Oracle",
  curator: "Curator",
};

export const NODE_TYPE_LABELS: Record<GraphNode["type"], string> = {
  wallet: "Wallet",
  position: "Position",
  venue: "Venue",
  market: "Market",
  asset: "Asset",
  issuer: "Issuer",
  oracle: "Oracle",
  curator: "Curator",
  protocol: "Protocol",
  chain: "Chain",
  opaque: "Unknown backing",
};

export const PROTOCOL_LABELS: Record<Position["protocol"], string> = {
  "aave-v3": "Aave v3",
  "morpho-vault-v1": "Morpho vault v1",
  "morpho-vault-v2": "Morpho vault v2",
  erc4626: "ERC-4626",
  erc20: "ERC-20",
};

export const EDGE_LABELS: Record<GraphEdge["kind"], string> = {
  holds: "holds",
  deposits_into: "deposits into",
  allocates_to: "allocates to",
  backed_by: "backed by",
  denominated_in: "denominated in",
  collateralized_by: "collateralized by",
  priced_by: "priced by",
  issued_by: "issued by",
  curated_by: "curated by",
  runs_on: "runs on",
  lives_on: "lives on",
};
