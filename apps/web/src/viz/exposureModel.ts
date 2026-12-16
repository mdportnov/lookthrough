import type { ExposureAxis, GraphNode, Snapshot } from "@lookthrough/schema";
import { displayName } from "../lib/names.ts";

/**
 * Display model of the Exposure Map (§3.3.2). Pure: it only sums, orders and groups display values from the
 * snapshot; every dollar on screen is still a sum of engine edge values.
 */

export type DCol = 0 | 1 | 2 | 3 | 4 | 5;
export const COLUMN_NAMES: Record<DCol, string> = {
  0: "Positions",
  1: "Venues",
  2: "Markets",
  3: "Collateral & held",
  4: "Backed by",
  5: "Then by",
};

export type DKind =
  | "position"
  | "venue"
  | "merged"
  | "market"
  | "group"
  | "asset"
  | "backing"
  | "unmapped"
  | "idle"
  | "others";

export type DNode = {
  id: string;
  col: DCol;
  kind: DKind;
  name: string;
  short: string;
  sub: string | null;
  usd: number;
  /** graph node ids this display node stands for (1 for plain nodes, members for groups and "others") */
  members: string[];
  estimate: boolean;
  unknownBacking: boolean;
  pinned: boolean;
  /** severity-relevant flags on the underlying node */
  flags: string[];
  graphId: string | null;
  /** "via USDS" for backing ribbons that skip hops */
  via?: string;
};

export type DLink = {
  id: string;
  source: string;
  target: string;
  usd: number;
  estimate: boolean;
  /** drawn at the 2 px floor because it is under 0.5% of the portfolio */
  thin: boolean;
  via: string | null;
  /** market or pool the ribbon passes when the Markets column is folded */
  through: string | null;
};

export type ExposureModel = {
  nodes: DNode[];
  links: DLink[];
  columns: DCol[];
  total: number;
  /** positions left out of the diagram (dust, unpriced, failed) */
  notDrawn: { id: string; label: string; reason: string }[];
  /** true when the automatic table rule (Rule 10) says the diagram would not be legible */
  tooDense: boolean;
  onlyDirect: boolean;
};

export type ModelOptions = {
  /** 5 columns at ≥ 1280, 4 (Markets folded) at 900–1279 */
  columns: 4 | 5;
  /** diagram height in px, sets the per-column row budget */
  height: number;
  focus?: string | null;
  pinned?: string[];
  showEmpty?: boolean;
  /** "full" (§3.3.1 Detail): nothing folds into "others", backing hops are drawn as their own columns */
  detail?: "summary" | "full";
};

const PIN_FLAGS = new Set(["loop", "fixed-oracle", "paused", "pending-change", "source-error"]);
const MIN_SHARE = 0.005;
const DUST = 1;

export function rowBudget(height: number): number {
  return Math.max(6, Math.min(12, Math.floor((height - 48) / 44)));
}

type Graph = Snapshot["graph"];

function isUnknownBackingTarget(n: GraphNode | undefined): boolean {
  return !!n && n.type === "opaque" && /^unknown backing/i.test(n.label);
}

function poolKey(n: GraphNode, venue: GraphNode | undefined): string {
  const pool = (n.attrs as Record<string, unknown>).poolId;
  if (typeof pool === "string" && pool) return `group:${pool}`;
  const protocol = typeof n.attrs.protocol === "string" ? n.attrs.protocol : (venue?.attrs.protocol ?? "pool");
  return `group:${String(protocol)}:${n.chainId ?? venue?.chainId ?? 0}`;
}

type PoolGroup = NonNullable<Graph["groups"]>[number];

/** "Aave v3 shared pool collateral (Ethereum)" → name without the chain, short without "collateral". */
function groupNames(group: PoolGroup | undefined, protocol: string): { name: string; short: string } {
  const name = group
    ? group.label.replace(/\s\((Ethereum|Base)\)$/, "")
    : `${protocolName(protocol)} shared pool collateral`;
  return { name, short: name.replace(/\s+collateral$/, "") };
}

