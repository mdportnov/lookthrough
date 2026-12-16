import type { ExposureAxisId, GraphNode, Num, Position, Signal, SourceHealth } from "@lookthrough/schema";
import type { Severity } from "../components/Severity.tsx";
import { formatPct } from "./format.ts";
import { cleanSentence, displayName } from "./names.ts";
import type { SnapshotIndex } from "./snapshot-index.ts";

/**
 * Read-side view of the v2 engine fields (redesign §6). Every accessor prefers the engine's field and falls back
 * to a display-only derivation (ordering, grouping, display sums) when an older snapshot does not carry it.
 * Fallback paths are marked `derived: true` so the UI can say so and the code can be deleted once the engine lands.
 */

export const DUST_USD = 1;

export type PositionStatus = "active" | "empty" | "unpriced" | "failed";

type PositionV2 = Position & {
  status?: PositionStatus;
  walletId?: string;
  exit: Position["exit"] & { flat?: boolean };
};

function failedPositionIds(index: SnapshotIndex): Set<string> {
  const out = new Set<string>();
  for (const s of index.snapshot.sources as (SourceHealth & { positionIds?: string[] })[]) {
    if (s.ok) continue;
    for (const id of s.positionIds ?? []) out.add(id);
    for (const p of index.snapshot.positions) {
      if (p.valueUsd.v === null && s.label.toLowerCase().includes(p.label.toLowerCase())) out.add(p.id);
    }
  }
  return out;
}

export function positionStatus(index: SnapshotIndex, p: Position): PositionStatus {
  const own = (p as PositionV2).status;
  if (own) return own;
  if (p.valueUsd.v === null) return failedPositionIds(index).has(p.id) ? "failed" : "unpriced";
  return p.valueUsd.v < DUST_USD ? "empty" : "active";
}

const STATUS_RANK: Record<PositionStatus, number> = { active: 0, unpriced: 1, failed: 2, empty: 3 };

/** R-5 order: active by value desc, then unpriced, failed, empty; ties by id. */
export function sortedPositions(index: SnapshotIndex): (Position & { st: PositionStatus })[] {
  return index.snapshot.positions
    .map((p) => ({ ...p, st: positionStatus(index, p) }))
    .sort(
      (a, b) =>
        STATUS_RANK[a.st] - STATUS_RANK[b.st] || (b.valueUsd.v ?? 0) - (a.valueUsd.v ?? 0) || a.id.localeCompare(b.id),
    );
}

export function exitNow(p: Position) {
  return p.exit.steps.find((s) => s.horizon === "now") ?? null;
}

/** R-9 `flat`, else: all four horizons carry the same share. */
export function exitIsFlat(p: Position): boolean {
  const own = (p as PositionV2).exit.flat;
  if (typeof own === "boolean") return own;
  const shares = p.exit.steps.map((s) => s.share.v);
  return shares.length > 0 && shares.every((s) => s === shares[0]);
}

export type Totals = {
  valueUsd: Num;
  withdrawableNowUsd: Num;
  withdrawableShare: number | null;
  statedApy: Num;
  apyCoverageShare: number | null;
  apyKnown: number;
  apyCount: number;
  active: number;
  empty: number;
  unpriced: (Position & { st: PositionStatus })[];
  failed: (Position & { st: PositionStatus })[];
  estimatedUsd: number | null;
};

type TotalsV2 = {
  withdrawableNowShare?: Num;
  apyCoverageShare?: Num;
  positionsActive?: number;
  positionsEmpty?: number;
  estimatedUsd?: Num;
};

export function totals(index: SnapshotIndex): Totals {
  const t = index.snapshot.totals as Index["snapshot"]["totals"] & TotalsV2;
  const list = sortedPositions(index);
  const active = list.filter((p) => p.st === "active");
  const total = t.valueUsd.v;
  const now = t.withdrawableNowUsd.v;
  const apyPositions = active.filter((p) => p.apy.stated && p.apy.stated.v !== null);
  return {
    valueUsd: t.valueUsd,
    withdrawableNowUsd: t.withdrawableNowUsd,
    withdrawableShare: t.withdrawableNowShare?.v ?? (total && now !== null ? now / total : null),
    statedApy: t.statedApy,
    apyCoverageShare:
      t.apyCoverageShare?.v ?? (total ? apyPositions.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0) / total : null),
    apyKnown: apyPositions.length,
    apyCount: active.filter((p) => p.apy.kind !== "none").length,
    active: t.positionsActive ?? active.length,
    empty: t.positionsEmpty ?? list.filter((p) => p.st === "empty").length,
    unpriced: list.filter((p) => p.st === "unpriced"),
    failed: list.filter((p) => p.st === "failed"),
    estimatedUsd: t.estimatedUsd?.v ?? null,
  };
}

