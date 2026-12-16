import {
  type EdgeKind,
  EXPOSURE_AXES,
  type ExposureAxis,
  type ExposureAxisId,
  type ExposureRow,
  type FactId,
  type GraphEdge,
  type GraphNode,
  type NodeId,
  PARTITION_AXES,
  type Snapshot,
} from "@lookthrough/schema";
import { FactStore, round12 } from "./facts.ts";
import { cmp } from "./labels.ts";

/** Edges that form the allocation tree (C-01.1). `backed_by` is an allocation edge but not a tree edge. */
export const TREE_KINDS: ReadonlySet<EdgeKind> = new Set(["holds", "deposits_into", "allocates_to"]);
export const TREE_TYPES: ReadonlySet<string> = new Set(["wallet", "position", "venue", "market"]);
/** Maximum number of `backed_by` hops followed from any asset (§7 A1). */
export const MAX_BACKING_DEPTH = 4;

export const AXIS_EDGE: Record<Exclude<ExposureAxisId, "venue">, EdgeKind> = {
  protocol: "runs_on",
  denomination: "denominated_in",
  chain: "lives_on",
  collateral: "collateralized_by",
  issuer: "issued_by",
  oracle: "priced_by",
  curator: "curated_by",
};

/** Minimal edge view used by the look-through walk. */
export type LtEdge = { id: string; from: NodeId; to: NodeId; kind: EdgeKind; share: number | null; backEdge: boolean };

export type DepPath = { to: NodeId; kind: EdgeKind; mult: number; nodes: NodeId[] };

export type TreePath = { nodes: NodeId[]; usd: number };

export type Atom = { path: NodeId[]; node: NodeId; usd: number; estimate: boolean };

export type LookThrough = {
  treePaths: TreePath[];
  atoms: Atom[];
  depPaths: (start: NodeId) => DepPath[];
  /** union usd over all dependency paths into `target`; `kind` restricts the last edge */
  reachUsd: (target: NodeId, kind?: EdgeKind) => { usd: number; atomNodes: NodeId[]; estimate: boolean };
  /** union usd of dollars that depend on any of `targets` (each atom counted once, min(1, Σ multipliers)) */
  unionUsd: (targets: ReadonlySet<NodeId>, kind?: EdgeKind) => number;
};

/**
 * A1 look-through (C-01): atoms are the residuals of allocation-tree paths; every other node carries
 * Σ atom usd × min(1, Σ dependency-path multipliers from any node of the atom's tree path).
 */
export function lookThrough(
  nodes: readonly Pick<GraphNode, "id" | "type" | "flags">[],
  edges: readonly LtEdge[],
  treeUsd: ReadonlyMap<NodeId, number>,
): LookThrough {
  const pooled = new Set(nodes.filter((n) => n.flags.includes("pooled-estimate")).map((n) => n.id));
  const treeNodes = new Set(nodes.filter((n) => TREE_TYPES.has(n.type)).map((n) => n.id));
  const treeOut = new Map<NodeId, LtEdge[]>();
  const depOut = new Map<NodeId, LtEdge[]>();
  for (const e of edges) {
    // P-W1 idle edges (venue → denomination asset) are drawn for the map; their dollars stay a residual atom.
    if (TREE_KINDS.has(e.kind) && !treeNodes.has(e.to)) continue;
    const target = TREE_KINDS.has(e.kind) ? treeOut : depOut;
    if (!TREE_KINDS.has(e.kind) && e.backEdge) continue;
    const list = target.get(e.from) ?? [];
    list.push(e);
    target.set(e.from, list);
  }
  for (const list of [...treeOut.values(), ...depOut.values()]) list.sort((a, b) => cmp(a.id, b.id));

  const treePaths: TreePath[] = [];
  const atoms: Atom[] = [];
  const walk = (path: NodeId[], usd: number) => {
    const node = path[path.length - 1] as NodeId;
    treePaths.push({ nodes: path, usd });
    const out = treeOut.get(node) ?? [];
    const nodeUsd = treeUsd.get(node) ?? 0;
    let allocated = 0;
    for (const e of out) {
      const share = e.share ?? 0;
      allocated += nodeUsd * share;
      walk([...path, e.to], usd * share);
    }
    const residual = nodeUsd - allocated;
    if (nodeUsd > 0 && residual > 1e-9 * Math.max(1, nodeUsd)) {
      atoms.push({ path, node, usd: (usd * residual) / nodeUsd, estimate: path.some((id) => pooled.has(id)) });
    }
  };
  for (const n of nodes) if (n.type === "wallet") walk([n.id], treeUsd.get(n.id) ?? 0);

  const depCache = new Map<NodeId, DepPath[]>();
  const depPaths = (start: NodeId): DepPath[] => {
    const cached = depCache.get(start);
    if (cached) return cached;
    const out: DepPath[] = [];
    const dfs = (node: NodeId, trail: NodeId[], mult: number, backing: number) => {
      for (const e of depOut.get(node) ?? []) {
        if (trail.includes(e.to)) continue;
        const isBacking = e.kind === "backed_by";
        if (isBacking && backing >= MAX_BACKING_DEPTH) continue;
        const m = isBacking ? mult * (e.share ?? 0) : mult;
        const next = [...trail, e.to];
        out.push({ to: e.to, kind: e.kind, mult: m, nodes: next });
        dfs(e.to, next, m, backing + (isBacking ? 1 : 0));
      }
    };
    dfs(start, [start], 1, 0);
    depCache.set(start, out);
    return out;
  };

  const reachUsd = (target: NodeId, kind?: EdgeKind) => {
    let usd = 0;
    let estimate = false;
    const atomNodes: NodeId[] = [];
    for (const atom of atoms) {
      let sum = 0;
      for (const start of atom.path) {
        for (const p of depPaths(start)) if (p.to === target && (!kind || p.kind === kind)) sum += p.mult;
      }
      const reach = Math.min(1, sum);
      if (reach > 0) {
        usd += atom.usd * reach;
        estimate ||= atom.estimate;
        atomNodes.push(atom.node);
      }
    }
    return { usd, atomNodes: [...new Set(atomNodes)], estimate };
  };

  const unionUsd = (targets: ReadonlySet<NodeId>, kind?: EdgeKind) => {
    let usd = 0;
    for (const atom of atoms) {
      if (atom.path.some((id) => targets.has(id))) {
        usd += atom.usd;
        continue;
      }
      let sum = 0;
      for (const start of atom.path) {
        for (const p of depPaths(start)) if (targets.has(p.to) && (!kind || p.kind === kind)) sum += p.mult;
      }
      usd += atom.usd * Math.min(1, sum);
    }
    return usd;
  };

  return { treePaths, atoms, depPaths, reachUsd, unionUsd };
}

