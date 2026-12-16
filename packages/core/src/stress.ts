import {
  DEFAULT_STRESS_ASSUMPTIONS,
  type GraphEdge,
  type GraphNode,
  type NodeId,
  type Range,
  type Shock,
  type Snapshot,
  type StressAssumptions,
  type StressRequest,
  type StressResult,
  type TraceRule,
  type TraceStep,
} from "@lookthrough/schema";
import { round12 } from "./facts.ts";
import { oracleFollowsByKind } from "./graph.ts";
import { cmp } from "./labels.ts";

/** Thrown for requests that reference nodes the snapshot does not have (HTTP 400). */
export class StressInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StressInputError";
  }
}

/** Maximum number of `backed_by` hops a shock travels (C-06). */
export const MAX_PASSTHROUGH_DEPTH = 4;

export const RULE_ORDER: readonly TraceRule[] = [
  "shock_origin",
  "venue_failure",
  "backing_passthrough",
  "market_bad_debt",
  "market_drain_bound",
  "direct_revaluation",
  "vault_socialization",
  "position_loss",
];

export const NOT_MODELLED = {
  exitOrder: "Exit order is not modelled: withdrawals made before bad debt is realised are not modelled (phase 2).",
  pooled: "Shared Aave pool: a collateral shock is not modelled without an index of pool users.",
  pooledOracle: "Shared Aave pool: an oracle failure is not modelled without an index of pool users.",
  dex: "DEX depth and liquidation cascades are not modelled; proceeds use liquidationEfficiency.",
  missing: "Market data is missing (supply, borrow or collateral value); its bad debt is not modelled.",
  pooledBound:
    "Shared Aave pool: the loss is an aggregate bound. Borrower-level health, e-mode, isolation mode and the protocol's own backstop (Umbrella) are not modelled.",
} as const;

/** C-25: machine codes of not-modelled items; caveats qualify a modelled number, the others leave dollars out. */
const NOT_MODELLED_CODE: Record<keyof typeof NOT_MODELLED, { code: string; caveat: boolean }> = {
  exitOrder: { code: "exit-order", caveat: true },
  pooled: { code: "pooled-collateral", caveat: false },
  pooledOracle: { code: "pooled-oracle", caveat: false },
  dex: { code: "dex-depth", caveat: true },
  missing: { code: "market-data-missing", caveat: false },
  pooledBound: { code: "pooled-borrowers", caveat: true },
};

type TrailStep = { rule: TraceRule; nodeId: NodeId };

type Tri = { v: number; low: number; high: number };
const extend = (trail: TrailStep[], rule: TraceRule, nodeId: NodeId): TrailStep[] =>
  trail.at(-1)?.nodeId === nodeId ? trail : [...trail, { rule, nodeId }];
const ZERO: Tri = { v: 0, low: 0, high: 0 };
const tri = (x: number): Tri => ({ v: x, low: x, high: x });
const scale = (t: Tri, s: number): Tri => ({ v: t.v * s, low: t.low * s, high: t.high * s });
const add = (a: Tri, b: Tri): Tri => ({ v: a.v + b.v, low: a.low + b.low, high: a.high + b.high });
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** Independent losses compose as 1 − Π(1 − dᵢ) (C-18): the result never exceeds 1. */
const compose = (ts: Tri[]): Tri => {
  const keep = (k: keyof Tri) => 1 - ts.reduce((p, t) => p * (1 - clamp01(t[k])), 1);
  return { v: keep("v"), low: keep("low"), high: keep("high") };
};
const composeShare = (a: number, b: number) => 1 - (1 - clamp01(a)) * (1 - clamp01(b));
const sumTri = (ts: Tri[]): Tri => ts.reduce(add, ZERO);
/** Scale flows per component so that they sum to `target` (attribution stays pro-rata). */
function fitFlows<F extends Flow>(flows: F[], target: Tri): F[] {
  const raw = sumTri(flows.map((f) => f.tri));
  const k = (c: keyof Tri) => (raw[c] > 0 ? target[c] / raw[c] : 0);
  const kv = k("v");
  const kl = k("low");
  const kh = k("high");
  return flows.map((f) => ({ ...f, tri: { v: f.tri.v * kv, low: f.tri.low * kl, high: f.tri.high * kh } }));
}

/** A share of loss travelling along one path of the wave. */
type Flow = {
  tri: Tri;
  step: number;
  via: string | null;
  rules: Set<TraceRule>;
  /** nodes the flow passed through (for the lossUsd of asset and origin steps) */
  origins: Set<NodeId>;
  inputs?: Record<string, number>;
  /** C-25: ordered chain shock → … → this flow's node */
  trail: TrailStep[];
};

