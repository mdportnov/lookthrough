import type { ExposureAxis, GraphEdge, GraphNode, Snapshot } from "@lookthrough/schema";
import { type SankeyLink, type SankeyNode, sankey } from "d3-sankey";

export type MapNodeExtra = { id: string; node: GraphNode; col: number };
export type MapLinkExtra = {
  id: string;
  edge: GraphEdge;
  /** venue → denomination asset edge with role idle (unallocated part of the venue, P-W1) */
  idle: boolean;
};

export type MapNode = SankeyNode<MapNodeExtra, MapLinkExtra>;
export type MapLink = SankeyLink<MapNodeExtra, MapLinkExtra>;

export type MapArc = {
  id: string;
  edge: GraphEdge;
  from: string;
  to: string;
  /** true for engine-marked back edges; false for same/backward-column backing drawn outside the layout */
  back: boolean;
};

export type MapModel = {
  nodes: MapNode[];
  links: MapLink[];
  arcs: MapArc[];
  columns: number[];
  width: number;
  height: number;
};

export const COLUMN_TITLES: Record<number, string> = {
  0: "Wallet",
  1: "Positions",
  2: "Venues",
  3: "Markets",
  4: "Assets",
  5: "Backing",
  6: "Backing, level 2",
  7: "Backing, level 3",
};

type LinkInput = { source: string; target: string; value: number } & MapLinkExtra;

/** Which graph edges become sankey ribbons and which become arcs drawn outside the layout. Widths are edge usd. */
export function selectLayoutEdges(snapshot: Snapshot): { links: LinkInput[]; arcs: MapArc[]; nodeIds: Set<string> } {
  const nodes = new Map(snapshot.graph.nodes.map((n) => [n.id, n]));
  const columnNode = (id: string) => {
    const n = nodes.get(id);
    return n && n.depth >= 0 ? n : undefined;
  };
  const links: LinkInput[] = [];
  const arcs: MapArc[] = [];

  for (const e of snapshot.graph.edges) {
    const from = columnNode(e.from);
    const to = columnNode(e.to);
    if (!from || !to) continue;
    const value = e.usd.v ?? 0;
    // Positions without a venue (ERC-20) flow straight into their denomination asset (explicit edge, full usd).
    const directHolding = e.kind === "denominated_in" && from.type === "position";
    const isLayoutKind = e.mode === "allocation" || e.kind === "collateralized_by" || directHolding;
    if (!isLayoutKind) continue;
    if (e.backEdge || to.depth <= from.depth) {
      arcs.push({ id: e.id, edge: e, from: e.from, to: e.to, back: e.backEdge });
      continue;
    }
    if (value <= 0) continue;
    // P-W1: the venue's idle / unallocated share is an explicit allocates_to edge into its denomination asset.
    const idle = e.kind === "allocates_to" && e.attrs.role === "idle" && to.type === "asset";
    links.push({ source: e.from, target: e.to, value, id: e.id, edge: e, idle });
  }

  const nodeIds = new Set<string>();
  for (const l of links) {
    nodeIds.add(l.source);
    nodeIds.add(l.target);
  }
  for (const a of arcs) {
    nodeIds.add(a.from);
    nodeIds.add(a.to);
  }
  return { links, arcs, nodeIds };
}

