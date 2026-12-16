import type { Shock, StressPreset, StressResult, TraceRule } from "@lookthrough/schema";
import { shockTarget } from "../data/match.ts";
import { formatPct, formatUsd } from "./format.ts";
import { displayName } from "./names.ts";
import type { SnapshotIndex } from "./snapshot-index.ts";

export type Family = "collateral-drop" | "collateral-break" | "stable-depeg" | "venue-failure" | "oracle-failure";

export const FAMILY_LABEL: Record<Family, string> = {
  "collateral-drop": "Collateral falls",
  "collateral-break": "Collateral breaks",
  "stable-depeg": "A stablecoin you hold depegs",
  "venue-failure": "A venue fails",
  "oracle-failure": "An oracle fails",
};

export const FAMILY_HELP: Record<Family, string> = {
  "collateral-drop": "family-collateral-drop",
  "collateral-break": "family-collateral-break",
  "stable-depeg": "family-stable-depeg",
  "venue-failure": "family-venue-failure",
  "oracle-failure": "family-oracle-failure",
};

export type Scenario = StressPreset & {
  family: Family;
  rationale: string;
  targets: { nodeId: string; label: string }[];
  /** true when family / rationale / title come from the web fallback, not the engine (R-7) */
  derived: boolean;
};

type PresetV2 = StressPreset & { family?: Family; rationale?: string; targets?: { nodeId: string; label: string }[] };

export function familyOf(shocks: Shock[], index?: SnapshotIndex): Family {
  const s = shocks[0];
  if (!s) return "venue-failure";
  if (s.type === "venue_failure") return "venue-failure";
  if (s.type === "oracle_failure") return "oracle-failure";
  if (s.type === "asset_default") return "stable-depeg";
  const node = index?.node(s.assetId);
  const weak = node?.flags.some((f) => f === "unknown-backing" || f === "loop" || f === "fixed-oracle");
  return s.dropPct >= 0.7 || weak ? "collateral-break" : "collateral-drop";
}

function denomSymbols(index: SnapshotIndex): Set<string> {
  const out = new Set<string>();
  for (const p of index.snapshot.positions) {
    const sym = index.node(p.denomAssetId)?.symbol;
    if (sym) out.add(sym.toUpperCase());
  }
  return out;
}

function rowShare(index: SnapshotIndex, axis: "collateral" | "denomination" | "venue", nodeId: string): number | null {
  return index.axis(axis)?.rows.find((r) => r.nodeId === nodeId)?.shareOfPortfolio.v ?? null;
}

export function shortTarget(index: SnapshotIndex, id: string): string {
  return displayName(index.node(id), id).short;
}

function derivedTitle(p: StressPreset, family: Family, index: SnapshotIndex): string {
  const s = p.request.shocks[0];
  if (!s) return p.title;
  if (family === "stable-depeg" && s.type === "asset_default") {
    return `${shortTarget(index, s.assetId)} trades at $${s.recovery.toFixed(2)}`;
  }
  if ((family === "collateral-drop" || family === "collateral-break") && s.type === "asset_price") {
    const names = p.request.shocks.map((x) => shortTarget(index, shockTarget(x)));
    const verb = family === "collateral-break" ? "loses" : "falls";
    return `${names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]} ${verb} ${Math.round(s.dropPct * 100)}%`;
  }
  if (family === "venue-failure" && s.type === "venue_failure") return `${shortTarget(index, s.nodeId)} fails`;
  return p.title;
}

function derivedRationale(p: StressPreset, family: Family, index: SnapshotIndex): string {
  const s = p.request.shocks[0];
  if (!s) return p.description;
  const id = shockTarget(s);
  const name = shortTarget(index, id);
  if (family === "collateral-drop" || family === "collateral-break") {
    const share = rowShare(index, "collateral", id);
    if (share !== null) return `${formatPct(share)} of your portfolio is lent against ${name}.`;
  }
  if (family === "stable-depeg") {
    const share = p.request.shocks.reduce((a, x) => a + (rowShare(index, "denomination", shockTarget(x)) ?? 0), 0);
    if (share > 0) return `${formatPct(share)} of your portfolio is deposited in ${name}.`;
  }
  if (family === "venue-failure") {
    const share = rowShare(index, "venue", id);
    if (share !== null) return `Your largest venue: ${formatPct(share)} of the portfolio.`;
  }
  return p.description;
}

/**
 * Presets in the lender's frame (§3.4.1). Engine fields win (R-7); until then a fallback hides collateral
 * scenarios that shock an asset the user deposits (F5) and rewords titles. The demo keeps its four presets.
 */