type AssetHit = {
  drop: number;
  step: number;
  via: string | null;
  oracleFollows: boolean | "auto";
  rules: Set<TraceRule>;
  origins: Set<NodeId>;
  trail: TrailStep[];
};

type StepDraft = Omit<TraceStep, "lossUsd" | "lossUsdHigh"> & {
  usdBase: "attributed" | number;
  lossShareHigh?: number;
};

export type MarketLoss = { tri: Tri; formula: string; inputs: Record<string, number> };

/**
 * A2 isolated-market transfer function (§7, C-07, C-08). Returns null when the market lacks data.
 * `x` — collateral price drop; `follows` — the oracle sees the drop (liquidations run).
 */
export function marketBadDebt(
  x: number,
  follows: boolean,
  market: { S: number | null; B: number | null; V: number | null; L: number | null },
  assumptions: StressAssumptions,
): MarketLoss | null {
  const { S, B, V, L } = market;
  if (S === null || B === null || S <= 0) return null;
  const vAt = L !== null && L > 0 ? B / L : null;
  const vAvg = V;
  if (vAvg === null && vAt === null) return null;
  const eta = assumptions.liquidationEfficiency;
  const profileV = (assumptions.ltvProfile === "market-average" ? (vAvg ?? vAt) : (vAt ?? vAvg)) as number;
  const avgV = (vAvg ?? vAt) as number;
  const atV = (vAt ?? vAvg) as number;
  const loss = (collateral: number, efficiency: number) => {
    const proceeds = follows ? collateral * (1 - x) * efficiency : collateral * (1 - x);
    return Math.min(1, Math.max(0, B - proceeds) / S);
  };
  const v = loss(profileV, eta);
  let low = loss(avgV, 1);
  let high: number;
  if (follows) high = loss(atV, eta);
  else high = L !== null && 1 - x < L ? 1 : loss(atV, 1);
  low = Math.min(low, v);
  high = Math.max(high, v);
  const inputs: Record<string, number> = { x, B, S, V: profileV };
  if (L !== null) inputs.L = L;
  if (follows) inputs.eta = eta;
  return {
    tri: { v, low, high },
    formula: follows ? "max(0, B − V·(1−x)·η) / S" : "max(0, B − V·(1−x)) / S",
    inputs,
  };
}

