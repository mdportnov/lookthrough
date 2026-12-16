import {
  type AssetKind,
  type GraphNode,
  MAX_SHOCKS,
  type NodeId,
  type PresetFamily,
  type Shock,
  type Snapshot,
  type StressPreset,
} from "@lookthrough/schema";
import { cmp } from "./labels.ts";
import { runStress } from "./stress.ts";

/** Collateral kinds a price fall applies to (R-7): wrapped tokens, LSTs and anything not a stable or a vault share. */
const DROP_KINDS: ReadonlySet<AssetKind> = new Set(["wrapped", "lst", "other"]);
/** A price group gets its preset from this share of the portfolio lent against it. */
export const GROUP_MIN_SHARE = 0.01;
/** A weak collateral gets its preset from this share. */
export const WEAK_MIN_SHARE = 0.005;
/** A second denomination family gets its own depeg preset from this share. */
export const SECOND_DEPEG_SHARE = 0.2;
export const MAX_PRESETS = 6;

const GROUP_TITLE: Record<string, string> = { eth: "ETH", btc: "BTC" };

const pct = (x: number) => `${Number((x * 100).toFixed(x < 0.1 ? 1 : 0))}%`;
const short = (n: GraphNode) => n.shortLabel ?? n.symbol ?? n.label;

/**
 * Stress presets v2 (C-25, R-7, docs/redesign.md §3.4.2): at most six, in a fixed order — ETH and BTC collateral
 * drops, a weak-collateral break, stable depegs, the largest venue (or protocol) failing, an oracle failing.
 * Collateral candidates are rows of the collateral exposure axis; an asset with the symbol of any position's
 * denomination asset is never a collateral target. Every candidate is run through the engine and dropped when it
 * moves nothing: no loss in the upper bound and no unmodelled exposure. Pure and deterministic.
 */