function isMinor(n: GraphNode | undefined): boolean {
  return (n?.attrs as Record<string, unknown> | undefined)?.minor === true;
}

function protocolName(p: string): string {
  return p.startsWith("aave") ? "Aave" : p.startsWith("morpho") ? "Morpho" : p;
}

/** The full (unfolded) display graph. */
function baseGraph(snapshot: Snapshot, opts: ModelOptions) {
  const g: Graph = snapshot.graph;
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const out = new Map<string, Graph["edges"]>();
  for (const e of g.edges) out.set(e.from, [...(out.get(e.from) ?? []), e]);
  const nodes = new Map<string, DNode>();
  const links = new Map<string, DLink>();
  const total = snapshot.totals.valueUsd.v ?? 0;
  const notDrawn: ExposureModel["notDrawn"] = [];
  const full = opts.detail === "full";
  const groups = new Map((g.groups ?? []).map((x) => [`group:${x.id}`, x]));

  const addNode = (n: Omit<DNode, "usd" | "pinned"> & { usd?: number }) => {
    const cur = nodes.get(n.id);
    if (cur) return cur;
    const node: DNode = { usd: 0, pinned: false, ...n };
    nodes.set(n.id, node);
    return node;
  };
  const addLink = (source: string, target: string, usd: number, extra: Partial<DLink> = {}) => {
    if (!(usd > 0)) return;
    const id = `${source}>${target}`;
    const cur = links.get(id);
    if (cur) {
      cur.usd += usd;
      cur.estimate ||= !!extra.estimate;
      return;
    }
    links.set(id, { id, source, target, usd, estimate: false, thin: false, via: null, through: null, ...extra });
  };
  const graphNode = (n: GraphNode, col: DCol, kind: DKind, sub: string | null = null): DNode => {
    const d = displayName(n);
    return addNode({
      id: n.id,
      col,
      kind,
      name: d.name,
      short: d.short,
      sub: sub ?? (d.unverified ? "unverified" : null),
      members: [n.id],
      estimate: n.flags.includes("pooled-estimate"),
      unknownBacking: n.flags.includes("unknown-backing") || n.type === "opaque",
      flags: n.flags,
      graphId: n.id,
    });
  };

  /** asset → backed-by terminal (Rule 4) */
  const terminals = (assetId: string): { id: string; share: number; via: string[] }[] => {
    const res: { id: string; share: number; via: string[] }[] = [];
    const walk = (id: string, share: number, via: string[], depth: number) => {
      const backs = (out.get(id) ?? []).filter((e) => e.kind === "backed_by" && !e.backEdge);
      if (backs.length === 0 || depth > 4) {
        if (depth > 0) res.push({ id, share, via });
        return;
      }
      for (const e of backs) {
        const to = byId.get(e.to);
        if (!to || via.includes(e.to) || e.to === assetId) continue;
        if (isUnknownBackingTarget(to)) continue;
        const sh = e.share?.v ?? 1;
        walk(e.to, share * sh, depth > 0 ? [...via, displayName(byId.get(id)).short] : via, depth + 1);
      }
    };
    walk(assetId, 1, [], 0);
    return res;
  };

  /** Full detail: each backing hop is a node of its own column (Backed by, then Then by). */
  const hopFlow = (fromDisplay: string, fromGraph: string, usd: number, col: 4 | 5): void => {
    const backs = (out.get(fromGraph) ?? []).filter(
      (e) => e.kind === "backed_by" && !e.backEdge && !isUnknownBackingTarget(byId.get(e.to)),
    );
    for (const e of backs) {
      const tn = byId.get(e.to);
      if (!tn || e.to === fromGraph) continue;
      const part = usd * (e.share?.v ?? 1);
      const id = col === 5 ? `${tn.id}#then` : tn.id;
      if (col === 4) graphNode(tn, 4, "backing");
      else {
        const d = displayName(tn);
        addNode({
          id,
          col: 5,
          kind: "backing",
          name: d.name,
          short: d.short,
          sub: d.unverified ? "unverified" : null,
          members: [tn.id],
          estimate: false,
          unknownBacking: tn.flags.includes("unknown-backing") || tn.type === "opaque",
          flags: tn.flags,
          graphId: tn.id,
        });
      }
      if (tn.type === "opaque") (nodes.get(id) as DNode).unknownBacking = true;
      addLink(fromDisplay, id, part);
      if (col === 4) hopFlow(id, tn.id, part, 5);
    }
  };

  const assetNode = (id: string): DNode | null => {
    const n = byId.get(id);
    if (!n) return null;
    const d = graphNode(n, 3, "asset");
    const unknown = (out.get(id) ?? []).some((e) => e.kind === "backed_by" && isUnknownBackingTarget(byId.get(e.to)));
    if (unknown || n.flags.includes("unknown-backing")) {
      d.unknownBacking = true;
      d.sub = "backing unknown";
    }
    return d;
  };
  const assetFlow = (assetId: string, usd: number) => {
    if (full) return hopFlow(assetId, assetId, usd, 4);
    for (const t of terminals(assetId)) {
      const tn = byId.get(t.id);
      if (!tn) continue;
      const b = graphNode(tn, 4, "backing");
      if (tn.type === "opaque") b.unknownBacking = true;
      addLink(assetId, b.id, usd * t.share, { via: t.via.length ? t.via.join(" → ") : null });
    }
  };

  const positions = snapshot.positions;
  for (const p of positions) {
    const v = p.valueUsd.v;
    if (v === null || v < DUST) {
      if (v === null) notDrawn.push({ id: p.id, label: p.label, reason: "no price" });
      else if (opts.showEmpty) notDrawn.push({ id: p.id, label: p.label, reason: "empty" });
      continue;
    }
    const pn = byId.get(p.nodeId);
    if (!pn) continue;
    const venue = p.venueId ? byId.get(p.venueId) : undefined;
    let head: DNode;
    if (venue) {
      const venueEdges = (out.get(venue.id) ?? []).filter((e) => e.mode === "allocation" && e.kind === "allocates_to");
      const deposits = g.edges.filter((e) => e.kind === "deposits_into" && e.to === venue.id).length;
      const same =
        displayName(venue).short.toLowerCase() === displayName(pn).short.toLowerCase() ||
        displayName(venue).short.toLowerCase() === p.label.toLowerCase() ||
        (p.protocol === "erc4626" && deposits <= 1);
      if (same) {
        head = addNode({
          id: p.nodeId,
          col: 0,
          kind: "merged",
          name: p.label,
          short: p.label,
          sub:
            p.protocol === "erc4626"
              ? "ERC-4626 vault"
              : p.protocol.startsWith("morpho")
                ? "Morpho vault"
                : p.protocol.startsWith("aave")
                  ? "Aave v3 reserve"
                  : "venue",
          members: [p.nodeId, venue.id],
          estimate: false,
          unknownBacking: false,
          flags: [...pn.flags, ...venue.flags],
          graphId: venue.id,
        });
      } else {
        const pd = addNode({
          id: p.nodeId,
          col: 0,
          kind: "position",
          name: p.label,
          short: p.label,
          sub: null,
          members: [p.nodeId],
          estimate: false,
          unknownBacking: false,
          flags: pn.flags,
          graphId: p.nodeId,
        });
        head = graphNode(venue, 1, "venue");
        addLink(pd.id, head.id, v);
      }
      head.usd += 0;
      const markets = venueEdges.filter((e) => byId.get(e.to)?.type === "market");
      const idle = venueEdges.filter((e) => byId.get(e.to)?.type === "asset");
      // share of this position in the venue (several positions can deposit into one venue)
      const venueUsd = venueEdges.reduce((a, e) => a + (e.usd.v ?? 0), 0);
      const k = venueUsd > 0 ? v / venueUsd : 0;
      const backedIdle = idle.filter((e) => (out.get(e.to) ?? []).some((x) => x.kind === "backed_by"));
      if (markets.length === 0 && backedIdle.length > 0) {
        for (const e of backedIdle) {
          const a = assetNode(e.to);
          if (!a) continue;
          const usd = (e.usd.v ?? 0) * k;
          addLink(head.id, a.id, usd);
          assetFlow(a.id, usd);
        }
        continue;
      }
      if (markets.length === 0) {
        const um = addNode({
          id: "unmapped",
          col: 3,
          kind: "unmapped",
          name: "Not mapped",
          short: "Not mapped",
          sub: "vault internals are not read",
          members: [],
          estimate: false,
          unknownBacking: true,
          flags: [],
          graphId: null,
        });
        um.members.push(venue.id);
        addLink(head.id, um.id, v);
        continue;
      }
      for (const e of idle) {
        const usd = (e.usd.v ?? 0) * k;
        if (usd <= 0) continue;
        const idleNode = addNode({
          id: "idle",
          col: 3,
          kind: "idle",
          name: "Idle in the vault",
          short: "Idle",
          sub: "not lent out",
          members: [],
          estimate: false,
          unknownBacking: false,
          flags: [],
          graphId: null,
        });
        if (!idleNode.members.includes(venue.id)) idleNode.members.push(venue.id);
        addLink(head.id, idleNode.id, usd);
      }
      for (const e of markets) {
        const m = byId.get(e.to) as GraphNode;
        const usd = (e.usd.v ?? 0) * k;
        if (usd <= 0) continue;
        const pooled = m.flags.includes("pooled-estimate");
        const mid = pooled ? poolKey(m, venue) : m.id;
        if (opts.columns === 5) {
          if (pooled) {
            const gn = groupNames(groups.get(mid), String(m.attrs.protocol ?? venue.attrs.protocol ?? "Shared"));
            const gnode = addNode({
              id: mid,
              col: 2,
              kind: "group",
              name: gn.name,
              short: gn.short,
              sub: "pro-rata estimate",
              members: [],
              estimate: true,
              unknownBacking: false,
              flags: ["pooled-estimate"],
              graphId: null,
            });
            if (!gnode.members.includes(m.id)) gnode.members.push(m.id);
          } else {
            graphNode(m, 2, "market");
          }
          addLink(head.id, mid, usd, { estimate: pooled });
        }
        const coll = (out.get(m.id) ?? []).filter((x) => x.kind === "collateralized_by");
        const collTotal = coll.reduce((a, x) => a + (x.usd.v ?? 0), 0);
        for (const c of coll) {
          const a = assetNode(c.to);
          if (!a) continue;
          const part = collTotal > 0 ? usd * ((c.usd.v ?? 0) / collTotal) : usd / coll.length;
          if (opts.columns === 5) addLink(mid, a.id, part, { estimate: pooled });
          else
            addLink(head.id, a.id, part, {
              estimate: pooled,
              through: pooled ? `${groupNames(groups.get(mid), "Shared").short} (pro-rata)` : displayName(m).short,
            });
          assetFlow(a.id, part);
        }
      }
    } else {
      const pd = addNode({
        id: p.nodeId,
        col: 0,
        kind: "position",
        name: p.label,
        short: p.label,
        sub: "held directly",
        members: [p.nodeId],
        estimate: false,
        unknownBacking: false,
        flags: pn.flags,
        graphId: p.nodeId,
      });
      const a = assetNode(p.denomAssetId);
      if (!a) continue;
      addLink(pd.id, a.id, v);
      assetFlow(a.id, v);
    }
  }
  // node sizes: max(in, out) of drawn links
  const inSum = new Map<string, number>();
  const outSum = new Map<string, number>();
  for (const l of links.values()) {
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.usd);
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.usd);
  }
  for (const n of nodes.values()) n.usd = Math.max(inSum.get(n.id) ?? 0, outSum.get(n.id) ?? 0);
  for (const n of nodes.values()) {
    if (n.kind === "group")
      n.sub = `pro-rata estimate · ${new Set([...links.values()].filter((l) => l.source === n.id).map((l) => l.target)).size} assets`;
  }
  return { nodes, links, total, notDrawn };
}