/** A2 stress run over a snapshot (§9.4). Pure and deterministic. */
export function runStress(snapshot: Snapshot, request: StressRequest): StressResult {
  const assumptions: StressAssumptions = { ...DEFAULT_STRESS_ASSUMPTIONS, ...(request.assumptions ?? {}) };
  const nodes = new Map<NodeId, GraphNode>(snapshot.graph.nodes.map((n) => [n.id, n]));
  const edgesTo = new Map<NodeId, GraphEdge[]>();
  const edgesFrom = new Map<NodeId, GraphEdge[]>();
  for (const e of snapshot.graph.edges) {
    (edgesTo.get(e.to) ?? edgesTo.set(e.to, []).get(e.to))?.push(e);
    (edgesFrom.get(e.from) ?? edgesFrom.set(e.from, []).get(e.from))?.push(e);
  }
  for (const list of [...edgesTo.values(), ...edgesFrom.values()]) list.sort((a, b) => cmp(a.id, b.id));
  const into = (id: NodeId, kind: GraphEdge["kind"]) => (edgesTo.get(id) ?? []).filter((e) => e.kind === kind);
  const usdOf = (id: NodeId) => nodes.get(id)?.usd.v ?? 0;
  const need = (id: NodeId, types: GraphNode["type"][], what: string): GraphNode => {
    const n = nodes.get(id);
    if (!n || !types.includes(n.type))
      throw new StressInputError(`${what} ${id} is not a ${types.join(" or ")} node of snapshot ${snapshot.id}`);
    return n;
  };

  const steps = new Map<string, StepDraft>();
  const putStep = (s: StepDraft) => {
    const k = `${s.nodeId}|${s.rule}`;
    const prev = steps.get(k);
    if (!prev) {
      steps.set(k, s);
      return;
    }
    prev.lossShare = composeShare(prev.lossShare, s.lossShare);
    prev.lossShareHigh = composeShare(prev.lossShareHigh ?? prev.lossShare, s.lossShareHigh ?? s.lossShare);
    if (s.step < prev.step) {
      prev.step = s.step;
      prev.viaEdgeId = s.viaEdgeId;
    }
  };
  const notModelled = new Map<string, { nodeId: NodeId; reason: string; kind: keyof typeof NOT_MODELLED }>();
  const skip = (nodeId: NodeId, kind: keyof typeof NOT_MODELLED) =>
    notModelled.set(`${nodeId}|${kind}`, { nodeId, reason: NOT_MODELLED[kind], kind });
  for (const n of snapshot.graph.nodes) if (n.type === "wallet") skip(n.id, "exitOrder");

  // ── 1. shocks → asset hits, market and venue origins ────────────────────────────────────
  const assetHits = new Map<NodeId, AssetHit>();
  const hitAsset = (id: NodeId, hit: AssetHit) => {
    const prev = assetHits.get(id);
    if (!prev) {
      assetHits.set(id, hit);
      return;
    }
    prev.drop = 1 - (1 - prev.drop) * (1 - hit.drop);
    if (hit.step < prev.step) {
      prev.step = hit.step;
      prev.via = hit.via;
      prev.trail = hit.trail;
    }
    if (prev.oracleFollows === "auto") prev.oracleFollows = hit.oracleFollows;
    for (const r of hit.rules) prev.rules.add(r);
    for (const o of hit.origins) prev.origins.add(o);
  };
  const marketFlows = new Map<NodeId, Flow[]>();
  const venueFlows = new Map<NodeId, (Flow & { kind: "market" | "direct" | "failure" })[]>();
  const positionFlows = new Map<NodeId, Flow[]>();
  const push = <T>(map: Map<NodeId, T[]>, id: NodeId, item: T) => {
    const list = map.get(id) ?? [];
    list.push(item);
    map.set(id, list);
  };

  for (const shock of request.shocks) applyShock(shock);
  const groups = new Map((snapshot.graph.groups ?? []).map((g) => [g.id, g]));
  /** venue → pool collateral drop d = Σ wᵢ · xᵢ over its pooled pseudo-markets */
  const pooledHits = new Map<
    NodeId,
    { drop: number; step: number; hits: { hit: AssetHit; market: NodeId; edge: string; poolId: string }[] }
  >();

  function applyShock(shock: Shock) {
    if (shock.type === "asset_price" || shock.type === "asset_default") {
      const asset = need(shock.assetId, ["asset", "opaque"], "assetId");
      const x = shock.type === "asset_price" ? shock.dropPct : 1 - shock.recovery;
      putStep({
        step: 0,
        nodeId: asset.id,
        viaEdgeId: null,
        rule: "shock_origin",
        lossShare: x,
        usdBase: "attributed",
        formula: shock.type === "asset_price" ? "x = dropPct" : "x = 1 − recovery",
        inputs: shock.type === "asset_price" ? { dropPct: shock.dropPct } : { recovery: shock.recovery },
      });
      const origin: AssetHit = {
        drop: x,
        step: 0,
        via: null,
        oracleFollows: shock.type === "asset_price" ? shock.oracleFollows : "auto",
        rules: new Set(["shock_origin"]),
        origins: new Set([asset.id]),
        trail: [{ rule: "shock_origin", nodeId: asset.id }],
      };
      hitAsset(asset.id, origin);
      // C-18: every simple path of `backed_by` edges (≤ MAX_PASSTHROUGH_DEPTH hops) carries s₁·…·sₙ × x, and an
      // asset sums its paths (capped at 1), the same rule as the exposure look-through. A path never revisits a node,
      // so loops end and the shocked asset is not shocked again.
      type Passed = {
        drop: number;
        step: number;
        via: string;
        inputs: Record<string, number>;
        paths: number;
        trail: TrailStep[];
      };
      const passed = new Map<NodeId, Passed>();
      const origins = new Map<NodeId, Set<NodeId>>();
      const onPath = new Set<NodeId>([asset.id]);
      const walk = (id: NodeId, drop: number, depth: number, trail: NodeId[]) => {
        if (depth >= MAX_PASSTHROUGH_DEPTH) return;
        for (const e of into(id, "backed_by")) {
          if (onPath.has(e.from)) continue;
          const s = e.share?.v ?? 0;
          const d = s * drop;
          const prev = passed.get(e.from);
          const trailHere: TrailStep[] = [
            { rule: "shock_origin", nodeId: asset.id },
            ...[...trail.slice(1), e.from].map((nodeId) => ({ rule: "backing_passthrough" as TraceRule, nodeId })),
          ];
          if (!prev) {
            passed.set(e.from, {
              drop: d,
              step: depth + 1,
              via: e.id,
              inputs: { s, dropA: drop },
              paths: 1,
              trail: trailHere,
            });
          } else {
            prev.drop += d;
            prev.paths += 1;
            if (depth + 1 < prev.step) {
              Object.assign(prev, { step: depth + 1, via: e.id, inputs: { s, dropA: drop }, trail: trailHere });
            }
          }
          const o = origins.get(e.from) ?? new Set<NodeId>();
          for (const n of trail) o.add(n);
          o.add(e.from);
          origins.set(e.from, o);
          onPath.add(e.from);
          walk(e.from, d, depth + 1, [...trail, e.from]);
          onPath.delete(e.from);
        }
      };
      walk(asset.id, x, 0, [asset.id]);
      for (const [id, p] of [...passed.entries()].sort((a, b) => cmp(a[0], b[0]))) {
        const drop = Math.min(1, p.drop);
        putStep({
          step: p.step,
          nodeId: id,
          viaEdgeId: p.via,
          rule: "backing_passthrough",
          lossShare: drop,
          usdBase: "attributed",
          formula: p.paths > 1 ? "drop(B) = min(1, Σ paths Π s × drop(A))" : "drop(B) = s × drop(A)",
          inputs: p.paths > 1 ? { paths: p.paths, dropA: x } : p.inputs,
        });
        hitAsset(id, {
          drop,
          step: p.step,
          via: p.via,
          oracleFollows: "auto",
          rules: new Set<TraceRule>(["shock_origin", "backing_passthrough"]),
          origins: origins.get(id) ?? new Set([id]),
          trail: p.trail,
        });
      }
      return;
    }

    if (shock.type === "oracle_failure") {
      const oracle = need(shock.oracleId, ["oracle"], "oracleId");
      putStep({
        step: 0,
        nodeId: oracle.id,
        viaEdgeId: null,
        rule: "shock_origin",
        lossShare: 1,
        lossShareHigh: 1,
        usdBase: "attributed",
        formula: "oracle fails: borrowable liquidity is drained; bound: the whole supply",
        inputs: {},
      });
      for (const e of into(oracle.id, "priced_by")) {
        const market = nodes.get(e.from);
        if (!market) continue;
        if (market.flags.includes("pooled-estimate")) {
          skip(market.id, "pooledOracle");
          continue;
        }
        const S = market.attrs.supplyUsd?.v ?? null;
        const B = market.attrs.borrowUsd?.v ?? null;
        // C-18: a mispriced oracle lets anyone borrow the free liquidity (S − B) against worthless collateral;
        // the whole supply S stays the upper bound (existing loans go bad too).
        const drained = S !== null && B !== null && S > 0 ? clamp01((S - B) / S) : 1;
        push(marketFlows, market.id, {
          tri: { v: drained, low: drained, high: 1 },
          step: 1,
          via: e.id,
          rules: new Set<TraceRule>(["shock_origin", "market_drain_bound"]),
          origins: new Set([oracle.id, market.id]),
          inputs: S !== null && B !== null ? { S, B } : { S: S ?? 0 },
          trail: [
            { rule: "shock_origin", nodeId: oracle.id },
            { rule: "market_drain_bound", nodeId: market.id },
          ],
        });
      }
      return;
    }

    const target = need(shock.nodeId, ["venue", "market", "protocol", "curator", "position"], "nodeId");
    const p = shock.lossPct;
    putStep({
      step: 0,
      nodeId: target.id,
      viaEdgeId: null,
      rule: "venue_failure",
      lossShare: p,
      usdBase: target.type === "protocol" || target.type === "curator" ? "attributed" : usdOf(target.id),
      formula: "lossPct",
      inputs: { lossPct: p },
    });
    const base = {
      step: 0,
      via: null,
      rules: new Set<TraceRule>(["venue_failure"]),
      origins: new Set([target.id]),
      trail: [{ rule: "venue_failure" as TraceRule, nodeId: target.id }],
    };
    if (target.type === "venue") push(venueFlows, target.id, { ...base, tri: tri(p), kind: "failure" });
    else if (target.type === "market") push(marketFlows, target.id, { ...base, tri: tri(p) });
    else if (target.type === "position") push(positionFlows, target.id, { ...base, tri: tri(p) });
    else {
      const kind = target.type === "protocol" ? "runs_on" : "curated_by";
      for (const e of into(target.id, kind)) {
        const from = nodes.get(e.from);
        if (!from) continue;
        const flow = {
          tri: tri(p),
          step: 1,
          via: e.id,
          rules: new Set(base.rules),
          origins: new Set([target.id]),
          trail: extend(base.trail, "venue_failure", from.id),
        };
        if (from.type === "venue") {
          push(venueFlows, from.id, { ...flow, kind: "failure" });
          putStep({
            step: 1,
            nodeId: from.id,
            viaEdgeId: e.id,
            rule: "venue_failure",
            lossShare: p,
            usdBase: usdOf(from.id),
            formula: "lossPct",
            inputs: { lossPct: p },
          });
        } else if (from.type === "position") {
          push(positionFlows, from.id, flow);
        }
      }
    }
  }

  // ── 2. asset hits → denominations and collateral ────────────────────────────────────────
  for (const [assetId, hit] of [...assetHits.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const d = hit.drop;
    if (d <= 0) continue;
    for (const e of into(assetId, "denominated_in")) {
      const from = nodes.get(e.from);
      if (!from) continue;
      const flow: Flow = {
        tri: tri(d),
        step: hit.step + 1,
        via: e.id,
        rules: new Set<TraceRule>([...hit.rules, "direct_revaluation"]),
        origins: new Set([...hit.origins, from.id]),
        trail: extend(hit.trail, "direct_revaluation", from.id),
      };
      if (from.type === "venue") push(venueFlows, from.id, { ...flow, kind: "direct" });
      else if (from.type === "position") push(positionFlows, from.id, flow);
      putStep({
        step: flow.step,
        nodeId: from.id,
        viaEdgeId: e.id,
        rule: "direct_revaluation",
        lossShare: d,
        usdBase: usdOf(from.id),
        formula: from.type === "position" ? "valueUsd × drop" : "drop",
        inputs: from.type === "position" ? { valueUsd: usdOf(from.id), drop: d } : { drop: d },
      });
    }
    for (const e of into(assetId, "collateralized_by")) {
      const market = nodes.get(e.from);
      if (!market) continue;
      if (market.flags.includes("pooled-estimate")) {
        const poolId = market.attrs.poolId;
        const g = poolId ? groups.get(poolId) : undefined;
        if (g?.collateralUsd?.v && g.debtUsd?.v != null && g.liquidationThreshold?.v) {
          for (const a of into(market.id, "allocates_to")) {
            const share = a.share?.v ?? 0;
            const prev = pooledHits.get(a.from) ?? { drop: 0, step: hit.step + 1, hits: [] };
            prev.drop += share * d;
            prev.step = Math.min(prev.step, hit.step + 1);
            prev.hits.push({ hit, market: market.id, edge: e.id, poolId: g.id });
            pooledHits.set(a.from, prev);
          }
          continue;
        }
        skip(market.id, "pooled");
        continue;
      }
      const follows = hit.oracleFollows === "auto" ? oracleFollowsByKind(market.attrs.oracleKind) : hit.oracleFollows;
      const res = marketBadDebt(
        d,
        follows,
        {
          S: market.attrs.supplyUsd?.v ?? null,
          B: market.attrs.borrowUsd?.v ?? null,
          V: market.attrs.collateralUsd?.v ?? null,
          L: market.attrs.lltv?.v ?? null,
        },
        assumptions,
      );
      if (!res) {
        skip(market.id, "missing");
        continue;
      }
      if (follows && res.tri.high > 0) skip(market.id, "dex");
      push(marketFlows, market.id, {
        tri: res.tri,
        step: hit.step + 1,
        via: e.id,
        rules: new Set<TraceRule>([...hit.rules, "market_bad_debt"]),
        origins: new Set([...hit.origins, market.id]),
        inputs: res.inputs,
        trail: extend(hit.trail, "market_bad_debt", market.id),
      });
      if (res.tri.high > 0) {
        putStep({
          step: hit.step + 1,
          nodeId: market.id,
          viaEdgeId: e.id,
          rule: "market_bad_debt",
          lossShare: res.tri.v,
          lossShareHigh: res.tri.high,
          usdBase: usdOf(market.id),
          formula: res.formula,
          inputs: res.inputs,
        });
      }
    }
  }

  // ── 2b. pooled bound (C-25, R-8): aggregate bad debt of a shared pool, spread over borrowed reserves ─
  for (const [venueId, ph] of [...pooledHits.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    const first = ph.hits[0];
    const g = first ? groups.get(first.poolId) : undefined;
    const u = nodes.get(venueId)?.attrs.utilization?.v ?? null;
    if (!first || !g || u === null) {
      for (const h of ph.hits) skip(h.market, "pooled");
      continue;
    }
    const C = g.collateralUsd?.v as number;
    const D = g.debtUsd?.v as number;
    const LT = g.liquidationThreshold?.v as number;
    const d = clamp01(ph.drop);
    const eta = assumptions.liquidationEfficiency;
    const ratio = (badDebt: number) => (D > 0 ? Math.min(1, Math.max(0, badDebt) / D) : 0);
    const central = ratio(D - C * (1 - d) * eta);
    const low = Math.min(central, ratio(D - C * (1 - d)));
    const high = Math.max(central, D > 0 ? clamp01(1 - ((1 - d) * eta) / LT) : 0);
    const t: Tri = { v: central * u, low: low * u, high: high * u };
    skip(venueId, "pooledBound");
    if (t.high <= 0) continue;
    const inputs = { C, D, LT, d, eta, u };
    const rules = new Set<TraceRule>();
    const origins = new Set<NodeId>([venueId]);
    for (const h of ph.hits) {
      for (const r of h.hit.rules) rules.add(r);
      for (const o of h.hit.origins) origins.add(o);
      origins.add(h.market);
    }
    rules.add("market_bad_debt");
    const main = [...ph.hits].sort((a, b) => b.hit.drop - a.hit.drop || cmp(a.market, b.market))[0] ?? first;
    push(venueFlows, venueId, {
      tri: t,
      step: ph.step,
      via: main.edge,
      rules,
      origins,
      inputs,
      trail: extend(extend(main.hit.trail, "market_bad_debt", main.market), "market_bad_debt", venueId),
      kind: "direct",
    });
    putStep({
      step: ph.step,
      nodeId: venueId,
      viaEdgeId: main.edge,
      rule: "market_bad_debt",
      lossShare: t.v,
      lossShareHigh: t.high,
      usdBase: usdOf(venueId),
      formula:
        "pooled bound: d = Σ wᵢ·xᵢ; v = max(0, D − C·(1−d)·η) ÷ D × u; high = D·max(0, 1 − (1−d)·η ÷ LT) ÷ D × u; low: η = 1",
      inputs,
    });
  }

  // ── 3. markets → venues (vault socialization) ───────────────────────────────────────────
  for (const [marketId, flows] of [...marketFlows.entries()].sort((a, b) => cmp(a[0], b[0]))) {
    for (const flow of flows) {
      if (flow.tri.high <= 0) continue;
      if (flow.rules.has("market_drain_bound")) {
        putStep({
          step: flow.step,
          nodeId: marketId,
          viaEdgeId: flow.via,
          rule: "market_drain_bound",
          lossShare: flow.tri.v,
          lossShareHigh: flow.tri.high,
          usdBase: usdOf(marketId),
          formula: "(S − B) / S drained; bound: S",
          inputs: flow.inputs ?? {},
        });
      }
    }
    const live = flows.filter((f) => f.tri.high > 0);
    const total = compose(live.map((f) => f.tri));
    if (total.high <= 0) continue;
    const fitted = fitFlows(live, total);
    for (const e of into(marketId, "allocates_to")) {
      const venue = nodes.get(e.from);
      if (venue?.type !== "venue") continue;
      const s = e.share?.v ?? 0;
      const tvl = venue.attrs.tvlUsd?.v ?? 0;
      for (const flow of fitted) {
        push(venueFlows, venue.id, {
          tri: scale(flow.tri, s),
          step: flow.step + 1,
          via: e.id,
          rules: new Set<TraceRule>([...flow.rules, "vault_socialization"]),
          origins: new Set([...flow.origins, venue.id]),
          inputs: { allocationUsd: round12(s * tvl), lossShareMarket: total.v, tvlUsd: tvl },
          trail: extend(flow.trail, "vault_socialization", venue.id),
          kind: "market",
        });
      }
    }
  }

  // ── 4. venues → positions ───────────────────────────────────────────────────────────────
  const firstFlow = <F extends Flow>(flows: F[]): F | undefined =>
    [...flows].sort((a, b) => a.step - b.step || cmp(a.via ?? "", b.via ?? ""))[0];
  const venueTotals = new Map<NodeId, { tri: Tri; step: number; flows: Flow[] }>();
  for (const [venueId, flows] of venueFlows) {
    const live = flows.filter((f) => f.tri.high > 0);
    if (live.length === 0) continue;
    const market = live.filter((f) => f.kind === "market");
    if (market.length > 0) {
      const first = firstFlow(market) as Flow;
      putStep({
        step: first.step,
        nodeId: venueId,
        viaEdgeId: first.via,
        rule: "vault_socialization",
        lossShare: Math.min(
          1,
          market.reduce((a, f) => a + f.tri.v, 0),
        ),
        lossShareHigh: Math.min(
          1,
          market.reduce((a, f) => a + f.tri.high, 0),
        ),
        usdBase: usdOf(venueId),
        formula: "Σ allocation_m × lossShare_m / TVL",
        inputs: first.inputs ?? {},
      });
    }
    const blocks = [...(market.length > 0 ? [sumTri(market.map((f) => f.tri))] : [])];
    for (const f of live) if (f.kind !== "market") blocks.push(f.tri);
    const total = compose(blocks);
    venueTotals.set(venueId, { tri: total, step: Math.min(...live.map((f) => f.step)), flows: fitFlows(live, total) });
  }

  const positionResults = snapshot.positions.map((pos) => {
    const value = pos.valueUsd.v ?? 0;
    const flows: Flow[] = (positionFlows.get(pos.nodeId) ?? []).filter((f) => f.tri.high > 0);
    if (pos.venueId) {
      const vt = venueTotals.get(pos.venueId);
      const deposit = (edgesFrom.get(pos.nodeId) ?? []).find((e) => e.kind === "deposits_into");
      if (vt && vt.tri.high > 0) {
        for (const f of vt.flows) {
          flows.push({
            ...f,
            step: f.step + 1,
            via: deposit?.id ?? null,
            rules: new Set<TraceRule>([...f.rules, "position_loss"]),
            trail: extend(f.trail, "position_loss", pos.nodeId),
          });
        }
        putStep({
          step: vt.step + 1,
          nodeId: pos.nodeId,
          viaEdgeId: deposit?.id ?? null,
          rule: "position_loss",
          lossShare: vt.tri.v,
          lossShareHigh: vt.tri.high,
          usdBase: value,
          formula: "valueUsd × lossShare_venue",
          inputs: { valueUsd: value, lossShareVenue: vt.tri.v },
        });
      }
    } else {
      const viaProtocol = flows.filter((f) => f.step > 0 && f.rules.has("venue_failure") && f.rules.size === 1);
      if (viaProtocol.length > 0) {
        const first = firstFlow(viaProtocol) as Flow;
        const lossShare = compose(viaProtocol.map((f) => f.tri)).v;
        putStep({
          step: first.step,
          nodeId: pos.nodeId,
          viaEdgeId: first.via,
          rule: "position_loss",
          lossShare,
          usdBase: value,
          formula: "valueUsd × lossPct",
          inputs: { valueUsd: value, lossPct: lossShare },
        });
        for (const f of viaProtocol) {
          f.rules.add("position_loss");
          f.trail = extend(f.trail, "position_loss", pos.nodeId);
        }
      }
    }
    const ownBlocks = (positionFlows.get(pos.nodeId) ?? []).filter((f) => f.tri.high > 0).map((f) => f.tri);
    const venueBlock = pos.venueId ? venueTotals.get(pos.venueId)?.tri : undefined;
    const share = compose(venueBlock && venueBlock.high > 0 ? [venueBlock, ...ownBlocks] : ownBlocks);
    const fittedFlows = fitFlows(flows, share);
    flows.splice(0, flows.length, ...fittedFlows);
    const raw = sumTri(flows.map((f) => f.tri));
    const rules = new Set<TraceRule>();
    for (const f of flows) for (const r of f.rules) rules.add(r);
    return { pos, value, flows, raw, share, rules };
  });

  // ── 5. attribution of position losses to the nodes they passed (asset and origin steps) ─
  const attributed = new Map<NodeId, number>();
  const attributedHigh = new Map<NodeId, number>();
  for (const r of positionResults) {
    const k = r.raw.v > 0 ? r.share.v / r.raw.v : 0;
    const kh = r.raw.high > 0 ? r.share.high / r.raw.high : 0;
    for (const f of r.flows) {
      const usd = r.value * f.tri.v * k;
      const usdHigh = r.value * f.tri.high * kh;
      for (const o of f.origins) {
        if (usd > 0) attributed.set(o, (attributed.get(o) ?? 0) + usd);
        if (usdHigh > 0) attributedHigh.set(o, (attributedHigh.get(o) ?? 0) + usdHigh);
      }
    }
  }

  const trace: TraceStep[] = [...steps.values()]
    .map(({ usdBase, lossShareHigh, ...s }) => {
      const high = Math.max(s.lossShare, lossShareHigh ?? s.lossShare);
      const lossUsd = round12(
        Math.max(0, usdBase === "attributed" ? (attributed.get(s.nodeId) ?? 0) : usdBase * s.lossShare),
      );
      const lossUsdHigh = round12(
        Math.max(lossUsd, usdBase === "attributed" ? (attributedHigh.get(s.nodeId) ?? 0) : usdBase * high),
      );
      return {
        ...s,
        lossShare: round12(Math.min(1, Math.max(0, s.lossShare))),
        lossUsd,
        inputs: Object.fromEntries(Object.entries(s.inputs).map(([k, v]) => [k, round12(v)])),
        lossUsdHigh,
      };
    })
    .sort((a, b) => a.step - b.step || cmp(a.nodeId, b.nodeId) || cmp(a.rule, b.rule));

  // ── 6. not-modelled dollars (C-25, R-8) ─────────────────────────────────────────────────
  const venueShareIn = (venueId: NodeId, target: NodeId): number => {
    if (venueId === target) return 1;
    return (edgesFrom.get(venueId) ?? [])
      .filter((e) => e.kind === "allocates_to" && e.to === target)
      .reduce((a, e) => a + (e.share?.v ?? 0), 0);
  };
  const gaps = [...notModelled.values()].filter((n) => !NOT_MODELLED_CODE[n.kind].caveat);
  const exposedOf = (pos: Snapshot["positions"][number]): number => {
    const value = pos.valueUsd.v ?? 0;
    if (!pos.venueId || value <= 0) return 0;
    const share = gaps.reduce((a, g) => a + venueShareIn(pos.venueId as NodeId, g.nodeId), 0);
    return round12(value * Math.min(1, share));
  };
  const positionsOf = (nodeId: NodeId): string[] =>
    snapshot.positions
      .filter((p) => p.nodeId === nodeId || (p.venueId !== null && venueShareIn(p.venueId, nodeId) > 0))
      .map((p) => p.id)
      .sort(cmp);

  const totalValue = snapshot.totals.valueUsd.v ?? 0;
  const positions = positionResults.map((r) => {
    const lossUsd: Range = {
      v: round12(r.value * r.share.v),
      low: round12(r.value * r.share.low),
      high: round12(r.value * r.share.high),
    };
    const shareOf = (usd: number, raw: number) => round12(r.value > 0 ? usd / r.value : raw);
    const lossShare: Range = {
      v: shareOf(lossUsd.v, r.share.v),
      low: shareOf(lossUsd.low, r.share.low),
      high: shareOf(lossUsd.high, r.share.high),
    };
    const main = [...r.flows].sort((a, b) => b.tri.high - a.tri.high || a.step - b.step)[0];
    return {
      positionId: r.pos.id,
      lossUsd,
      lossShare,
      rules: RULE_ORDER.filter((rule) => r.rules.has(rule)),
      exposedNotModelledUsd: exposedOf(r.pos),
      path: lossUsd.high > 0 && main ? extend(main.trail, "position_loss", r.pos.nodeId) : [],
    };
  });
  const sum = (k: keyof Range) => round12(positions.reduce((a, p) => a + p.lossUsd[k], 0));
  const totalLossUsd: Range = { v: sum("v"), low: sum("low"), high: sum("high") };
  const ratio = (x: number) => (totalValue > 0 ? round12(x / totalValue) : 0);
  const notModelledUsd = round12(positions.reduce((a, p) => a + p.exposedNotModelledUsd, 0));
  const affectedUsd = round12(
    positionResults.filter((_, i) => (positions[i]?.lossUsd.high ?? 0) > 0).reduce((a, r) => a + r.value, 0),
  );
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  const resultKind: NonNullable<StressResult["resultKind"]> =
    totalLossUsd.high <= 0 && notModelledUsd > 0
      ? "not-modelled"
      : near(totalLossUsd.low, totalLossUsd.v) && near(totalLossUsd.v, totalLossUsd.high)
        ? "point"
        : totalLossUsd.v <= 0 && totalLossUsd.high > 0
          ? "bound"
          : "range";
  const has = (rule: TraceRule) => trace.some((t) => t.rule === rule);
  const badDebt = trace.filter((t) => t.rule === "market_bad_debt" && !("C" in t.inputs));
  const liquidating = badDebt.some((t) => "eta" in t.inputs);
  const pooledBound = [...notModelled.values()].some((n) => n.kind === "pooledBound");
  const eta = `${Math.round(assumptions.liquidationEfficiency * 100)}%`;
  const profile = assumptions.ltvProfile === "at-lltv" ? "borrowers at the limit" : "average borrower health";
  const basis =
    resultKind === "point"
      ? { low: "as specified", v: "as specified", high: "as specified" }
      : {
          low:
            liquidating || pooledBound ? "liquidators recover 100% of the collateral" : `${profile}, no liquidations`,
          v:
            liquidating || pooledBound
              ? `liquidators recover ${eta}; ${profile}${pooledBound ? "; the shared pool at its average health" : ""}`
              : badDebt.length > 0
                ? `${profile}; the oracle does not follow the price, so nothing is liquidated`
                : "as specified",
          high: pooledBound
            ? "every borrower in the pool at the liquidation threshold"
            : has("market_drain_bound")
              ? "the whole supply of the market is lost"
              : "borrowers at the liquidation limit",
        };

  return {
    snapshotId: snapshot.id,
    shocks: request.shocks,
    assumptions,
    totalLossUsd,
    totalLossShare: { v: ratio(totalLossUsd.v), low: ratio(totalLossUsd.low), high: ratio(totalLossUsd.high) },
    positions,
    trace,
    notModelled: [...notModelled.values()]
      .map(({ nodeId, reason, kind }) => {
        const portfolioWide = nodes.get(nodeId)?.type === "wallet";
        return {
          nodeId,
          reason,
          code: NOT_MODELLED_CODE[kind].code,
          usd: portfolioWide ? null : round12(usdOf(nodeId)),
          positionIds: portfolioWide ? [] : positionsOf(nodeId),
        };
      })
      .sort((a, b) => cmp(a.nodeId, b.nodeId) || cmp(a.reason, b.reason)),
    resultKind,
    basis,
    affectedUsd,
    unaffectedUsd: round12(Math.max(0, totalValue - affectedUsd)),
    notModelledUsd,
  };
}