type Index = SnapshotIndex;

/* ---------------------------------------------------------------- signals */

export type SignalCategory = "risk" | "coverage" | "data";

export type NSignal = {
  key: string;
  code: string;
  category: SignalCategory;
  severity: Severity;
  title: string;
  text: string;
  nodeId: string | null;
  positionIds: string[];
  usd: number | null;
  share: number | null;
  helpId: string;
  /** merged same-code signals */
  members: NSignal[];
  derived: boolean;
};

type SignalV2 = Signal & {
  category?: SignalCategory;
  severity?: Severity;
  title?: string;
  positionIds?: string[];
  usd?: number | null;
  share?: number | null;
  helpId?: string;
};

const COVERAGE_CODES = new Set(["unknown-backing", "unmapped-venue", "stale-registry"]);
const DATA_CODES = new Set(["source-error", "unpriced-position"]);

export const SIGNAL_HELP: Record<string, string> = {
  "unknown-backing": "flag-unknown-backing",
  "unmapped-venue": "flag-unmapped",
  "stale-registry": "flag-stale-registry",
  "fixed-oracle-market": "flag-fixed-oracle",
  "nav-oracle-market": "flag-nav-oracle",
  "backing-loop": "flag-loop",
  "loop-fixed-oracle": "flag-loop",
  "pending-change": "flag-pending-change",
  paused: "flag-paused",
  frozen: "flag-paused",
  "venue-paused": "flag-paused",
  "venue-frozen": "flag-paused",
  "source-error": "flag-source-error",
  "unpriced-position": "total-value",
  "low-exit": "exit",
  "exit-constrained": "position-to-free",
  concentration: "top1-share",
  depeg: "family-stable-depeg",
  "peg-deviation": "family-stable-depeg",
  "share-price-drop": "share-price",
};

/** Positions whose dollars reach a node along allocation and collateral links. */
export function upstreamPositions(index: Index, nodeId: string): string[] {
  const seen = new Set<string>();
  const out = new Set<string>();
  const stack = [nodeId];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const p = index.positionByNode(cur);
    if (p) {
      out.add(p.id);
      continue;
    }
    for (const e of index.incoming(cur)) {
      if (e.mode === "allocation" || e.kind === "collateralized_by" || e.kind === "denominated_in") stack.push(e.from);
    }
  }
  return [...out];
}

/** True when every way into the asset passes a pooled (pro-rata) market (R-2 `pooledOnly`). */
export function pooledOnly(index: Index, nodeId: string, seen: Set<string> = new Set()): boolean {
  if (seen.has(nodeId)) return false;
  seen.add(nodeId);
  const into = index
    .incoming(nodeId)
    .filter((e) => e.kind === "collateralized_by" || e.kind === "backed_by" || e.kind === "allocates_to");
  if (into.length === 0) return false;
  return into.every((e) => {
    const from = index.node(e.from);
    if (!from) return false;
    if (from.flags.includes("pooled-estimate")) return true;
    if (e.kind === "backed_by") return pooledOnly(index, e.from, seen);
    return false;
  });
}

function shareOf(index: Index, usd: number | null): number | null {
  const total = index.snapshot.totals.valueUsd.v;
  return usd !== null && total ? usd / total : null;
}