type PathRow = { nodeIds: NodeId[]; usd: number };

function topPaths(paths: PathRow[]): PathRow[] {
  return paths
    .map((p) => ({ nodeIds: p.nodeIds, usd: round12(p.usd) }))
    .sort(
      (a, b) => b.usd - a.usd || a.nodeIds.length - b.nodeIds.length || cmp(a.nodeIds.join("|"), b.nodeIds.join("|")),
    )
    .slice(0, 3);
}

export type ExposureContext = {
  lt: LookThrough;
  nodes: readonly Pick<GraphNode, "id" | "type">[];
  positions: readonly Pick<Snapshot["positions"][number], "nodeId" | "venueId" | "valueUsd">[];
  totalUsd: number;
  totalFact: FactId;
  /** tree node id → its usd FactId (inputs of derived exposure facts) */
  usdFact: (node: NodeId) => FactId | undefined;
  /** wallet that holds each position */
  walletOf: (positionNodeId: NodeId) => NodeId | undefined;
};

/** Exposure axes (A1, C-03) with their facts written into `store`. */
export function buildExposure(ctx: ExposureContext, store: FactStore): ExposureAxis[] {
  const { lt, totalUsd, totalFact } = ctx;
  const nodeType = new Map(ctx.nodes.map((n) => [n.id, n.type]));
  const out: ExposureAxis[] = [];

  for (const axis of EXPOSURE_AXES) {
    type Draft = {
      nodeId: NodeId;
      usd: number;
      inputs: FactId[];
      estimate: boolean;
      paths: PathRow[];
      formula: string;
    };
    const drafts: Draft[] = [];

    if (axis === "venue") {
      const byRow = new Map<NodeId, Draft>();
      for (const p of ctx.positions) {
        const rowId = p.venueId ?? p.nodeId;
        const value = p.valueUsd.v ?? 0;
        const wallet = ctx.walletOf(p.nodeId);
        const d = byRow.get(rowId) ?? {
          nodeId: rowId,
          usd: 0,
          inputs: [],
          estimate: false,
          paths: [],
          formula: "usd(venue or venue-less position)",
        };
        d.usd += value;
        d.inputs.push(p.valueUsd.f);
        if (wallet)
          d.paths.push({ nodeIds: p.venueId ? [wallet, p.nodeId, p.venueId] : [wallet, p.nodeId], usd: value });
        byRow.set(rowId, d);
      }
      drafts.push(...byRow.values());
    } else {
      const kind = AXIS_EDGE[axis];
      const targets = new Set<NodeId>();
      for (const atom of lt.atoms) {
        for (const start of atom.path) for (const p of lt.depPaths(start)) if (p.kind === kind) targets.add(p.to);
      }
      for (const target of targets) {
        if (!nodeType.has(target)) continue;
        const r = lt.reachUsd(target, kind);
        if (r.usd <= 0) continue;
        const paths: PathRow[] = [];
        for (const tp of lt.treePaths) {
          const start = tp.nodes[tp.nodes.length - 1] as NodeId;
          for (const dp of lt.depPaths(start)) {
            if (dp.to === target && dp.kind === kind) {
              paths.push({ nodeIds: [...tp.nodes, ...dp.nodes.slice(1)], usd: tp.usd * dp.mult });
            }
          }
        }
        drafts.push({
          nodeId: target,
          usd: r.usd,
          inputs: r.atomNodes.map((n) => ctx.usdFact(n)).filter((f): f is FactId => !!f),
          estimate: r.estimate,
          paths,
          formula: `look-through usd via ${kind}`,
        });
      }
    }

    for (const d of drafts) d.usd = round12(d.usd);
    drafts.sort((a, b) => b.usd - a.usd || cmp(a.nodeId, b.nodeId));
    const rows: ExposureRow[] = drafts
      .filter((d) => d.usd > 0)
      .map((d) => {
        const usd = store.derive(`exposure.${axis}.${d.nodeId}.usd`, d.usd, "usd", d.formula, d.inputs, {
          estimate: d.estimate,
        });
        const share = store.derive(
          `exposure.${axis}.${d.nodeId}.share`,
          totalUsd > 0 ? d.usd / totalUsd : null,
          "ratio",
          "usd / totals.valueUsd",
          [usd.f, totalFact],
        );
        return { nodeId: d.nodeId, usd, shareOfPortfolio: share, paths: topPaths(d.paths) };
      });

    const partition = (PARTITION_AXES as readonly string[]).includes(axis);
    const top = rows[0];
    const top1Share = store.derive(
      `exposure.${axis}.top1Share`,
      top ? (top.shareOfPortfolio.v ?? 0) : 0,
      "ratio",
      "max share",
      top ? [top.shareOfPortfolio.f] : [],
    );
    let nEff = null;
    if (partition) {
      const hhi = rows.reduce((acc, r) => acc + (r.shareOfPortfolio.v ?? 0) ** 2, 0);
      nEff = store.derive(
        `exposure.${axis}.nEff`,
        hhi > 0 ? 1 / hhi : null,
        "count",
        "1 / Σ share²",
        rows.map((r) => r.shareOfPortfolio.f),
      );
    }
    const covered =
      axis === "venue"
        ? rows.reduce((a, r) => a + (r.usd.v ?? 0), 0)
        : lt.unionUsd(new Set(rows.map((r) => r.nodeId)), AXIS_EDGE[axis]);
    const coverageShare = store.derive(
      `exposure.${axis}.coverageShare`,
      totalUsd > 0 ? Math.min(1, round12(covered) / totalUsd) : 0,
      "ratio",
      "coverageShare = usd depending on any row (union) ÷ totals.valueUsd",
      [...rows.map((r) => r.usd.f), totalFact],
    );
    out.push({ axis, partition, rows, nEff, top1Share, coverageShare });
  }
  return out;
}

