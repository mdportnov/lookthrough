// Snapshot diff (docs/phase2-spec.md §5.3). Pure.
import type {
  DiffExit,
  DiffExposureRow,
  DiffPosition,
  DiffSignal,
  DiffStructure,
  NodeId,
  Position,
  Snapshot,
  SnapshotDiff,
  ValueChange,
} from "@lookthrough/schema";
import { round12 } from "./facts.ts";
import { cmp } from "./labels.ts";

export type DiffOptions = { minUsd?: number; minShare?: number };
export const DIFF_MIN_USD = 1;
export const DIFF_MIN_SHARE = 0.005;

/**
 * Share count n, share price P and asset USD price u of a position, so that value = n·P·u. Vaults: n = balanceToken,
 * P = sharePrice. Aave and rebasing tokens: P = the yield index fact `pos:{id}.yieldIndex`, n = balance ÷ P.
 */
function units(s: Snapshot, p: Position): { n: number; P: number; V: number } | null {
  const V = p.valueUsd.v;
  const bal = p.balanceToken.v;
  if (V === null || bal === null) return null;
  if (p.sharePrice?.v != null && p.sharePrice.v > 0) return { n: bal, P: p.sharePrice.v, V };
  const index = s.facts[`pos:${p.id}.yieldIndex`]?.value;
  if (typeof index === "number" && index > 0) return { n: bal / index, P: index, V };
  return null;
}

/** ΔV = flow + yield + price (telescoping, exact): flow = (n₁ − n₀)P₀u₀, yield = n₁(P₁ − P₀)u₀, price = n₁P₁(u₁ − u₀). */
export function valueChange(
  a: Snapshot | null,
  pa: Position | null,
  b: Snapshot | null,
  pb: Position | null,
): ValueChange {
  const fromUsd = pa?.valueUsd.v ?? null;
  const toUsd = pb?.valueUsd.v ?? null;
  const deltaUsd = fromUsd === null && toUsd === null ? null : round12((toUsd ?? 0) - (fromUsd ?? 0));
  const none = { fromUsd, toUsd, deltaUsd, flowUsd: null, yieldUsd: null, priceUsd: null };
  if (!a || !b || !pa || !pb) return none;
  const x = units(a, pa);
  const y = units(b, pb);
  if (!x || !y) return none;
  const w0 = x.n * x.P;
  const w1 = y.n * y.P;
  if (w0 <= 0 && w1 <= 0) return none;
  const u0 = w0 > 0 ? x.V / w0 : y.V / w1;
  const u1 = w1 > 0 ? y.V / w1 : u0;
  const flow = (y.n - x.n) * x.P * u0;
  const yld = y.n * (y.P - x.P) * u0;
  const price = y.n * y.P * (u1 - u0);
  return { fromUsd, toUsd, deltaUsd, flowUsd: round12(flow), yieldUsd: round12(yld), priceUsd: round12(price) };
}

const byAbs =
  <T>(get: (x: T) => number | null, id: (x: T) => string) =>
  (p: T, q: T) =>
    Math.abs(get(q) ?? 0) - Math.abs(get(p) ?? 0) || cmp(id(p), id(q));