function severityFor(code: string, share: number | null, pooled: boolean, level: Signal["level"]): Severity {
  const s = share ?? 0;
  switch (code) {
    case "unknown-backing":
      if (pooled) return s < 0.01 ? 0 : 1;
      return s < 0.01 ? 1 : s < 0.05 ? 2 : s < 0.2 ? 3 : 4;
    case "unmapped-venue":
      return s < 0.1 ? 1 : s < 0.3 ? 2 : 3;
    case "stale-registry":
      return 1;
    case "fixed-oracle-market":
    case "nav-oracle-market":
      return s < 0.01 ? 1 : s < 0.1 ? 2 : 3;
    case "backing-loop":
      return s < 0.05 ? 2 : 3;
    case "loop-fixed-oracle":
      return 4;
    case "paused":
    case "venue-paused":
      return 4;
    case "frozen":
    case "venue-frozen":
      return 2;
    case "source-error":
      return s > 0.2 ? 3 : 2;
    case "pending-change":
      return 2;
    default:
      return level === "alarm" ? 3 : 2;
  }
}

function categoryFor(code: string): SignalCategory {
  if (COVERAGE_CODES.has(code)) return "coverage";
  if (DATA_CODES.has(code)) return "data";
  return "risk";
}

/** Generic ERC-4626 venues without market rows or a registry description of the share (R-3 fallback). */
export function unmappedVenues(index: Index): GraphNode[] {
  return index.snapshot.graph.nodes.filter((n) => isUnmapped(index, n));
}

export function isUnmapped(index: Index, n: GraphNode | undefined): boolean {
  if (n?.type !== "venue") return false;
  if ((n.flags as string[]).includes("unmapped") || n.attrs.unmapped) return true;
  if ((n.usd.v ?? 0) <= 0) return false;
  const out = index.outgoing(n.id);
  if (out.some((e) => e.kind === "allocates_to" && index.node(e.to)?.type === "market")) return false;
  if (out.some((e) => (e.attrs as { role?: string }).role === "unmapped")) return true;
  const p = index.snapshot.positions.find((x) => x.venueId === n.id);
  if (!p || (p.protocol !== "erc4626" && p.protocol !== "morpho-vault-v2")) return false;
  if (p.protocol === "morpho-vault-v2") return false;
  const shareAsset = index.snapshot.graph.nodes.find(
    (a) => a.type === "asset" && a.address && a.address === n.address && a.chainId === n.chainId,
  );
  return !(shareAsset && index.outgoing(shareAsset.id).some((e) => e.kind === "backed_by"));
}

function rawSignals(index: Index): NSignal[] {
  const out: NSignal[] = (index.snapshot.status.signals as SignalV2[]).map((s, i) => {
    const node = s.nodeId ? index.node(s.nodeId) : undefined;
    const usd = s.usd !== undefined ? s.usd : (node?.usd.v ?? null);
    const share = s.share !== undefined ? s.share : shareOf(index, usd);
    const derived = s.severity === undefined;
    const pooled = node ? pooledOnly(index, node.id) : false;
    return {
      key: `${s.code}:${s.nodeId ?? i}`,
      code: s.code,
      category: s.category ?? categoryFor(s.code),
      severity: s.severity ?? severityFor(s.code, share, pooled, s.level),
      title: s.title ?? (node ? displayName(node).name : s.code),
      text: cleanSentence(s.text),
      nodeId: s.nodeId,
      positionIds: s.positionIds ?? (s.nodeId ? upstreamPositions(index, s.nodeId) : []),
      usd,
      share,
      helpId: s.helpId ?? SIGNAL_HELP[s.code] ?? "signals",
      members: [],
      derived,
    };
  });
  const codes = new Set(out.map((s) => s.code));
  if (!codes.has("unmapped-venue")) {
    for (const v of unmappedVenues(index)) {
      const share = shareOf(index, v.usd.v);
      out.push({
        key: `unmapped-venue:${v.id}`,
        code: "unmapped-venue",
        category: "coverage",
        severity: severityFor("unmapped-venue", share, false, "attention"),
        title: displayName(v).name,
        text: `${displayName(v).name}: vault internals are not read.`,
        nodeId: v.id,
        positionIds: upstreamPositions(index, v.id),
        usd: v.usd.v,
        share,
        helpId: "flag-unmapped",
        members: [],
        derived: true,
      });
    }
  }
  if (!codes.has("unpriced-position")) {
    for (const p of sortedPositions(index).filter((x) => x.st === "unpriced")) {
      out.push({
        key: `unpriced-position:${p.id}`,
        code: "unpriced-position",
        category: "data",
        severity: 2,
        title: p.label,
        text: `${p.label} has no price, so it is left out of the total.`,
        nodeId: p.nodeId,
        positionIds: [p.id],
        usd: null,
        share: null,
        helpId: "total-value",
        members: [],
        derived: true,
      });
    }
  }
  return out;
}