export function suggestPresets(snapshot: Snapshot): StressPreset[] {
  const nodes = new Map<NodeId, GraphNode>(snapshot.graph.nodes.map((n) => [n.id, n]));
  const total = snapshot.totals.valueUsd.v ?? 0;
  if (total <= 0) return [];
  const share = (usd: number) => usd / total;
  const active = snapshot.positions.filter((p) => (p.valueUsd.v ?? 0) > 0);

  const denomSymbols = new Set<string>();
  const denomIds = new Set<NodeId>();
  for (const p of active) {
    denomIds.add(p.denomAssetId);
    const n = nodes.get(p.denomAssetId);
    if (n?.symbol) denomSymbols.add(n.symbol.toLowerCase());
  }
  const isDenomination = (n: GraphNode) =>
    denomIds.has(n.id) || (!!n.symbol && denomSymbols.has(n.symbol.toLowerCase()));

  const collateralRows = (snapshot.exposure.find((a) => a.axis === "collateral")?.rows ?? [])
    .map((r) => ({ node: nodes.get(r.nodeId), usd: r.usd.v ?? 0 }))
    .filter((r): r is { node: GraphNode; usd: number } => !!r.node && r.node.type === "asset" && r.usd > 0)
    .filter((r) => !isDenomination(r.node));

  const candidates: StressPreset[] = [];
  const preset = (
    id: string,
    family: PresetFamily,
    title: string,
    rationale: string,
    description: string,
    shocks: Shock[],
    targets: GraphNode[],
  ): StressPreset => ({
    id,
    family,
    title,
    rationale,
    description,
    targets: targets.map((n) => ({ nodeId: n.id, label: short(n) })),
    request: { snapshotId: snapshot.id, shocks: shocks.slice(0, MAX_SHOCKS) },
  });

  // 1–2. price groups
  for (const group of ["eth", "btc"]) {
    const rows = collateralRows.filter(
      (r) => r.node.attrs.priceGroup === group && DROP_KINDS.has(r.node.attrs.assetKind ?? "other"),
    );
    const usd = Math.min(
      total,
      rows.reduce((a, r) => a + r.usd, 0),
    );
    if (rows.length === 0 || share(usd) < GROUP_MIN_SHARE) continue;
    const name = GROUP_TITLE[group] ?? group.toUpperCase();
    candidates.push(
      preset(
        `${group}-collateral-drop`,
        "collateral-drop",
        `${name} falls 40%`,
        `${pct(share(usd))} of your portfolio is lent against ${name}-linked collateral (${rows.length} asset${rows.length === 1 ? "" : "s"}).`,
        `Every ${name}-linked collateral asset loses 40%. Oracles react by their kind; liquidations run.`,
        rows.map((r) => ({ type: "asset_price", assetId: r.node.id, dropPct: 0.4, oracleFollows: "auto" })),
        rows.map((r) => r.node),
      ),
    );
  }

  // 3. weak collateral
  const pooledOnly = (n: GraphNode) =>
    !snapshot.graph.edges.some(
      (e) =>
        e.kind === "collateralized_by" &&
        e.to === n.id &&
        !nodes.get(e.from)?.flags.includes("pooled-estimate") &&
        (nodes.get(e.from)?.usd.v ?? 0) > 0,
    );
  const weakness = (n: GraphNode): string | null => {
    if (n.attrs.unverified || n.flags.includes("unknown-backing")) return "has no registry record";
    if (n.flags.includes("fixed-oracle")) return "is priced by a fixed oracle";
    if (n.flags.includes("nav-oracle")) return "is priced from its own NAV";
    if (n.flags.includes("loop")) return "sits in a backing loop";
    if (n.attrs.assetKind === "synthetic") return "is a synthetic asset";
    return null;
  };
  const weak = collateralRows.filter((r) => weakness(r.node) && share(r.usd) >= WEAK_MIN_SHARE);
  const pick = weak.filter((r) => !pooledOnly(r.node))[0] ?? weak[0];
  if (pick) {
    candidates.push(
      preset(
        "weak-collateral-break",
        "collateral-break",
        `${short(pick.node)} loses 80%`,
        `${short(pick.node)} backs ${pct(share(pick.usd))} of your portfolio and ${weakness(pick.node)}.`,
        `${pick.node.label} loses 80% of its value. Oracles react by their kind.`,
        [{ type: "asset_price", assetId: pick.node.id, dropPct: 0.8, oracleFollows: "auto" }],
        [pick.node],
      ),
    );
  }

  // 4. stable depeg: denomination families by registry symbol
  const families = new Map<string, { usd: number; ids: Set<NodeId>; label: string }>();
  for (const p of active) {
    const n = nodes.get(p.denomAssetId);
    if (!n) continue;
    const k = (n.symbol ?? n.id).toLowerCase();
    const f = families.get(k) ?? { usd: 0, ids: new Set<NodeId>(), label: n.symbol ?? short(n) };
    f.usd += p.valueUsd.v ?? 0;
    f.ids.add(n.id);
    families.set(k, f);
  }
  const ranked = [...families.values()]
    .filter((f) => f.ids.size > 0)
    .sort((a, b) => b.usd - a.usd || cmp(a.label, b.label));
  ranked.forEach((f, i) => {
    if (i > 1 || (i === 1 && share(f.usd) < SECOND_DEPEG_SHARE)) return;
    const ids = [...f.ids].sort(cmp);
    candidates.push(
      preset(
        i === 0 ? "stable-depeg" : "stable-depeg-2",
        "stable-depeg",
        `${f.label} trades at $0.90`,
        `${pct(share(f.usd))} of your portfolio is deposited in ${f.label}.`,
        `${f.label} recovers 90 cents on the dollar on every chain. Positions denominated in it are revalued directly.`,
        ids.map((assetId) => ({ type: "asset_default", assetId, recovery: 0.9 })),
        ids.map((id) => nodes.get(id) as GraphNode),
      ),
    );
  });

  // 5. venue (or protocol) failure
  const venues = snapshot.graph.nodes
    .filter((n) => n.type === "venue" && (n.usd.v ?? 0) > 0)
    .sort((a, b) => (b.usd.v ?? 0) - (a.usd.v ?? 0) || cmp(a.id, b.id));
  const top = venues[0];
  if (top) {
    const byProtocol = new Map<NodeId, GraphNode[]>();
    for (const e of snapshot.graph.edges) {
      const v = nodes.get(e.from);
      if (e.kind !== "runs_on" || v?.type !== "venue" || (v.usd.v ?? 0) <= 0) continue;
      byProtocol.set(e.to, [...(byProtocol.get(e.to) ?? []), v]);
    }
    const proto = [...byProtocol.entries()]
      .map(([id, vs]) => ({ node: nodes.get(id), vs, usd: vs.reduce((a, v) => a + (v.usd.v ?? 0), 0) }))
      .filter((p) => p.node && p.vs.length >= 2 && p.usd > (top.usd.v ?? 0))
      .sort((a, b) => b.usd - a.usd || cmp(a.node?.id ?? "", b.node?.id ?? ""))[0];
    if (proto?.node) {
      candidates.push(
        preset(
          "venue-failure",
          "venue-failure",
          `${proto.node.label} fails`,
          `${proto.vs.length} of your venues run on ${proto.node.label}: ${pct(share(proto.usd))} of the portfolio.`,
          `Every venue on ${proto.node.label} loses everything.`,
          [{ type: "venue_failure", nodeId: proto.node.id, lossPct: 1 }],
          [proto.node],
        ),
      );
    } else {
      candidates.push(
        preset(
          "venue-failure",
          "venue-failure",
          `${short(top)} fails`,
          `Your largest venue: ${pct(share(top.usd.v ?? 0))} of the portfolio.`,
          "Your largest venue loses everything.",
          [{ type: "venue_failure", nodeId: top.id, lossPct: 1 }],
          [top],
        ),
      );
    }
  }

  // 6. oracle failure: the largest fixed or NAV oracle on a non-pooled market with money in it
  const oracleMarkets = new Map<NodeId, GraphNode[]>();
  for (const e of snapshot.graph.edges) {
    const m = nodes.get(e.from);
    const o = nodes.get(e.to);
    if (e.kind !== "priced_by" || m?.type !== "market" || m.flags.includes("pooled-estimate")) continue;
    if ((m.usd.v ?? 0) <= 0 || (o?.attrs.oracleKind !== "fixed" && o?.attrs.oracleKind !== "nav")) continue;
    oracleMarkets.set(e.to, [...(oracleMarkets.get(e.to) ?? []), m]);
  }
  const oracle = [...oracleMarkets.entries()]
    .map(([id, ms]) => ({ node: nodes.get(id) as GraphNode, ms, usd: ms.reduce((a, m) => a + (m.usd.v ?? 0), 0) }))
    .sort((a, b) => b.usd - a.usd || cmp(a.node.id, b.node.id))[0];
  if (oracle) {
    candidates.push(
      preset(
        "oracle-failure",
        "oracle-failure",
        `${short(oracle.node)} fails`,
        `It prices ${oracle.ms.length} market${oracle.ms.length === 1 ? "" : "s"} holding ${pct(share(oracle.usd))} of your portfolio.`,
        "A fixed or NAV oracle misprices its collateral: free liquidity is drained, the whole supply is the bound.",
        [{ type: "oracle_failure", oracleId: oracle.node.id }],
        [oracle.node],
      ),
    );
  }

  return candidates
    .filter((p) => {
      const r = runStress(snapshot, p.request);
      return r.totalLossUsd.high > 0 || (r.notModelledUsd ?? 0) > 0;
    })
    .slice(0, MAX_PRESETS);
}