/** Nodes and links on any path through `id` (upstream ∪ downstream). */
export function pathSet(links: DLink[], ids: string[]): { nodes: Set<string>; links: Set<string> } {
  const outs = new Map<string, DLink[]>();
  const ins = new Map<string, DLink[]>();
  for (const l of links) {
    outs.set(l.source, [...(outs.get(l.source) ?? []), l]);
    ins.set(l.target, [...(ins.get(l.target) ?? []), l]);
  }
  const nodes = new Set<string>(ids);
  const ls = new Set<string>();
  const walk = (start: string, map: Map<string, DLink[]>, key: "source" | "target") => {
    const stack = [start];
    const seen = new Set<string>();
    while (stack.length) {
      const cur = stack.pop() as string;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const l of map.get(cur) ?? []) {
        ls.add(l.id);
        nodes.add(l[key]);
        stack.push(l[key]);
      }
    }
  };
  for (const id of ids) {
    walk(id, outs, "target");
    walk(id, ins, "source");
  }
  return { nodes, links: ls };
}

/** Rules 1–6 and 8–10, in order. */
export function buildExposureModel(
  snapshot: Snapshot,
  opts: ModelOptions,
  signalNodes: Set<string> = new Set(),
): ExposureModel {
  const base = baseGraph(snapshot, opts);
  let nodes = [...base.nodes.values()];
  let links = [...base.links.values()];
  const total = base.total;

  // Rule 8: focus → restrict to the paths through the focused node, then lay out that subgraph alone
  const focus = opts.focus ?? null;
  if (focus) {
    const target = nodes.find((n) => n.id === focus || n.members.includes(focus));
    if (target) {
      const ps = pathSet(links, [target.id]);
      nodes = nodes.filter((n) => ps.nodes.has(n.id));
      links = links.filter((l) => ps.links.has(l.id));
    }
  }
  const pinned = new Set([...(opts.pinned ?? []), ...(focus ? [focus] : [])]);
  for (const n of nodes) {
    n.pinned =
      pinned.has(n.id) ||
      n.members.some((m) => pinned.has(m) || signalNodes.has(m)) ||
      n.flags.some((f) => PIN_FLAGS.has(f)) ||
      n.kind === "unmapped" ||
      n.kind === "group";
  }
  const full = opts.detail === "full";
  const graphById = new Map(snapshot.graph.nodes.map((n) => [n.id, n]));
  /** C-23 `attrs.minor`: under 1% of the portfolio; folds into "others" in Summary detail */
  const minor = (n: DNode) => !n.pinned && n.members.length > 0 && n.members.every((m) => isMinor(graphById.get(m)));

  // Rule 5 + 6: top-N plus "others" per column (Summary detail only)
  const budget = full ? Number.POSITIVE_INFINITY : focus ? 14 : rowBudget(opts.height);
  const byCol = new Map<DCol, DNode[]>();
  for (const n of nodes) byCol.set(n.col, [...(byCol.get(n.col) ?? []), n]);
  const folded = new Map<string, string>();
  for (const [col, list] of byCol) {
    list.sort((a, b) => b.usd - a.usd);
    if (full) continue;
    const small = focus ? [] : list.filter(minor);
    if ((col === 0 || list.length <= budget) && small.length < 2) continue;
    const keep = new Set<string>();
    for (const n of list) if (n.pinned) keep.add(n.id);
    for (const n of list) {
      if (keep.size >= budget - 1) break;
      if (col !== 0 && total > 0 && n.usd / total < MIN_SHARE) continue;
      if (small.length >= 2 && small.includes(n)) continue;
      keep.add(n.id);
    }
    if (col === 0) for (const n of list) if (!small.includes(n) || small.length < 2) keep.add(n.id);
    const rest = list.filter((n) => !keep.has(n.id));
    if (rest.length <= 1) continue;
    const oid = `others:${col}`;
    for (const n of rest) folded.set(n.id, oid);
    nodes = nodes.filter((n) => !folded.has(n.id));
    nodes.push({
      id: oid,
      col,
      kind: "others",
      name: `${rest.length} others`,
      short: `${rest.length} others`,
      sub: null,
      usd: rest.reduce((a, n) => a + n.usd, 0),
      members: rest.flatMap((n) => n.members),
      estimate: rest.some((n) => n.estimate),
      unknownBacking: false,
      pinned: false,
      flags: [],
      graphId: null,
    });
  }
  if (folded.size) {
    const merged = new Map<string, DLink>();
    for (const l of links) {
      const source = folded.get(l.source) ?? l.source;
      const target = folded.get(l.target) ?? l.target;
      if (source === target) continue;
      const id = `${source}>${target}`;
      const cur = merged.get(id);
      if (cur) {
        cur.usd += l.usd;
        cur.estimate ||= l.estimate;
      } else merged.set(id, { ...l, id, source, target });
    }
    links = [...merged.values()];
  }
  // Rule 6: ribbons under 0.5% → into the column pair's "others" unless the target is pinned
  const pinnedIds = new Set(nodes.filter((n) => n.pinned).map((n) => n.id));
  if (full && total > 0) for (const l of links) l.thin = l.usd / total < MIN_SHARE;
  if (!focus && !full && total > 0) {
    const kept = new Map<string, DLink>();
    for (const l of links) {
      const small = l.usd / total < MIN_SHARE;
      let target = l.target;
      if (small && pinnedIds.has(l.target)) l.thin = true;
      else if (small) {
        const tn = nodes.find((n) => n.id === l.target);
        if (tn && tn.kind !== "others") {
          target = `others:${tn.col}`;
          if (!nodes.some((n) => n.id === target)) {
            nodes.push({
              id: target,
              col: tn.col,
              kind: "others",
              name: "others",
              short: "others",
              sub: null,
              usd: 0,
              members: [],
              estimate: false,
              unknownBacking: false,
              pinned: false,
              flags: [],
              graphId: null,
            });
          }
          const on = nodes.find((n) => n.id === target) as DNode;
          for (const m of tn.members) if (!on.members.includes(m)) on.members.push(m);
        }
      }
      const id = `${l.source}>${target}`;
      const cur = kept.get(id);
      if (cur) {
        cur.usd += l.usd;
        cur.estimate ||= l.estimate;
      } else kept.set(id, { ...l, id, target });
    }
    links = [...kept.values()];
    // anything downstream of a node that lost all its inflow goes too
    const hasIn = new Set(links.map((l) => l.target));
    links = links.filter((l) => {
      const sn = nodes.find((n) => n.id === l.source);
      return !sn || sn.col === 0 || hasIn.has(l.source);
    });
  }
  const used = new Set(links.flatMap((l) => [l.source, l.target]));
  nodes = nodes.filter((n) => used.has(n.id));
  // recompute node sizes after folding
  const inSum = new Map<string, number>();
  const outSum = new Map<string, number>();
  for (const l of links) {
    outSum.set(l.source, (outSum.get(l.source) ?? 0) + l.usd);
    inSum.set(l.target, (inSum.get(l.target) ?? 0) + l.usd);
  }
  for (const n of nodes) n.usd = Math.max(inSum.get(n.id) ?? 0, outSum.get(n.id) ?? 0);

  for (const n of nodes) {
    if (n.kind === "others") {
      const count = new Set(n.members).size;
      n.name =
        n.col === 0 ? `${count} small position${count === 1 ? "" : "s"}` : `${count} other${count === 1 ? "" : "s"}`;
      n.short = n.col === 0 ? `${count} small` : n.name;
      n.sub = n.col === 0 ? "under 1% each" : n.sub;
    }
  }
  const byName = new Map<string, DNode[]>();
  for (const n of nodes) byName.set(`${n.col}:${n.short}`, [...(byName.get(`${n.col}:${n.short}`) ?? []), n]);
  const chainOf = (n: DNode) => snapshot.graph.nodes.find((g) => g.id === n.graphId)?.chainId;
  for (const list of byName.values()) {
    if (list.length < 2) continue;
    for (const n of list) {
      const c = chainOf(n);
      const chain = c === 8453 ? "Base" : c === 1 ? "Ethereum" : null;
      if (chain) n.sub = n.sub ? `${n.sub} · ${chain}` : chain;
    }
  }
  const columns = ([0, 1, 2, 3, 4, 5] as DCol[]).filter((c) => nodes.some((n) => n.col === c));
  const positions = nodes.filter((n) => n.col === 0).length;
  const onlyDirect = nodes.every((n) => n.col === 0 || n.kind === "asset") && columns.length <= 2;
  const tooDense = !focus && !full && (positions > 16 || links.length > 45 || opts.height < 360);
  return { nodes, links, columns, total, notDrawn: base.notDrawn, tooDense, onlyDirect };
}