export function buildMapModel(
  snapshot: Snapshot,
  size: { width: number; height: number; padRight?: number; padTop?: number; padBottom?: number },
  /** node id → group rank (axis row index); columns are sorted by group first so an axis regroups the map */
  groupBy?: ReadonlyMap<string, number> | null,
): MapModel {
  const { links, arcs, nodeIds } = selectLayoutEdges(snapshot);
  const graphNodes = snapshot.graph.nodes.filter((n) => nodeIds.has(n.id) && n.depth >= 0);
  const cols = [...new Set(graphNodes.map((n) => n.depth))].sort((a, b) => a - b);
  const colIndex = new Map(cols.map((c, i) => [c, i]));
  const order = new Map(snapshot.graph.nodes.map((n, i) => [n.id, i]));

  const layout = sankey<MapNodeExtra, MapLinkExtra>()
    .nodeId((d) => d.id)
    .nodeAlign((d) => (d as MapNode).col)
    .nodeWidth(8)
    .nodePadding(Math.max(10, Math.min(22, size.height / 34)))
    .nodeSort((a, b) => {
      if (a.node.type === "opaque" && b.node.type !== "opaque") return 1;
      if (b.node.type === "opaque" && a.node.type !== "opaque") return -1;
      if (groupBy) {
        const g = (groupBy.get(a.id) ?? 99) - (groupBy.get(b.id) ?? 99);
        if (g !== 0) return g;
      }
      return (b.node.usd.v ?? 0) - (a.node.usd.v ?? 0) || (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
    })
    .extent([
      [1, size.padTop ?? 28],
      [Math.max(200, size.width - (size.padRight ?? 180)), size.height - (size.padBottom ?? 8)],
    ]);

  const graph = layout({
    nodes: graphNodes.map((n) => ({ id: n.id, node: n, col: colIndex.get(n.depth) ?? 0 })),
    links: links.map((l) => ({ ...l })),
  });

  return {
    nodes: graph.nodes,
    links: graph.links,
    arcs,
    columns: cols,
    width: size.width,
    height: size.height,
  };
}

/** Link ids touched by an exposure row's paths (consecutive node pairs). */
export function linksForPaths(paths: { nodeIds: string[] }[], links: MapLink[]): Set<string> {
  const byPair = new Map<string, string>();
  for (const l of links) byPair.set(`${nodeOf(l.source)}>${nodeOf(l.target)}`, l.id);
  const out = new Set<string>();
  for (const p of paths) {
    for (let i = 0; i < p.nodeIds.length - 1; i++) {
      const id = byPair.get(`${p.nodeIds[i]}>${p.nodeIds[i + 1]}`);
      if (id) out.add(id);
    }
  }
  return out;
}

export function nodeOf(end: string | number | MapNode): string {
  return typeof end === "object" ? end.id : String(end);
}

/** All links upstream and downstream of a node in the layout (the node's flow-through). */
export function connectedLinks(nodeId: string, links: MapLink[]): { links: Set<string>; nodes: Set<string> } {
  const outBy = new Map<string, MapLink[]>();
  const inBy = new Map<string, MapLink[]>();
  for (const l of links) {
    const s = nodeOf(l.source);
    const t = nodeOf(l.target);
    if (!outBy.has(s)) outBy.set(s, []);
    if (!inBy.has(t)) inBy.set(t, []);
    outBy.get(s)?.push(l);
    inBy.get(t)?.push(l);
  }
  const linkSet = new Set<string>();
  const nodeSet = new Set<string>([nodeId]);
  const walk = (start: string, dir: "up" | "down") => {
    const stack = [start];
    const seen = new Set<string>();
    while (stack.length) {
      const cur = stack.pop() as string;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const next = dir === "down" ? (outBy.get(cur) ?? []) : (inBy.get(cur) ?? []);
      for (const l of next) {
        linkSet.add(l.id);
        const other = dir === "down" ? nodeOf(l.target) : nodeOf(l.source);
        nodeSet.add(other);
        stack.push(other);
      }
    }
  };
  walk(nodeId, "down");
  walk(nodeId, "up");
  return { links: linkSet, nodes: nodeSet };
}

/** Colour each link by the highest-ranked axis row whose paths cross it. */
export function axisLinkColors(axis: ExposureAxis | undefined, links: MapLink[]): Map<string, number> {
  const colors = new Map<string, number>();
  if (!axis) return colors;
  axis.rows.forEach((row, i) => {
    const cat = Math.min(i, 7);
    for (const id of linksForPaths(row.paths, links)) if (!colors.has(id)) colors.set(id, cat);
  });
  return colors;
}

/** Horizontal ribbon path between two points; reversed when the wave travels right-to-left. */
export function ribbonPath(x0: number, y0: number, x1: number, y1: number, reverse = false): string {
  const xm = (x0 + x1) / 2;
  return reverse
    ? `M${x1},${y1}C${xm},${y1} ${xm},${y0} ${x0},${y0}`
    : `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}`;
}

export function linkEnds(l: MapLink): { x0: number; y0: number; x1: number; y1: number } {
  const s = l.source as MapNode;
  const t = l.target as MapNode;
  return { x0: s.x1 ?? 0, y0: l.y0 ?? 0, x1: t.x0 ?? 0, y1: l.y1 ?? 0 };
}

/**
 * Group of every laid-out node under an axis: the row itself keeps its index; any other node takes the
 * colour of its widest coloured ribbon. Used to re-sort columns when the axis changes (display only).
 */
export function axisNodeGroups(
  linkColors: ReadonlyMap<string, number>,
  links: MapLink[],
  rowNodes: ReadonlyMap<string, number>,
): Map<string, number> {
  const best = new Map<string, { cat: number; value: number }>();
  for (const l of links) {
    const cat = linkColors.get(l.id);
    if (cat === undefined) continue;
    for (const id of [nodeOf(l.source), nodeOf(l.target)]) {
      const prev = best.get(id);
      if (!prev || l.value > prev.value || (l.value === prev.value && cat < prev.cat)) {
        best.set(id, { cat, value: l.value });
      }
    }
  }
  const out = new Map([...best].map(([id, b]) => [id, b.cat] as const));
  for (const [id, cat] of rowNodes) out.set(id, cat);
  return out;
}

/**
 * Carry each axis colour through every column (spec §7.2: the look-through). A ribbon no axis path crosses
 * takes the dominant colour (by dollars) of the coloured ribbons flowing into its source node; a second,
 * upstream pass fills ribbons whose target only has coloured ribbons leaving it. Inherited ribbons are
 * returned separately so they can be drawn at reduced alpha.
 */
export function propagateLinkColors(
  colors: ReadonlyMap<string, number>,
  links: MapLink[],
): { colors: Map<string, number>; inherited: Set<string> } {
  const out = new Map(colors);
  const inherited = new Set<string>();
  const col = (end: string | number | MapNode) => (typeof end === "object" ? end.col : 0);
  const sorted = [...links].sort((a, b) => col(a.source) - col(b.source));
  const dominant = (list: MapLink[]): number | undefined => {
    const w = new Map<number, number>();
    for (const l of list) {
      const c = out.get(l.id);
      if (c !== undefined) w.set(c, (w.get(c) ?? 0) + l.value);
    }
    let best: number | undefined;
    let bestW = -1;
    for (const [c, v] of w) {
      if (v > bestW || (v === bestW && best !== undefined && c < best)) {
        best = c;
        bestW = v;
      }
    }
    return best;
  };
  const inBy = new Map<string, MapLink[]>();
  const outBy = new Map<string, MapLink[]>();
  for (const l of links) {
    const t = nodeOf(l.target);
    const s = nodeOf(l.source);
    inBy.set(t, [...(inBy.get(t) ?? []), l]);
    outBy.set(s, [...(outBy.get(s) ?? []), l]);
  }
  for (const l of sorted) {
    if (out.has(l.id)) continue;
    const c = dominant(inBy.get(nodeOf(l.source)) ?? []);
    if (c !== undefined) {
      out.set(l.id, c);
      inherited.add(l.id);
    }
  }
  for (const l of sorted.reverse()) {
    if (out.has(l.id)) continue;
    const c = dominant(outBy.get(nodeOf(l.target)) ?? []);
    if (c !== undefined) {
      out.set(l.id, c);
      inherited.add(l.id);
    }
  }
  return { colors: out, inherited };
}
