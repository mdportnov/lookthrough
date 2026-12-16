// Replay-only signal rules (C-37, docs/phase2-spec.md §6.4): `oracle-market-divergence` and `vault-lost-assets`.
// Thresholds come from the dataset's pre-registered rules.json, never from constants here. Pure: no I/O.
import type { CollectInputs, NodeId, ReplayRules, Signal, Snapshot } from "@lookthrough/schema";
import { cmp } from "./labels.ts";

export const ORACLE_MARKET_DIVERGENCE = "oracle-market-divergence";
export const VAULT_LOST_ASSETS = "vault-lost-assets";

/** Fact id of a market's oracle price in USD per collateral token, as the frame builder writes it. */
export const oracleUsdFact = (chainId: number, marketKey: string) => `market:${chainId}:${marketKey}.oraclePriceUsd`;

const pct = (x: number) => `${Number((x * 100).toFixed(2))}%`;
const usd = (x: number) => `$${x >= 100 ? x.toFixed(2) : x.toPrecision(4)}`;
const clip = (t: string, n = 60) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);

function threshold(rules: ReplayRules, code: string, name: string): number | null {
  const v = rules.rules.find((r) => r.code === code)?.thresholds[name];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * Signals of the replay-only rules for one frame. A rule that is not listed in `rules` emits nothing.
 * - oracle-market-divergence: |oracle − market| / market above `divergence` (3) or `criticalDivergence` (4), for the
 *   collateral of each market the vault allocates to; both prices required (two-source principle, PRD §5.5).
 * - vault-lost-assets: lostAssets / totalAssets above `lostShare` (4).
 */
export function replayRuleSignals(inputs: CollectInputs, snapshot: Snapshot, rules: ReplayRules): Signal[] {
  const out: Signal[] = [];
  const nodes = new Map(snapshot.graph.nodes.map((n) => [n.id, n]));
  const total = snapshot.totals.valueUsd.v ?? 0;
  const share = (x: number | null) => (x === null || total <= 0 ? null : x / total);
  const positionsOf = (chainId: number, venue: string) =>
    inputs.positions
      .filter((p) => p.chainId === chainId && p.venueAddress === venue)
      .map((p) => p.id)
      .sort(cmp);

  const div = threshold(rules, ORACLE_MARKET_DIVERGENCE, "divergence");
  const divCritical = threshold(rules, ORACLE_MARKET_DIVERGENCE, "criticalDivergence");
  if (div !== null) {
    for (const v of inputs.venues) {
      for (const a of v.allocations) {
        if (!a.market || (a.allocationUsd.v ?? 0) <= 0) continue;
        const m = inputs.markets.find((x) => x.chainId === v.chainId && x.key === a.market);
        if (!m) continue;
        const oracleFact = inputs.facts[oracleUsdFact(m.chainId, m.key)];
        const market = inputs.marketPrices?.[`${m.chainId}:${m.collateralAssetAddress}`];
        const oracle = typeof oracleFact?.value === "number" ? oracleFact.value : null;
        if (oracle === null || !market || market.v === null || market.v <= 0) continue;
        const d = Math.abs(oracle - market.v) / market.v;
        if (d <= div) continue;
        const id: NodeId = `market:${m.chainId}:${m.key}`;
        const node = nodes.get(id);
        const exposed = node?.usd.v ?? null;
        const name = node?.shortLabel ?? node?.label ?? m.label;
        out.push({
          level: "alarm",
          code: ORACLE_MARKET_DIVERGENCE,
          text: `${m.label}: the market oracle prices the collateral at ${usd(oracle)}, the market at ${usd(market.v)} (${pct(d)} apart). Liquidations follow the oracle, so a fall the oracle does not show becomes bad debt.`,
          nodeId: id,
          f: oracleFact?.id ?? null,
          category: "risk",
          severity: divCritical !== null && d > divCritical ? 4 : 3,
          title: clip(`${name}: oracle ${pct(d)} off market`),
          positionIds: positionsOf(v.chainId, v.address),
          usd: exposed,
          share: share(exposed),
          helpId: "signals",
        });
      }
    }
  }

  const lostShare = threshold(rules, VAULT_LOST_ASSETS, "lostShare");
  if (lostShare !== null) {
    for (const v of inputs.venues) {
      const lost = v.lostAssetsUsd?.v ?? null;
      const tvl = v.tvlUsd.v;
      if (lost === null || tvl === null || tvl <= 0 || lost / tvl <= lostShare) continue;
      const id: NodeId = `venue:${v.chainId}:${v.address}`;
      const node = nodes.get(id);
      const exposed = node?.usd.v ?? null;
      const s = lost / tvl;
      out.push({
        level: "alarm",
        code: VAULT_LOST_ASSETS,
        text: `${v.label} reports lost assets of ${pct(s)} of its total assets. The share price does not show this loss: the last depositors to leave carry it.`,
        nodeId: id,
        f: v.lostAssetsUsd?.f ?? null,
        category: "risk",
        severity: 4,
        title: clip(`${node?.shortLabel ?? v.label}: ${pct(s)} lost, not in price`),
        positionIds: positionsOf(v.chainId, v.address),
        usd: exposed,
        share: share(exposed),
        helpId: "signals",
      });
    }
  }
  return out;
}