export function edgesToLt(edges: readonly GraphEdge[]): LtEdge[] {
  return edges.map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    kind: e.kind,
    share: e.share?.v ?? null,
    backEdge: e.backEdge,
  }));
}

/**
 * §9.4 signature: exposure axes recomputed from a snapshot graph. Facts referenced by the returned
 * `Num`s follow the snapshot conventions (`exposure.{axis}.…`); their bodies are not returned.
 */
export function computeExposure(snapshot: Pick<Snapshot, "graph" | "positions" | "totals">): ExposureAxis[] {
  const { graph, positions, totals } = snapshot;
  const treeUsd = new Map<NodeId, number>();
  for (const n of graph.nodes) if (TREE_TYPES.has(n.type)) treeUsd.set(n.id, n.usd.v ?? 0);
  const lt = lookThrough(graph.nodes, edgesToLt(graph.edges), treeUsd);
  const usdFacts = new Map(graph.nodes.map((n) => [n.id, n.usd.f]));
  const walletOf = new Map<NodeId, NodeId>();
  for (const e of graph.edges) if (e.kind === "holds") walletOf.set(e.to, e.from);
  const store = new FactStore("1970-01-01T00:00:00Z", false);
  return buildExposure(
    {
      lt,
      nodes: graph.nodes,
      positions,
      totalUsd: totals.valueUsd.v ?? 0,
      totalFact: totals.valueUsd.f,
      usdFact: (n) => usdFacts.get(n),
      walletOf: (p) => walletOf.get(p),
    },
    store,
  );
}