const CAT_RANK: Record<SignalCategory, number> = { risk: 0, data: 1, coverage: 2 };

function sortSignals(list: NSignal[]): NSignal[] {
  return list.sort(
    (a, b) =>
      CAT_RANK[a.category] - CAT_RANK[b.category] ||
      b.severity - a.severity ||
      (b.usd ?? 0) - (a.usd ?? 0) ||
      a.code.localeCompare(b.code) ||
      (a.nodeId ?? "").localeCompare(b.nodeId ?? ""),
  );
}

/** One line per code: five `unknown-backing` signals become one expandable item (§3.2). */
export function mergedSignals(index: Index): NSignal[] {
  const groups = new Map<string, NSignal[]>();
  for (const s of rawSignals(index)) {
    const k = `${s.category}:${s.code}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const merged: NSignal[] = [];
  for (const members of groups.values()) {
    const sorted = sortSignals([...members]);
    const head = sorted[0] as NSignal;
    if (sorted.length === 1) {
      merged.push({ ...head, title: sentenceFor(head, [head]) });
      continue;
    }
    const usd = sorted.every((m) => m.usd === null) ? null : sorted.reduce((a, m) => a + (m.usd ?? 0), 0);
    merged.push({
      ...head,
      key: `group:${head.code}`,
      severity: Math.max(...sorted.map((m) => m.severity)) as Severity,
      usd,
      share: shareOf(index, usd),
      positionIds: [...new Set(sorted.flatMap((m) => m.positionIds))],
      title: sentenceFor({ ...head, usd, share: shareOf(index, usd) }, sorted),
      members: sorted,
    });
  }
  return sortSignals(merged);
}

function names(list: NSignal[], max = 2): string {
  const shown = list.slice(0, max).map((m) => m.title);
  const rest = list.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(" and ");
}

/** Sentence that starts with the number that matters (§3.2 "Needs attention"). */
function sentenceFor(s: NSignal, members: NSignal[]): string {
  const pct = s.share !== null ? formatPct(s.share) : null;
  const n = members.length;
  switch (s.code) {
    case "unknown-backing":
      return pct
        ? `${pct} rests on collateral with no registry record${n > 1 ? ` (${n} assets)` : ` (${members[0]?.title})`}`
        : `Collateral with no registry record: ${names(members)}`;
    case "unmapped-venue":
      return pct
        ? `${pct} of value is in vaults Lookthrough cannot see inside (${names(members)})`
        : `Vaults Lookthrough cannot see inside: ${names(members)}`;
    case "fixed-oracle-market":
      return pct
        ? `${pct} is lent in ${n > 1 ? `${n} markets` : "a market"} priced by a fixed oracle (${names(members)})`
        : `Markets priced by a fixed oracle: ${names(members)}`;
    case "nav-oracle-market":
      return pct ? `${pct} is lent in markets priced by a NAV oracle (${names(members)})` : s.text;
    case "backing-loop":
      return `${names(members, 3)} ${n > 1 ? "back each other in a loop" : "sits in a backing loop"}`;
    case "loop-fixed-oracle":
      return pct
        ? `${pct} is lent against looped collateral priced by a fixed oracle (${names(members)})`
        : cleanSentence(s.text);
    case "stale-registry":
      return `Registry record older than 90 days: ${names(members, 3)}`;
    case "pending-change":
      return n > 1 ? `${n} queued curator changes` : cleanSentence(s.text);
    case "unpriced-position":
      return `No price for ${names(members, 3)}: left out of the total`;
    case "source-error":
      return `${n > 1 ? `${n} sources` : names(members)} could not be read in this snapshot`;
    default:
      return n > 1 ? `${cleanSentence(s.text)} (+${n - 1} more)` : cleanSentence(s.text);
  }
}

/** Status from risk signals only (R-2): alarm ≥ 4, attention ≥ 2. */
export function riskStatus(signals: NSignal[]): "ok" | "attention" | "alarm" {
  const risk = signals.filter((s) => s.category === "risk");
  const worst = Math.max(-1, ...risk.map((s) => s.severity));
  return worst >= 4 ? "alarm" : worst >= 2 ? "attention" : "ok";
}

/* --------------------------------------------------------------- coverage */

export type Coverage = {
  mappedShare: number;
  unmappedShare: number;
  unknownBackingShare: number;
  estimatedShare: number;
  derived: boolean;
};

export function coverage(index: Index): Coverage | null {
  const own = (index.snapshot as unknown as { coverage?: Omit<Coverage, "derived"> }).coverage;
  if (own) return { ...own, derived: false };
  const total = index.snapshot.totals.valueUsd.v;
  if (!total) return null;
  const unmapped = unmappedVenues(index).reduce((a, v) => a + (v.usd.v ?? 0), 0) / total;
  const unknown = index.snapshot.graph.nodes
    .filter((n) => n.type === "asset" && n.flags.includes("unknown-backing"))
    .reduce((a, n) => a + (n.usd.v ?? 0), 0);
  const unknownShare = Math.min(1 - unmapped, unknown / total);
  const pooledVenues = index.snapshot.graph.nodes
    .filter((n) => n.type === "venue" && n.flags.includes("pooled-estimate"))
    .reduce((a, n) => a + (n.usd.v ?? 0), 0);
  return {
    mappedShare: Math.max(0, 1 - unmapped - unknownShare),
    unmappedShare: unmapped,
    unknownBackingShare: unknownShare,
    estimatedShare: pooledVenues / total,
    derived: true,
  };
}

/* ------------------------------------------------------- axis coverage (R-4) */

/** Share of the portfolio that depends on any row of the axis. */
export function axisCoverage(index: Index, axisId: ExposureAxisId): number | null {
  const axis = index.axis(axisId);
  if (!axis) return null;
  const own = (axis as typeof axis & { coverageShare?: Num }).coverageShare?.v;
  if (typeof own === "number") return own;
  const total = index.snapshot.totals.valueUsd.v;
  if (!total) return null;
  if (axis.partition) return 1;
  if (axisId === "issuer") {
    const reach = new Set<string>();
    for (const row of axis.rows) for (const p of upstreamPositionsViaAny(index, row.nodeId)) reach.add(p);
    const sum = [...reach].reduce((a, id) => a + (index.position(id)?.valueUsd.v ?? 0), 0);
    return Math.min(1, sum / total);
  }
  const sum = axis.rows.reduce((a, r) => a + (r.usd.v ?? 0), 0);
  return Math.min(1, sum / total);
}

function upstreamPositionsViaAny(index: Index, nodeId: string): string[] {
  const seen = new Set<string>();
  const out = new Set<string>();
  const stack = [nodeId];
  while (stack.length) {
    const cur = stack.pop() as string;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const p = index.positionByNode(cur);
    if (p) {
      out.add(p.id);
      continue;
    }
    for (const e of index.incoming(cur)) stack.push(e.from);
  }
  return [...out];
}

/** Dollars of one position on an axis row (display: from the row's top paths through that position). */
export function positionRowUsd(index: Index, axisId: ExposureAxisId, positionNodeId: string): Map<string, number> {
  const out = new Map<string, number>();
  const axis = index.axis(axisId);
  if (!axis) return out;
  for (const row of axis.rows) {
    const usd = row.paths.filter((p) => p.nodeIds.includes(positionNodeId)).reduce((a, p) => a + p.usd, 0);
    if (usd > 0) out.set(row.nodeId, usd);
  }
  return out;
}

/** The collateral row the largest part of a position is lent against, or "not mapped". */
export function topDependency(index: Index, p: Position): { label: string; nodeId: string | null; kind: string } {
  if (p.venueId && isUnmapped(index, index.node(p.venueId)))
    return { label: "not mapped", nodeId: null, kind: "unmapped" };
  const rows = positionRowUsd(index, "collateral", p.nodeId);
  let best: [string, number] | null = null;
  for (const e of rows) if (!best || e[1] > best[1]) best = e;
  if (best) return { label: displayName(index.node(best[0])).short, nodeId: best[0], kind: "collateral" };
  if (!p.venueId) return { label: "held directly", nodeId: null, kind: "direct" };
  return { label: "—", nodeId: null, kind: "none" };
}

export function walletCountLabel(n: number): string {
  return `${n} wallet${n === 1 ? "" : "s"}`;
}
