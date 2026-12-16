import { EXPOSURE_AXES } from "./exposure.ts";
import type { NodeId } from "./primitives.ts";
import { type Snapshot, SnapshotSchema } from "./snapshot.ts";
import type { StressResult } from "./stress.ts";

function walk(value: unknown, visit: (obj: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit);
  } else if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    visit(obj);
    for (const child of Object.values(obj)) walk(child, visit);
  }
}

/** Every FactId referenced by a Num.f, PendingChange.f or Signal.f anywhere outside `facts`. */
export function referencedFactIds(snapshot: Snapshot): string[] {
  const ids = new Set<string>();
  const { facts: _facts, ...rest } = snapshot;
  walk(rest, (obj) => {
    if (typeof obj.f === "string") ids.add(obj.f);
  });
  return [...ids];
}

/**
 * Snapshot invariants 1–7 of PRD §9.3, plus 8 (C-29: a projected snapshot keeps the base asOf on every fact). Returns human-readable violations; empty array = valid.
 */
export function checkSnapshotInvariants(snapshot: Snapshot): string[] {
  const errors: string[] = [];
  const nodeIds = new Set(snapshot.graph.nodes.map((n) => n.id));

  // 1. every referenced FactId exists in facts
  for (const id of referencedFactIds(snapshot)) {
    if (!(id in snapshot.facts)) errors.push(`inv1: fact ${id} is referenced but missing`);
  }

  // 2. every NodeId in edges, positions and exposure exists in graph.nodes
  const needNode = (id: NodeId | null | undefined, where: string) => {
    if (id != null && !nodeIds.has(id)) errors.push(`inv2: ${where} references missing node ${id}`);
  };
  for (const e of snapshot.graph.edges) {
    needNode(e.from, `edge ${e.id}.from`);
    needNode(e.to, `edge ${e.id}.to`);
  }
  for (const p of snapshot.positions) {
    needNode(p.nodeId, `position ${p.id}.nodeId`);
    needNode(p.venueId, `position ${p.id}.venueId`);
    needNode(p.denomAssetId, `position ${p.id}.denomAssetId`);
    for (const row of p.composition) {
      needNode(row.marketId, `position ${p.id}.composition.marketId`);
      needNode(row.collateralAssetId, `position ${p.id}.composition.collateralAssetId`);
      needNode(row.oracleId, `position ${p.id}.composition.oracleId`);
    }
    for (const pc of p.pending) needNode(pc.marketId, `position ${p.id}.pending.marketId`);
  }
  for (const axis of snapshot.exposure) {
    for (const row of axis.rows) {
      needNode(row.nodeId, `exposure ${axis.axis}`);
      for (const path of row.paths) for (const id of path.nodeIds) needNode(id, `exposure ${axis.axis} path`);
    }
  }
  for (const w of snapshot.wallets) needNode(w.id, "wallets");
  for (const s of snapshot.status.signals) needNode(s.nodeId, `signal ${s.code}`);

  // 3. outgoing allocation shares of one kind sum to <= 1 + 1e-9
  const shareSums = new Map<string, number>();
  for (const e of snapshot.graph.edges) {
    if (e.mode !== "allocation") continue;
    const key = `${e.from}|${e.kind}`;
    shareSums.set(key, (shareSums.get(key) ?? 0) + (e.share?.v ?? 0));
  }
  for (const [key, sum] of shareSums) {
    if (sum > 1 + 1e-9) errors.push(`inv3: allocation shares of ${key} sum to ${sum}`);
  }

  // 4. Σ positions.valueUsd == totals.valueUsd ± 0.01
  const posSum = snapshot.positions.reduce((acc, p) => acc + (p.valueUsd.v ?? 0), 0);
  const total = snapshot.totals.valueUsd.v ?? 0;
  if (Math.abs(posSum - total) > 0.01) errors.push(`inv4: positions sum ${posSum} != totals.valueUsd ${total}`);

  // 5. partition axes: Σ shareOfPortfolio == 1 ± 1e-6 (an empty portfolio, total 0, has no shares to sum)
  for (const axis of snapshot.exposure) {
    if (!axis.partition || total === 0) continue;
    const sum = axis.rows.reduce((acc, r) => acc + (r.shareOfPortfolio.v ?? 0), 0);
    if (Math.abs(sum - 1) > 1e-6) errors.push(`inv5: partition axis ${axis.axis} shares sum to ${sum}`);
  }

  // 6. allocation subgraph without back edges is acyclic
  const adj = new Map<string, string[]>();
  for (const e of snapshot.graph.edges) {
    if (e.mode !== "allocation" || e.backEdge) continue;
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): boolean => {
    const s = state.get(id);
    if (s === 1) return false;
    if (s === 2) return true;
    state.set(id, 1);
    for (const next of adj.get(id) ?? []) if (!visit(next)) return false;
    state.set(id, 2);
    return true;
  };
  for (const id of adj.keys()) {
    if (!visit(id)) {
      errors.push(`inv6: allocation subgraph has a cycle through ${id}`);
      break;
    }
  }

  // 7. all addresses lowercase
  const mixed = JSON.stringify(snapshot).match(/0x[0-9a-fA-F]*[A-F][0-9a-fA-F]*/g);
  if (mixed) errors.push(`inv7: non-lowercase hex: ${[...new Set(mixed)].join(", ")}`);

  // 8 (C-29). a projected snapshot keeps the base's asOf on every fact: projection changes composition, not time
  if (snapshot.projected) {
    for (const fact of Object.values(snapshot.facts)) {
      if (fact.asOf !== snapshot.asOf) errors.push(`inv8: projected snapshot fact ${fact.id} has asOf ${fact.asOf}`);
    }
  }

  return errors;
}

