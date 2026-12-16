// A7 future graph (docs/phase2-spec.md §4). Pure: pending actions applied to the inputs, then the usual engine.
import type {
  AllocationInput,
  CollectInputs,
  Fact,
  FutureView,
  IsoTime,
  Num,
  PendingEffect,
  PendingInput,
  PendingRef,
  Registry,
  Signal,
  Snapshot,
  VenueInput,
} from "@lookthrough/schema";
import { diffSnapshots } from "./diff.ts";
import { round12 } from "./facts.ts";
import { buildSnapshot } from "./graph.ts";

export type Projection = {
  /** exact effects only (cap cuts, removals) */
  inputs: CollectInputs;
  /** raised caps filled: an upper bound */
  inputsHigh: CollectInputs;
  applied: PendingRef[];
  notApplied: PendingRef[];
  assumptions: string[];
};

/** Assumptions every projection carries (spec §4.3, §4.4). */
export const FUTURE_ASSUMPTIONS = ["future-market-supply-unchanged", "allocator-discretion"] as const;

const marketNode = (chainId: number, key: string) => `market:${chainId}:${key}`;
const venueNode = (v: VenueInput) => `venue:${v.chainId}:${v.address}`;

function refOf(inputs: CollectInputs, v: VenueInput, pc: PendingInput, reason?: string): PendingRef {
  let effect: PendingEffect | null = pc.effect ?? null;
  if (effect && (effect.kind === "supply-cap" || effect.kind === "relative-cap" || effect.kind === "market-removal")) {
    effect = { ...effect, market: marketNode(v.chainId, effect.market) };
  } else if (effect && effect.kind === "adapter-removal") {
    effect = { ...effect, markets: effect.markets.map((m) => marketNode(v.chainId, m)) };
  }
  const positionIds = inputs.positions
    .filter((p) => p.chainId === v.chainId && p.venueAddress === v.address)
    .map((p) => p.id)
    .sort();
  return {
    f: pc.f,
    venueId: venueNode(v),
    positionIds,
    description: pc.description,
    executableAt: pc.executableAt,
    effect,
    ...(reason ? { reason } : {}),
  };
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const clip = (t: string, n = 60) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const STRUCTURAL = new Set(["supply-cap", "relative-cap", "market-removal", "adapter-removal"]);

/** Applies pending actions with executableAt ≤ until to the inputs; venue TVL and position values do not change. */
export function projectInputs(inputs: CollectInputs, until: IsoTime): Projection {
  const v = clone(inputs);
  const high = clone(inputs);
  const applied: PendingRef[] = [];
  const notApplied: PendingRef[] = [];
  for (const [vi, venue] of inputs.venues.entries()) {
    const due: PendingInput[] = [];
    for (const pc of venue.pending) {
      if (pc.executableAt === null) notApplied.push(refOf(inputs, venue, pc, "no-executable-at"));
      else if (Date.parse(pc.executableAt) > Date.parse(until))
        notApplied.push(refOf(inputs, venue, pc, "after-until"));
      else if (!pc.effect || !STRUCTURAL.has(pc.effect.kind)) notApplied.push(refOf(inputs, venue, pc, "no-effect"));
      else {
        due.push(pc);
        applied.push(refOf(inputs, venue, pc));
      }
    }
    if (due.length === 0) continue;
    applyToVenue(v, v.venues[vi] as VenueInput, due, false);
    applyToVenue(high, high.venues[vi] as VenueInput, due, true);
  }
  for (const out of [v, high]) {
    for (const venue of out.venues) venue.pending = venue.pending.filter((pc) => !applied.some((a) => a.f === pc.f));
  }
  return { inputs: v, inputsHigh: high, applied, notApplied, assumptions: [...FUTURE_ASSUMPTIONS] };
}

/** Rewrites one venue's allocations: cuts and removals exactly; in `high`, raised caps filled from idle, then pro-rata. */
function applyToVenue(inputs: CollectInputs, venue: VenueInput, due: PendingInput[], high: boolean): void {
  const tvl = venue.tvlUsd.v ?? venue.allocations.reduce((a, x) => a + (x.allocationUsd.v ?? 0), 0);
  const alloc = new Map<string | null, number>();
  for (const a of venue.allocations) alloc.set(a.market, (alloc.get(a.market) ?? 0) + (a.allocationUsd.v ?? 0));
  const toIdle = (usd: number) => alloc.set(null, (alloc.get(null) ?? 0) + usd);
  const raised: { market: string; target: number }[] = [];
  for (const pc of due) {
    const e = pc.effect as PendingEffect;
    if (e.kind === "market-removal" || e.kind === "adapter-removal") {
      for (const m of e.kind === "market-removal" ? [e.market] : e.markets) {
        toIdle(alloc.get(m) ?? 0);
        alloc.set(m, 0);
      }
      continue;
    }
    if (e.kind !== "supply-cap" && e.kind !== "relative-cap") continue;
    const market = e.market;
    const cap = e.kind === "supply-cap" ? e.toUsd.v : e.to.v === null ? null : e.to.v * tvl;
    const was = e.kind === "supply-cap" ? e.fromUsd.v : e.from.v === null ? null : e.from.v * tvl;
    if (cap === null) continue;
    const current = alloc.get(market) ?? 0;
    if (current > cap) {
      toIdle(current - cap);
      alloc.set(market, cap);
    } else if (was === null || cap > was) {
      raised.push({ market, target: Math.min(cap, tvl) });
    }
  }
  if (high) {
    for (const r of raised) {
      let need = r.target - (alloc.get(r.market) ?? 0);
      if (need <= 0) continue;
      const idle = Math.min(alloc.get(null) ?? 0, need);
      alloc.set(null, (alloc.get(null) ?? 0) - idle);
      need -= idle;
      const others = [...alloc.entries()].filter(
        ([m, usd]) => m !== null && m !== r.market && usd > 0 && !raised.some((x) => x.market === m),
      );
      const pool = others.reduce((a, [, usd]) => a + usd, 0);
      const take = Math.min(need, pool);
      for (const [m, usd] of others) alloc.set(m, usd - (pool > 0 ? (take * usd) / pool : 0));
      alloc.set(r.market, (alloc.get(r.market) ?? 0) + idle + take);
    }
  }
  const variant = high ? "high" : "v";
  const vid = venueNode(venue);
  const inputsOf = due.flatMap((pc) => [pc.f]);
  const factAt = (key: string | null, usd: number, original: string | undefined): Num => {
    const id = `${vid}.projected.${variant}.alloc.${key ?? "idle"}.usd`;
    const value = round12(Math.max(0, usd));
    const fact: Fact = {
      id,
      value,
      unit: "usd",
      asOf: inputs.collectedAt,
      confidence: high ? "bound" : "exact",
      source: inputs.synthetic
        ? { kind: "fixture", note: `derived: allocation after the pending actions (${variant})` }
        : {
            kind: "derived",
            formula: high
              ? "allocation with raised caps filled from idle, then pro-rata from other markets (upper bound)"
              : "allocation after cap cuts and removals (exact)",
            inputs: [...new Set([...(original ? [original] : []), ...inputsOf])],
          },
    };
    inputs.facts[id] = fact;
    return { v: value, f: id };
  };
  const rows: AllocationInput[] = [];
  const seen = new Set<string | null>();
  for (const a of venue.allocations) {
    if (seen.has(a.market)) continue;
    seen.add(a.market);
    const usd = alloc.get(a.market) ?? 0;
    const same = Math.abs(usd - (a.allocationUsd.v ?? 0)) < 1e-9;
    rows.push(same ? a : { ...a, allocationUsd: factAt(a.market, usd, a.allocationUsd.f) });
  }
  for (const [m, usd] of alloc) {
    if (seen.has(m) || usd <= 0) continue;
    rows.push(
      m === null
        ? { market: null, allocationUsd: factAt(null, usd, undefined), role: "idle" }
        : { market: m, allocationUsd: factAt(m, usd, undefined) },
    );
  }
  venue.allocations = rows;
}

export type FutureOptions = {
  /** the base snapshot's inputs; the projection is built from them */
  inputs: CollectInputs;
  registry: Registry;
};

/** Future snapshot id (C-29 deviation): `{baseId}~future-{until without colons}-{variant}`. */
export const futureSnapshotId = (baseId: string, until: IsoTime, variant: "v" | "high") =>
  `${baseId}~future-${until.replace(/:/g, "")}-${variant}`;

/** A projected-exposure increase above this share of the portfolio on a fragile dependency is high (spec §8). */
export const PROJECTED_FRAGILE_SHARE = 0.05;

/** `now` vs. its inputs projected to `until`: two future snapshots (exact, upper bound) and their diffs. */
export function buildFutureView(now: Snapshot, until: IsoTime, opts: FutureOptions): FutureView {
  const proj = projectInputs(opts.inputs, until);
  const build = (inputs: CollectInputs, variant: "v" | "high"): Snapshot => {
    const s = buildSnapshot(inputs, opts.registry, now.asOf);
    s.id = futureSnapshotId(now.id, until, variant);
    s.projected = {
      baseId: now.id,
      until,
      variant,
      applied: proj.applied.map((r) => r.f),
      notApplied: proj.notApplied.map((r) => r.f),
      assumptions: proj.assumptions,
    };
    return s;
  };
  const futureV = build(proj.inputs, "v");
  const futureHigh = build(proj.inputsHigh, "high");
  const diffV = diffSnapshots(now, futureV);
  const diffHigh = diffSnapshots(now, futureHigh);
  addProjectedSignals(futureHigh, diffHigh.exposure, proj.applied);
  return {
    until,
    now: { id: now.id, asOf: now.asOf },
    future: { v: futureV, high: futureHigh },
    diffV,
    diffHigh,
    applied: proj.applied,
    notApplied: proj.notApplied,
  };
}

/** `projected-exposure` (risk 2; 3 on a fixed/NAV oracle or unknown-backing collateral rising > 5% of the portfolio). */
function addProjectedSignals(s: Snapshot, rows: FutureView["diffHigh"]["exposure"], applied: PendingRef[]): void {
  if (applied.length === 0) return;
  const node = (id: string) => s.graph.nodes.find((n) => n.id === id);
  const total = s.totals.valueUsd.v ?? 0;
  const added: Signal[] = [];
  for (const r of rows) {
    if (r.deltaUsd <= 0 || (r.axis !== "collateral" && r.axis !== "oracle")) continue;
    const n = node(r.nodeId);
    const fragile =
      (r.axis === "oracle" && (n?.attrs.oracleKind === "fixed" || n?.attrs.oracleKind === "nav")) ||
      n?.flags.includes("unknown-backing") === true ||
      n?.flags.includes("fixed-oracle") === true;
    const share = total > 0 ? r.deltaUsd / total : 0;
    const severity = fragile && share > PROJECTED_FRAGILE_SHARE ? 3 : 2;
    const fmt = (x: number | null) => `$${Math.round(x ?? 0).toLocaleString("en-US")}`;
    const label = n?.shortLabel ?? r.label;
    added.push({
      level: severity >= 3 ? "alarm" : "attention",
      code: "projected-exposure",
      text: `After the queued changes your exposure to ${r.label} can become up to ${fmt(r.toUsd)} (now ${fmt(r.fromUsd)}).`,
      nodeId: r.nodeId,
      f: applied[0]?.f ?? null,
      category: "risk",
      severity,
      title: clip(`${label}: can grow to ${fmt(r.toUsd)}`),
      positionIds: [...new Set(applied.flatMap((a) => a.positionIds))].sort(),
      usd: r.deltaUsd,
      share: total > 0 ? share : null,
      helpId: "changes-ahead",
    });
  }
  if (added.length === 0) return;
  const rank = { risk: 0, data: 1, coverage: 2 } as const;
  const signals = [...added, ...s.status.signals].sort(
    (a, b) =>
      rank[a.category ?? "risk"] - rank[b.category ?? "risk"] ||
      (b.severity ?? 0) - (a.severity ?? 0) ||
      (b.usd ?? 0) - (a.usd ?? 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0) ||
      ((a.nodeId ?? "") < (b.nodeId ?? "") ? -1 : (a.nodeId ?? "") > (b.nodeId ?? "") ? 1 : 0),
  );
  const risk = signals.filter((x) => x.category === "risk");
  s.status = {
    level: risk.some((x) => (x.severity ?? 0) >= 4)
      ? "alarm"
      : risk.some((x) => (x.severity ?? 0) >= 2)
        ? "attention"
        : "ok",
    signals,
    counts: {
      risk: signals.filter((x) => x.category === "risk").length,
      coverage: signals.filter((x) => x.category === "coverage").length,
      data: signals.filter((x) => x.category === "data").length,
    },
  };
}