export function toScenarios(presets: StressPreset[], index: SnapshotIndex): Scenario[] {
  const denoms = denomSymbols(index);
  const out: Scenario[] = [];
  for (const raw of presets as PresetV2[]) {
    if (raw.family && raw.rationale) {
      out.push({
        ...raw,
        family: raw.family,
        rationale: raw.rationale,
        targets:
          raw.targets ??
          raw.request.shocks.map((s) => ({ nodeId: shockTarget(s), label: shortTarget(index, shockTarget(s)) })),
        derived: false,
      });
      continue;
    }
    const family = familyOf(raw.request.shocks, index);
    if (!index.snapshot.synthetic && (family === "collateral-drop" || family === "collateral-break")) {
      const hitsDeposit = raw.request.shocks.some(
        (s) => s.type === "asset_price" && denoms.has((index.node(s.assetId)?.symbol ?? "").toUpperCase()),
      );
      if (hitsDeposit) continue;
    }
    out.push({
      ...raw,
      title: index.snapshot.synthetic ? raw.title : derivedTitle(raw, family, index),
      family,
      rationale: derivedRationale(raw, family, index),
      targets: raw.request.shocks.map((s) => ({ nodeId: shockTarget(s), label: shortTarget(index, shockTarget(s)) })),
      derived: true,
    });
  }
  return out;
}

/* ------------------------------------------------------------- results */

export type ResultKind = "point" | "range" | "bound" | "not-modelled";

type ResultV2 = Omit<StressResult, "notModelled" | "positions"> & {
  resultKind?: ResultKind;
  basis?: { low: string; v: string; high: string };
  notModelledUsd?: number;
  affectedUsd?: number;
  unaffectedUsd?: number;
  notModelled: (StressResult["notModelled"][number] & { usd?: number | null; code?: string; positionIds?: string[] })[];
  positions: (StressResult["positions"][number] & {
    exposedNotModelledUsd?: number;
    path?: { rule: TraceRule; nodeId: string }[];
  })[];
};

const EPS = 0.005;

/** §3.4.4: which headline form applies (engine `resultKind` wins; R-8). */
export function resultKind(r: StressResult): ResultKind {
  const own = (r as unknown as ResultV2).resultKind;
  if (own) return own;
  const { low, v, high } = r.totalLossUsd;
  const nm = notModelledUsd(r);
  if (high < EPS && (nm ?? 0) > 0) return "not-modelled";
  if (high < EPS && nm === null && pooledNotModelled(r)) return "not-modelled";
  if (Math.abs(high - low) < EPS && Math.abs(v - low) < EPS) return "point";
  if (v < EPS && high > EPS) return "bound";
  return "range";
}

function pooledNotModelled(r: StressResult): boolean {
  return r.notModelled.some((n) => /shared|pool/i.test(n.reason));
}

export function notModelledUsd(r: StressResult): number | null {
  const own = (r as unknown as ResultV2).notModelledUsd;
  return typeof own === "number" ? own : null;
}

export function notModelledItems(r: StressResult) {
  return (r as unknown as ResultV2).notModelled;
}

export function positionPath(r: StressResult, positionId: string) {
  return (r as unknown as ResultV2).positions.find((p) => p.positionId === positionId)?.path ?? null;
}

export function exposedNotModelled(r: StressResult, positionId: string): number {
  return (r as unknown as ResultV2).positions.find((p) => p.positionId === positionId)?.exposedNotModelledUsd ?? 0;
}

/** What each end of the range assumes (§3.4.4); engine `basis` wins. */
export function basis(r: StressResult): { low: string; v: string; high: string } {
  const own = (r as unknown as ResultV2).basis;
  if (own) return own;
  const drain = r.trace.some((t) => t.rule === "market_drain_bound");
  const frozen = r.shocks.some((s) => s.type === "asset_price" && s.oracleFollows === false);
  const fixedTrace = r.trace.some((t) => t.formula.includes("B − V·(1−x))") && !t.formula.includes("η"));
  return {
    low: "liquidators recover 100%",
    v: r.assumptions.ltvProfile === "at-lltv" ? "borrowers at the limit" : "average borrower health",
    high: drain || frozen || fixedTrace ? "the market is drained" : "every borrower is at the limit",
  };
}

export function lossShareText(loss: number, total: number | null): string {
  if (!total) return "";
  return `${formatPct(loss / total)} of ${formatUsd(total)}`;
}

/** One sentence per rule chain (§3.4.6). */
export function whySentence(
  rules: TraceRule[],
  ctx: { asset?: string; price?: number; venue?: string; pct?: number; markets?: number; passthrough?: string },
): string {
  const has = (r: TraceRule) => rules.includes(r);
  let s = "";
  if (has("backing_passthrough") && ctx.passthrough) s += `${ctx.passthrough} `;
  if (has("direct_revaluation"))
    s += `Deposited in ${ctx.asset ?? "the shocked asset"}, which is repriced${ctx.price !== undefined ? ` to $${ctx.price.toFixed(2)}` : ""}.`;
  else if (has("market_drain_bound")) s += "A market with a frozen oracle can be drained; the vault spreads the loss.";
  else if (has("market_bad_debt") && has("vault_socialization"))
    s += `${ctx.markets && ctx.markets > 1 ? `${ctx.markets} of the vault's markets take` : "One of the vault's markets takes"} bad debt; the vault spreads it over all depositors.`;
  else if (has("market_bad_debt")) s += "The market takes bad debt; its lenders absorb it.";
  else if (has("venue_failure")) s += `Held in ${ctx.venue ?? "the venue"}, which loses ${ctx.pct ?? 100}%.`;
  else if ((rules as string[]).includes("pooled_bound"))
    s += "Upper bound for the shared pool: every borrower at the liquidation limit.";
  return s.trim() || "Affected through the scenario's chain of rules.";
}