/**
 * Consistency checks beyond §9.3 used by stage-0 fixtures: Num.v mirrors facts[f].value,
 * fact ids match their keys, all 8 exposure axes in ExposureAxisId order.
 */
export function checkSnapshotConsistency(snapshot: Snapshot): string[] {
  const errors: string[] = [];
  for (const [key, fact] of Object.entries(snapshot.facts)) {
    if (fact.id !== key) errors.push(`fact key ${key} != id ${fact.id}`);
  }
  const { facts: _facts, ...rest } = snapshot;
  walk(rest, (obj) => {
    if (typeof obj.f !== "string" || !("v" in obj)) return;
    const fact = snapshot.facts[obj.f];
    if (!fact) return;
    const v = obj.v as number | null;
    const fv = fact.value;
    const same =
      v === null ? fv === null : typeof fv === "number" && Math.abs(fv - v) <= 1e-9 * Math.max(1, Math.abs(v));
    if (!same) errors.push(`Num ${obj.f}: v=${String(v)} but fact value=${String(fv)}`);
  });
  const axes = snapshot.exposure.map((a) => a.axis).join(",");
  if (axes !== EXPOSURE_AXES.join(",")) errors.push(`exposure axes order ${axes}`);
  return errors;
}

/** Structural checks of a StressResult against its snapshot. */
export function checkStressResult(snapshot: Snapshot, result: StressResult): string[] {
  const errors: string[] = [];
  const nodeIds = new Set(snapshot.graph.nodes.map((n) => n.id));
  const edgeIds = new Set(snapshot.graph.edges.map((e) => e.id));
  const positionIds = snapshot.positions.map((p) => p.id).sort();
  const resultIds = result.positions.map((p) => p.positionId).sort();
  if (positionIds.join(",") !== resultIds.join(","))
    errors.push("result must list every snapshot position exactly once");
  for (const key of ["v", "low", "high"] as const) {
    const sum = result.positions.reduce((acc, p) => acc + p.lossUsd[key], 0);
    if (Math.abs(sum - result.totalLossUsd[key]) > 0.01) errors.push(`positions lossUsd.${key} sum ${sum} != total`);
    const total = snapshot.totals.valueUsd.v ?? 0;
    if (total > 0 && Math.abs(result.totalLossUsd[key] / total - result.totalLossShare[key]) > 1e-9) {
      errors.push(`totalLossShare.${key} != totalLossUsd.${key} / totals.valueUsd`);
    }
  }
  for (const p of result.positions) {
    const pos = snapshot.positions.find((x) => x.id === p.positionId);
    const value = pos?.valueUsd.v ?? 0;
    if (p.lossUsd.high > value + 0.01) errors.push(`position ${p.positionId} loses more than its value`);
  }
  for (const s of result.trace) {
    if (!nodeIds.has(s.nodeId)) errors.push(`trace node ${s.nodeId} missing`);
    if (s.viaEdgeId !== null && !edgeIds.has(s.viaEdgeId)) errors.push(`trace edge ${s.viaEdgeId} missing`);
  }
  for (const n of result.notModelled) if (!nodeIds.has(n.nodeId)) errors.push(`notModelled node ${n.nodeId} missing`);
  return errors;
}

export type SnapshotValidation = { ok: true; snapshot: Snapshot } | { ok: false; errors: string[] };

/**
 * Full gate for a snapshot about to be stored or just read back (M-2): the zod schema, invariants 1–7 and the
 * consistency checks. Returns the parsed snapshot or every problem found.
 */
export function validateSnapshot(raw: unknown): SnapshotValidation {
  const parsed = SnapshotSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `schema: ${i.path.join(".")}: ${i.message}`) };
  }
  const errors = [...checkSnapshotInvariants(parsed.data), ...checkSnapshotConsistency(parsed.data)];
  return errors.length > 0 ? { ok: false, errors } : { ok: true, snapshot: parsed.data };
}