/** Axis-row colour for every display link (§3.3.3): rank of the row the ribbon belongs to, else neutral. */
export function linkColors(model: ExposureModel, axis: ExposureAxis | undefined): Map<string, number | null> {
  const rank = new Map<string, number>();
  (axis?.rows ?? []).forEach((r, i) => {
    rank.set(r.nodeId, Math.min(i, 7));
  });
  const nodeRank = new Map<string, number>();
  for (const n of model.nodes) {
    const ranks = n.members.map((m) => rank.get(m)).filter((x): x is number => x !== undefined);
    if (ranks.length === 1 || (ranks.length > 1 && n.kind !== "others")) nodeRank.set(n.id, Math.min(...ranks));
    else if (ranks.length > 1) nodeRank.set(n.id, 7);
  }
  const out = new Map<string, number | null>();
  const outs = new Map<string, DLink[]>();
  const ins = new Map<string, DLink[]>();
  for (const l of model.links) {
    outs.set(l.source, [...(outs.get(l.source) ?? []), l]);
    ins.set(l.target, [...(ins.get(l.target) ?? []), l]);
  }
  const down = (id: string, seen = new Set<string>()): Set<number | null> => {
    if (nodeRank.has(id)) return new Set([nodeRank.get(id) as number]);
    if (seen.has(id)) return new Set();
    seen.add(id);
    const ls = outs.get(id) ?? [];
    if (ls.length === 0) return new Set([null]);
    const s = new Set<number | null>();
    for (const l of ls) for (const x of down(l.target, seen)) s.add(x);
    return s;
  };
  const up = (id: string, seen = new Set<string>()): Set<number | null> => {
    if (nodeRank.has(id)) return new Set([nodeRank.get(id) as number]);
    if (seen.has(id)) return new Set();
    seen.add(id);
    const ls = ins.get(id) ?? [];
    if (ls.length === 0) return new Set([null]);
    const s = new Set<number | null>();
    for (const l of ls) for (const x of up(l.source, seen)) s.add(x);
    return s;
  };
  for (const l of model.links) {
    const d = down(l.target);
    if (d.size === 1) {
      out.set(l.id, [...d][0] ?? null);
      continue;
    }
    const u = up(l.source);
    out.set(l.id, u.size === 1 ? ([...u][0] ?? null) : null);
  }
  return out;
}