/** ΔV = flow + yield + price per position (exact); exposure, structure, signal and exit changes. */
export function diffSnapshots(a: Snapshot, b: Snapshot, opts: DiffOptions = {}): SnapshotDiff {
  const minUsd = opts.minUsd ?? DIFF_MIN_USD;
  const minShare = opts.minShare ?? DIFF_MIN_SHARE;

  // ── positions ──
  const posA = new Map(a.positions.map((p) => [p.id, p]));
  const posB = new Map(b.positions.map((p) => [p.id, p]));
  const positions: DiffPosition[] = [];
  let flow = 0;
  let yld = 0;
  let price = 0;
  for (const id of [...new Set([...posA.keys(), ...posB.keys()])].sort(cmp)) {
    const pa = posA.get(id) ?? null;
    const pb = posB.get(id) ?? null;
    const value = valueChange(a, pa, b, pb);
    const change = !pa ? "added" : !pb ? "removed" : "changed";
    if (change === "changed" && Math.abs(value.deltaUsd ?? 0) < 1e-9 && value.fromUsd !== null) continue;
    if (value.flowUsd !== null) {
      flow += value.flowUsd;
      yld += value.yieldUsd ?? 0;
      price += value.priceUsd ?? 0;
    }
    positions.push({ positionId: id, label: (pb ?? pa)?.label ?? id, change, value });
  }
  positions.sort(
    byAbs(
      (p) => p.value.deltaUsd,
      (p) => p.positionId,
    ),
  );
  const va = a.totals.valueUsd.v;
  const vb = b.totals.valueUsd.v;
  const totalDelta = va === null || vb === null ? null : round12(vb - va);
  const attributed = flow + yld + price;

  // ── exposure ──
  const label = (id: NodeId) =>
    b.graph.nodes.find((n) => n.id === id)?.label ?? a.graph.nodes.find((n) => n.id === id)?.label ?? id;
  const exposure: DiffExposureRow[] = [];
  for (const axisB of b.exposure) {
    const axisA = a.exposure.find((x) => x.axis === axisB.axis);
    const rowsA = new Map((axisA?.rows ?? []).map((r) => [r.nodeId, r]));
    const rowsB = new Map(axisB.rows.map((r) => [r.nodeId, r]));
    for (const id of new Set([...rowsA.keys(), ...rowsB.keys()])) {
      const ra = rowsA.get(id);
      const rb = rowsB.get(id);
      const fromUsd = ra?.usd.v ?? null;
      const toUsd = rb?.usd.v ?? null;
      const fromShare = ra?.shareOfPortfolio.v ?? null;
      const toShare = rb?.shareOfPortfolio.v ?? null;
      const deltaUsd = round12((toUsd ?? 0) - (fromUsd ?? 0));
      const deltaShare = round12((toShare ?? 0) - (fromShare ?? 0));
      const change = !ra ? "added" : !rb ? "removed" : "changed";
      if (Math.abs(deltaUsd) < minUsd || (change === "changed" && Math.abs(deltaShare) < minShare)) continue;
      exposure.push({
        axis: axisB.axis,
        nodeId: id,
        label: label(id),
        change,
        fromUsd,
        toUsd,
        deltaUsd,
        fromShare,
        toShare,
        deltaShare,
      });
    }
  }
  exposure.sort(
    byAbs(
      (r) => r.deltaUsd,
      (r) => `${r.nodeId}|${r.axis}`,
    ),
  );

  // ── structure ──
  const structure: DiffStructure[] = [];
  const venuePositions = (venue: NodeId) =>
    [...new Set([...a.positions, ...b.positions].filter((p) => p.venueId === venue).map((p) => p.id))].sort(cmp);
  const edgesOf = (s: Snapshot, kind: string, from: NodeId) =>
    s.graph.edges.filter((e) => e.kind === kind && e.from === from).map((e) => e.to);
  const venues = [
    ...new Set([...a.graph.nodes, ...b.graph.nodes].filter((n) => n.type === "venue").map((n) => n.id)),
  ].sort(cmp);
  const inA = new Set(a.graph.nodes.map((n) => n.id));
  const inB = new Set(b.graph.nodes.map((n) => n.id));
  for (const v of venues) {
    if (!inA.has(v) || !inB.has(v)) continue;
    const vLabel = label(v);
    const ids = venuePositions(v);
    const push = (kind: DiffStructure["kind"], nodeId: NodeId | null, text: string) =>
      structure.push({ kind, venueId: v, nodeId, positionIds: ids, text });
    const marketsA = new Set(edgesOf(a, "allocates_to", v).filter((m) => m.startsWith("market:")));
    const marketsB = new Set(edgesOf(b, "allocates_to", v).filter((m) => m.startsWith("market:")));
    for (const m of [...marketsB].filter((m) => !marketsA.has(m)).sort(cmp))
      push("market-added", m, `${vLabel} now lends to ${label(m)}.`);
    for (const m of [...marketsA].filter((m) => !marketsB.has(m)).sort(cmp))
      push("market-removed", m, `${vLabel} no longer lends to ${label(m)}.`);
    const coll = (s: Snapshot, markets: Set<NodeId>) =>
      new Set([...markets].flatMap((m) => edgesOf(s, "collateralized_by", m)));
    const collA = coll(a, marketsA);
    const collB = coll(b, marketsB);
    for (const c of [...collB].filter((c) => !collA.has(c)).sort(cmp))
      push("collateral-added", c, `${vLabel} now accepts ${label(c)} as collateral.`);
    for (const c of [...collA].filter((c) => !collB.has(c)).sort(cmp))
      push("collateral-removed", c, `${vLabel} no longer accepts ${label(c)} as collateral.`);
    const curA = edgesOf(a, "curated_by", v).sort(cmp).join(",");
    const curB = edgesOf(b, "curated_by", v).sort(cmp);
    if (curA !== curB.join(",")) {
      push(
        "curator-changed",
        curB[0] ?? null,
        `${vLabel}: curator is now ${curB.length > 0 ? curB.map(label).join(", ") : "unknown"}.`,
      );
    }
    for (const m of [...marketsB].filter((m) => marketsA.has(m)).sort(cmp)) {
      const ka = a.graph.nodes.find((n) => n.id === m)?.attrs.oracleKind;
      const kb = b.graph.nodes.find((n) => n.id === m)?.attrs.oracleKind;
      if (ka && kb && ka !== kb) push("oracle-kind-changed", m, `${label(m)}: oracle changed from ${ka} to ${kb}.`);
    }
    const pendingOf = (s: Snapshot) => {
      const out = new Map<string, Position["pending"][number]>();
      for (const p of s.positions) if (p.venueId === v) for (const pc of p.pending) out.set(pc.description, pc);
      return out;
    };
    const pa = pendingOf(a);
    const pb = pendingOf(b);
    for (const [d, pc] of [...pb].sort(([x], [y]) => cmp(x, y))) {
      if (!pa.has(d)) push("pending-added", pc.marketId, `${vLabel}: ${d.replace(/\.$/, "")} (queued).`);
    }
    for (const [d, pc] of [...pa].sort(([x], [y]) => cmp(x, y))) {
      if (pb.has(d)) continue;
      const executed = pc.executableAt !== null && pc.executableAt <= b.asOf;
      push(
        executed ? "pending-executed" : "pending-gone",
        pc.marketId,
        executed
          ? `${vLabel}: ${d.replace(/\.$/, "")} (executed).`
          : `${vLabel}: ${d.replace(/\.$/, "")} (no longer queued: revoked or replaced).`,
      );
    }
  }

  // ── signals ──
  const key = (s: Snapshot["status"]["signals"][number]) => `${s.code}|${s.nodeId ?? ""}`;
  const sigA = new Map(a.status.signals.map((s) => [key(s), s]));
  const sigB = new Map(b.status.signals.map((s) => [key(s), s]));
  const signals: DiffSignal[] = [];
  for (const k of [...new Set([...sigA.keys(), ...sigB.keys()])].sort(cmp)) {
    const sa = sigA.get(k);
    const sb = sigB.get(k);
    const fromSeverity = sa ? (sa.severity ?? null) : null;
    const toSeverity = sb ? (sb.severity ?? null) : null;
    if (sa && sb && fromSeverity === toSeverity) continue;
    const s = (sb ?? sa) as NonNullable<typeof sa>;
    signals.push({
      change: !sa ? "appeared" : !sb ? "resolved" : "severity-changed",
      code: s.code,
      nodeId: s.nodeId,
      title: s.title ?? s.text.slice(0, 60),
      fromSeverity,
      toSeverity,
    });
  }

  // ── exit ──
  const nowUsd = (p: Position | undefined) => p?.exit.steps.find((x) => x.horizon === "now")?.usd.v ?? null;
  const exit: DiffExit[] = [];
  for (const id of [...new Set([...posA.keys(), ...posB.keys()])].sort(cmp)) {
    const fromUsd = nowUsd(posA.get(id));
    const toUsd = nowUsd(posB.get(id));
    if (fromUsd === toUsd) continue;
    const deltaUsd = fromUsd === null || toUsd === null ? null : round12(toUsd - fromUsd);
    if (deltaUsd !== null && Math.abs(deltaUsd) < minUsd) continue;
    exit.push({ positionId: id, fromUsd, toUsd, deltaUsd });
  }
  exit.sort(
    byAbs(
      (x) => x.deltaUsd,
      (x) => x.positionId,
    ),
  );

  return {
    from: { id: a.id, asOf: a.asOf },
    to: { id: b.id, asOf: b.asOf },
    totals: {
      value: {
        fromUsd: va,
        toUsd: vb,
        deltaUsd: totalDelta,
        flowUsd: round12(flow),
        yieldUsd: round12(yld),
        priceUsd: round12(price),
      },
      unattributedUsd: round12((totalDelta ?? 0) - attributed),
      withdrawableNow: { fromUsd: a.totals.withdrawableNowUsd.v, toUsd: b.totals.withdrawableNowUsd.v },
    },
    positions,
    exposure,
    structure,
    signals,
    exit,
  };
}
