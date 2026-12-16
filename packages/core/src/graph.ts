import {
  ALLOCATION_EDGE_KINDS,
  type CollectInputs,
  type CompositionRow,
  DUST_USD,
  type EdgeKind,
  type FactId,
  type Flag,
  type GraphEdge,
  type GraphGroup,
  type GraphNode,
  type IsoTime,
  type MarketInput,
  type NodeId,
  type Num,
  type OracleKind,
  type PendingChange,
  type PendingEffect,
  type Position,
  type PositionInput,
  type PositionStatus,
  REGISTRY_STALE_DAYS,
  type Registry,
  type RegistryAsset,
  type Signal,
  type SignalCategory,
  type SignalSeverity,
  type Snapshot,
  type VenueInput,
} from "@lookthrough/schema";
import { buildExit } from "./exit.ts";
import { buildExposure, type LtEdge, lookThrough, MAX_BACKING_DEPTH, TREE_KINDS } from "./exposure.ts";
import { FactStore } from "./facts.ts";
import {
  chainLabel,
  cmp,
  MAX_NAME_LENGTH,
  NODE_TYPE_ORDER,
  protocolLabel,
  sanitizeLabel,
  sortFlags,
  untrustedSymbol,
} from "./labels.ts";
import { applyYield, organicApy } from "./yield.ts";

const EDGE_KIND_ORDER: readonly EdgeKind[] = [
  "holds",
  "deposits_into",
  "allocates_to",
  "backed_by",
  "denominated_in",
  "collateralized_by",
  "priced_by",
  "issued_by",
  "curated_by",
  "runs_on",
  "lives_on",
];

type NodeDraft = Omit<GraphNode, "usd" | "flags"> & { usd?: Num; flags: Set<Flag> };
type EdgeDraft = Omit<GraphEdge, "usd"> & { usd?: Num };

const key = (chainId: number, address: string) => `${chainId}:${address}`;
const assetId = (chainId: number, address: string): NodeId => `asset:${chainId}:${address}`;
const venueId = (chainId: number, address: string): NodeId => `venue:${chainId}:${address}`;
const marketId = (chainId: number, k: string): NodeId => `market:${chainId}:${k}`;
const oracleId = (chainId: number, address: string): NodeId => `oracle:${chainId}:${address}`;

const POSITION_NODE_PROTOCOL: Record<PositionInput["protocol"], GraphNode["attrs"]["protocol"]> = {
  "aave-v3": "aave-v3",
  "morpho-vault-v1": "morpho",
  "morpho-vault-v2": "morpho",
  erc4626: "erc4626",
  erc20: "erc20",
};

const ORACLE_FOLLOWS_KINDS: ReadonlySet<OracleKind> = new Set(["market", "composite"]);
export const oracleFollowsByKind = (kind: OracleKind | undefined): boolean =>
  kind !== undefined && ORACLE_FOLLOWS_KINDS.has(kind);

function daysBetween(dateYmd: string, iso: IsoTime): number {
  return (Date.parse(iso) - Date.parse(`${dateYmd}T00:00:00Z`)) / 86_400_000;
}

/**
 * Build a full snapshot from collector output (A1 graph + exposure, A4 exit ladder, C-01…C-13).
 * Pure: no I/O. `inputs.registry`, when present, replaces `registry` (self-contained demo, C-11).
 */
export type BuildOptions = {
  /** the previous stored snapshot of the same config: share-price drops are signalled against it (C-22) */
  previous?: Snapshot | null;
};

export function buildSnapshot(
  inputs: CollectInputs,
  registry: Registry,
  now: IsoTime,
  opts: BuildOptions = {},
): Snapshot {
  const reg = inputs.registry ?? registry;
  const store = new FactStore(now, inputs.synthetic, inputs.facts);

  const regAssets = new Map(reg.assets.map((a) => [key(a.chainId, a.address), a]));
  const regOracles = new Map(reg.oracles.map((o) => [key(o.chainId, o.address), o]));
  const regCurators = new Map(reg.curators.map((c) => [key(c.chainId, c.address), c]));
  const venuesByKey = new Map(inputs.venues.map((v) => [key(v.chainId, v.address), v]));
  const marketsByKey = new Map(inputs.markets.map((m) => [key(m.chainId, m.key), m]));
  /**
   * C-16: on-chain `symbol()` of a token, used only in the label of an asset without a registry record.
   * The token contract controls it, so: printable ASCII only (anything else drops the symbol, which defeats
   * homoglyphs such as a Cyrillic "С"), at most 16 chars, and never a case-insensitive registry symbol.
   */
  const registrySymbols = new Set(reg.assets.map((a) => a.symbol.toLowerCase()));
  const tokenSymbol = (chainId: number, address: string): string | null =>
    untrustedSymbol(inputs.tokens?.[key(chainId, address)]?.symbol, registrySymbols);
  const regVenues = new Map((reg.venues ?? []).map((v) => [key(v.chainId, v.address), v]));
  /** C-24 (R-1): the short display name of an asset: registry shortName/symbol, the sanitized symbol, or a marker. */
  const assetShort = (chainId: number, address: string): string => {
    const record = regAssets.get(key(chainId, address));
    return record?.shortName ?? record?.symbol ?? tokenSymbol(chainId, address) ?? "Unknown token";
  };

  const nodes = new Map<NodeId, NodeDraft>();
  const edges = new Map<string, EdgeDraft>();
  const addNode = (n: Omit<NodeDraft, "flags"> & { flags?: Flag[] }): NodeDraft => {
    const existing = nodes.get(n.id);
    if (existing) return existing;
    const draft: NodeDraft = { ...n, flags: new Set(n.flags ?? []) };
    nodes.set(n.id, draft);
    return draft;
  };
  const addEdge = (kind: EdgeKind, from: NodeId, to: NodeId, share: Num | null, attrs: GraphEdge["attrs"] = {}) => {
    const id = `${kind}:${from}>${to}`;
    if (edges.has(id)) return edges.get(id) as EdgeDraft;
    const mode = (ALLOCATION_EDGE_KINDS as readonly string[]).includes(kind) ? "allocation" : "dependency";
    const e: EdgeDraft = { id, from, to, kind, mode, share, backEdge: false, attrs };
    edges.set(id, e);
    return e;
  };

  // ── failed sources (SourceHealth.id `{kind}:{chainId}:{address}`) ───────────────────────────
  const failedSources = inputs.sources.filter((s) => !s.ok);
  const failedTargets = new Set(
    failedSources.map((s) => s.id.match(/(\d+:0x[0-9a-f]{40})$/)?.[1]).filter((x): x is string => !!x),
  );

  // C-23 (R-5): status and order — active by value desc, then unpriced, failed, empty; ties by id
  const statusOf = (p: PositionInput): PositionStatus => {
    const v = p.valueUsd.v;
    if (v === null) {
      const failed =
        failedTargets.has(key(p.chainId, p.tokenAddress)) ||
        (p.venueAddress !== null && failedTargets.has(key(p.chainId, p.venueAddress)));
      return failed ? "failed" : "unpriced";
    }
    return Math.abs(v) < DUST_USD ? "empty" : "active";
  };
  const STATUS_RANK: Record<PositionStatus, number> = { active: 0, unpriced: 1, failed: 2, empty: 3 };
  const positionStatus = new Map(inputs.positions.map((p) => [p.id, statusOf(p)]));
  const positionsIn = [...inputs.positions].sort((a, b) => {
    const sa = positionStatus.get(a.id) as PositionStatus;
    const sb = positionStatus.get(b.id) as PositionStatus;
    return (
      STATUS_RANK[sa] - STATUS_RANK[sb] ||
      (sa === "active" ? (b.valueUsd.v ?? 0) - (a.valueUsd.v ?? 0) : 0) ||
      cmp(a.id, b.id)
    );
  });
  const priced = positionsIn.filter((p) => p.valueUsd.v !== null);

  // C-24 (R-1.4): one canonical name per venue — the registry venue name, else the adapter's sanitized name. A position
  // shows its venue's name; a label set in the config renames the position only.
  const venueLabel = new Map<string, string>();
  for (const v of inputs.venues) {
    const k = key(v.chainId, v.address);
    venueLabel.set(k, regVenues.get(k)?.name ?? v.label);
  }
  const positionLabel = (p: PositionInput) => {
    const v = p.venueAddress ? venuesByKey.get(key(p.chainId, p.venueAddress)) : undefined;
    return v && (p.label === v.label || p.label === venueLabel.get(key(v.chainId, v.address)))
      ? (venueLabel.get(key(v.chainId, v.address)) as string)
      : p.label;
  };
  // ── wallets and positions ─────────────────────────────────────────────────────────────────
  const walletTotals = new Map<string, number>();
  for (const p of positionsIn) walletTotals.set(p.wallet, (walletTotals.get(p.wallet) ?? 0) + (p.valueUsd.v ?? 0));
  const total = [...walletTotals.values()].reduce((a, b) => a + b, 0);
  const totalValue = store.derive(
    "totals.valueUsd",
    total,
    "usd",
    "valueUsd = Σ valueUsd of priced positions (unpriced and failed ones are excluded and counted)",
    priced.map((p) => p.valueUsd.f),
  );
  const walletUsd = new Map<string, Num>();
  for (const w of inputs.wallets) {
    const usd =
      inputs.wallets.length === 1
        ? totalValue
        : store.derive(
            `wallet:${w.id}.usd`,
            walletTotals.get(w.id) ?? 0,
            "usd",
            "Σ positions.valueUsd of the wallet",
            priced.filter((p) => p.wallet === w.id).map((p) => p.valueUsd.f),
          );
    walletUsd.set(w.id, usd);
    addNode({ id: `wallet:${w.id}`, type: "wallet", label: w.label, usd, depth: 0, attrs: {} });
  }
  for (const p of positionsIn) {
    addNode({
      id: `position:${p.id}`,
      type: "position",
      label: positionLabel(p),
      chainId: p.chainId,
      address: p.tokenAddress,
      usd: p.valueUsd,
      depth: 1,
      flags: failedTargets.has(key(p.chainId, p.tokenAddress)) ? ["source-error"] : [],
      attrs: { protocol: POSITION_NODE_PROTOCOL[p.protocol] },
    });
  }

  // ── venues and markets ────────────────────────────────────────────────────────────────────
  const pendingMarkets = new Set<NodeId>();
  for (const v of inputs.venues) {
    for (const pc of v.pending) if (pc.market) pendingMarkets.add(marketId(v.chainId, pc.market));
  }
  // C-23 (R-3): a venue whose composition is not read — the adapter says so, or a generic ERC-4626 vault with no
  // modelled markets whose share token is not a registry wrapper fully backed by on-chain assets
  const unmappedVenue = (v: VenueInput): boolean => {
    if (v.unmapped) return true;
    if (v.kind !== "erc4626") return false;
    if (v.allocations.some((a) => a.market && marketsByKey.has(key(v.chainId, a.market)))) return false;
    const share = regAssets.get(key(v.chainId, v.address));
    const onChain = share?.backing.filter((b) => b.target.kind === "asset").reduce((a, b) => a + b.share, 0) ?? 0;
    return onChain < 0.99;
  };
  for (const v of inputs.venues) {
    const flags: Flag[] = [];
    if (v.pooled) flags.push("pooled-estimate");
    if (v.paused) flags.push("paused");
    if (v.frozen) flags.push("frozen");
    if (v.pending.length > 0) flags.push("pending-change");
    if (failedTargets.has(key(v.chainId, v.address))) flags.push("source-error");
    const rv = regVenues.get(key(v.chainId, v.address));
    const attrs: GraphNode["attrs"] = { protocol: v.protocol, tvlUsd: v.tvlUsd };
    if (v.utilization) attrs.utilization = v.utilization;
    const url = v.url ?? rv?.url;
    const llamaRiskUrl = v.llamaRiskUrl ?? rv?.llamaRiskUrl;
    if (url) attrs.url = url;
    if (llamaRiskUrl) attrs.llamaRiskUrl = llamaRiskUrl;
    if (unmappedVenue(v)) attrs.unmapped = true;
    if (v.pool) attrs.poolId = v.pool.id;
    const label = venueLabel.get(key(v.chainId, v.address)) as string;
    const shortLabel =
      rv?.shortName ?? (v.kind === "aave-reserve" ? `Aave v3 ${assetShort(v.chainId, v.denomAssetAddress)}` : label);
    addNode({
      id: venueId(v.chainId, v.address),
      type: "venue",
      label,
      shortLabel,
      chainId: v.chainId,
      address: v.address,
      depth: 2,
      flags,
      attrs,
    });
  }
  const poolOfMarket = new Map<NodeId, string>();
  for (const v of inputs.venues) {
    if (!v.pool) continue;
    for (const a of v.allocations) if (a.market) poolOfMarket.set(marketId(v.chainId, a.market), v.pool.id);
  }
  const oracleKindOf = (m: MarketInput): OracleKind =>
    regOracles.get(key(m.chainId, m.oracleAddress))?.kind ?? "unknown";
  for (const m of inputs.markets) {
    const id = marketId(m.chainId, m.key);
    const kind = oracleKindOf(m);
    const flags: Flag[] = [];
    if (kind === "fixed") flags.push("fixed-oracle");
    if (kind === "nav") flags.push("nav-oracle");
    if (pendingMarkets.has(id)) flags.push("pending-change");
    if (m.pooled) flags.push("pooled-estimate");
    const attrs: GraphNode["attrs"] = { protocol: m.protocol, oracleKind: kind };
    const poolId = poolOfMarket.get(id) ?? (m.pooled ? `${m.protocol}:${m.chainId}` : undefined);
    if (poolId) attrs.poolId = poolId;
    if (m.supplyUsd) attrs.supplyUsd = m.supplyUsd;
    if (m.borrowUsd) attrs.borrowUsd = m.borrowUsd;
    if (m.collateralUsd) attrs.collateralUsd = m.collateralUsd;
    if (m.utilization) attrs.utilization = m.utilization;
    if (m.lltv) attrs.lltv = m.lltv;
    if (m.url) attrs.url = m.url;
    const node: Omit<NodeDraft, "flags"> & { flags: Flag[] } = {
      id,
      type: "market",
      label: m.label,
      shortLabel: `${assetShort(m.chainId, m.collateralAssetAddress)} / ${assetShort(m.chainId, m.loanAssetAddress)}`,
      chainId: m.chainId,
      depth: 3,
      flags,
      attrs,
    };
    if (/^0x[0-9a-f]{40}$/.test(m.key)) node.address = m.key;
    addNode(node);
  }

  // ── assets: roots, then backing up to MAX_BACKING_DEPTH levels (C-04) ───────────────────
  const assetLevel = new Map<NodeId, number>();
  const rootAssets: { chainId: number; address: string }[] = [];
  for (const v of inputs.venues) rootAssets.push({ chainId: v.chainId, address: v.denomAssetAddress });
  for (const p of positionsIn) rootAssets.push({ chainId: p.chainId, address: p.denomAssetAddress });
  for (const m of inputs.markets) rootAssets.push({ chainId: m.chainId, address: m.collateralAssetAddress });

  type Pending = { id: NodeId; chainId: number; address: string | null; level: number };
  const queue: Pending[] = rootAssets.map((a) => ({ id: assetId(a.chainId, a.address), ...a, level: 0 }));
  const backingEdges: { from: NodeId; to: NodeId; share: number; record: RegistryAsset | null }[] = [];
  const opaqueLabels = new Map<NodeId, string>();
  const unknownAssets = new Set<NodeId>();
  while (queue.length > 0) {
    const item = queue.shift() as Pending;
    const known = assetLevel.get(item.id);
    if (known !== undefined && known <= item.level) continue;
    assetLevel.set(item.id, item.level);
    if (item.address === null || item.level >= MAX_BACKING_DEPTH) continue;
    const record = regAssets.get(key(item.chainId, item.address));
    if (!record) {
      unknownAssets.add(item.id);
      const opaque: NodeId = `opaque:unknown-${item.chainId}-${item.address}`;
      opaqueLabels.set(opaque, `Unknown backing of ${tokenSymbol(item.chainId, item.address) ?? "an unknown token"}`);
      backingEdges.push({ from: item.id, to: opaque, share: 1, record: null });
      queue.push({ id: opaque, chainId: item.chainId, address: null, level: item.level + 1 });
      continue;
    }
    for (const b of record.backing) {
      if (b.target.kind === "asset") {
        const to = assetId(item.chainId, b.target.address);
        backingEdges.push({ from: item.id, to, share: b.share, record });
        queue.push({ id: to, chainId: item.chainId, address: b.target.address, level: item.level + 1 });
      } else {
        const to: NodeId = `opaque:${b.target.slug}`;
        opaqueLabels.set(to, b.target.label);
        backingEdges.push({ from: item.id, to, share: b.share, record });
        queue.push({ id: to, chainId: item.chainId, address: null, level: item.level + 1 });
      }
    }
  }
  const dedupBacking = new Map(backingEdges.map((b) => [`${b.from}>${b.to}`, b]));

  const fixedCollateral = new Set<NodeId>();
  const navCollateral = new Set<NodeId>();
  for (const m of inputs.markets) {
    const kind = oracleKindOf(m);
    if (kind === "fixed") fixedCollateral.add(assetId(m.chainId, m.collateralAssetAddress));
    if (kind === "nav") navCollateral.add(assetId(m.chainId, m.collateralAssetAddress));
  }
  for (const [id, level] of assetLevel) {
    if (id.startsWith("opaque:")) {
      // C-24 (R-1.7): the placeholder behind an asset without a record stays for stress targeting; the map may skip it
      const attrs: GraphNode["attrs"] = id.startsWith("opaque:unknown-") ? { synthetic: true } : {};
      addNode({ id, type: "opaque", label: opaqueLabels.get(id) ?? id, depth: 4 + level, attrs });
      continue;
    }
    const [, chainStr, address] = id.split(":") as [string, string, string];
    const chainId = Number(chainStr) as 1 | 8453;
    const record = regAssets.get(key(chainId, address));
    const flags: Flag[] = [];
    if (unknownAssets.has(id)) flags.push("unknown-backing");
    if (record && daysBetween(record.reviewedAt, now) > REGISTRY_STALE_DAYS) flags.push("stale-registry");
    if (fixedCollateral.has(id)) flags.push("fixed-oracle");
    if (navCollateral.has(id)) flags.push("nav-oracle");
    const attrs: GraphNode["attrs"] = { assetKind: record?.kind ?? "other" };
    if (!record) attrs.unverified = true;
    if (record?.priceGroup) attrs.priceGroup = record.priceGroup;
    const node: Omit<NodeDraft, "flags"> & { flags: Flag[] } = {
      id,
      type: "asset",
      label: record?.name ?? tokenSymbol(chainId, address) ?? "Unknown token",
      shortLabel: assetShort(chainId, address),
      chainId,
      address,
      depth: 4 + level,
      flags,
      attrs,
    };
    if (record) node.symbol = record.symbol;
    addNode(node);
  }

  // ── side nodes and edges ──────────────────────────────────────────────────────────────────
  const holdsShare = new Map<string, Num>();
  for (const p of positionsIn) {
    const from: NodeId = `wallet:${p.wallet}`;
    const to: NodeId = `position:${p.id}`;
    const wUsd = walletUsd.get(p.wallet) as Num;
    const share = store.derive(
      `holds:${from}>${to}.share`,
      wUsd.v ? (p.valueUsd.v ?? 0) / wUsd.v : 0,
      "ratio",
      "valueUsd / totals.valueUsd",
      [p.valueUsd.f, wUsd.f],
    );
    holdsShare.set(p.id, share);
    addEdge("holds", from, to, share);
    if (p.venueAddress) {
      const vid = venueId(p.chainId, p.venueAddress);
      const eid = `deposits_into:${to}>${vid}`;
      addEdge("deposits_into", to, vid, store.derive(`${eid}.share`, 1, "ratio", "1 (whole position)", []));
    } else {
      const denom = assetId(p.chainId, p.denomAssetAddress);
      addEdge("denominated_in", to, denom, null);
      const proto: NodeId = "protocol:erc20";
      addNode({ id: proto, type: "protocol", label: protocolLabel("erc20"), depth: -1, attrs: {} });
      addEdge("runs_on", to, proto, null);
      const chain: NodeId = `chain:${p.chainId}`;
      addNode({ id: chain, type: "chain", label: chainLabel(p.chainId), chainId: p.chainId, depth: -1, attrs: {} });
      addEdge("lives_on", to, chain, null);
    }
  }

  const allocShare = new Map<string, Num>();
  const venueDenominator = (v: VenueInput) => {
    const sum = v.allocations.reduce((a, x) => a + (x.allocationUsd.v ?? 0), 0);
    const tvl = v.tvlUsd.v;
    return tvl !== null && tvl >= sum * (1 - 1e-9) && tvl > 0 ? tvl : sum;
  };
  for (const v of inputs.venues) {
    const vid = venueId(v.chainId, v.address);
    const denom = venueDenominator(v);
    for (const a of v.allocations) {
      const slot = a.market ?? "idle";
      const share = store.derive(
        `${vid}.alloc.${slot}.share`,
        denom > 0 && a.allocationUsd.v !== null ? a.allocationUsd.v / denom : null,
        "ratio",
        "allocationUsd / tvlUsd",
        [a.allocationUsd.f, v.tvlUsd.f],
        { estimate: v.pooled },
      );
      allocShare.set(`${vid}|${slot}`, share);
      if (a.market && marketsByKey.has(key(v.chainId, a.market))) {
        const attrs: GraphEdge["attrs"] = a.role ? { role: a.role } : {};
        addEdge("allocates_to", vid, marketId(v.chainId, a.market), share, attrs);
      }
    }
    const denomAsset = assetId(v.chainId, v.denomAssetAddress);
    // P-W1: the part of the venue not allocated to a modelled market stays in its denomination asset.
    const marketShares = v.allocations
      .filter((a) => a.market && marketsByKey.has(key(v.chainId, a.market)))
      .map((a) => allocShare.get(`${vid}|${a.market}`) as Num);
    const allocated = marketShares.reduce((acc, s) => acc + (s.v ?? 0), 0);
    if (marketShares.every((s) => s.v !== null) && 1 - allocated > 1e-9) {
      const idleId = `allocates_to:${vid}>${denomAsset}`;
      const share = store.derive(
        `${idleId}.share`,
        1 - allocated,
        "ratio",
        "1 − Σ allocates_to market shares (idle and unallocated)",
        marketShares.map((s) => s.f),
        { estimate: v.pooled },
      );
      // C-23 (R-3): the remainder of a venue whose composition is not read is not idle money
      addEdge("allocates_to", vid, denomAsset, share, { role: unmappedVenue(v) ? "unmapped" : "idle" });
    }
    addEdge("denominated_in", vid, denomAsset, null);
    if (v.curatorAddress) {
      const rc = regCurators.get(key(v.chainId, v.curatorAddress));
      // C-22: a curator name reported by the protocol API (untrusted: sanitized, slug checked) when not in the registry
      const api = rc ? undefined : inputs.curators?.[key(v.chainId, v.curatorAddress)];
      const apiName = api ? sanitizeLabel(api.name, MAX_NAME_LENGTH) : null;
      const apiSlug = api && /^[a-z0-9][a-z0-9-]*$/.test(api.slug) ? api.slug : null;
      const named = apiName && apiSlug ? { slug: apiSlug, name: apiName } : null;
      const cid: NodeId = rc ? `curator:${rc.slug}` : named ? `curator:${named.slug}` : `curator:${v.curatorAddress}`;
      const cnode: Omit<NodeDraft, "flags"> = {
        id: cid,
        type: "curator",
        label: rc?.name ?? named?.name ?? "Unknown curator",
        depth: -1,
        attrs: rc || named ? {} : { unverified: true },
      };
      if (rc?.shortName) cnode.shortLabel = rc.shortName;
      if (!rc && !named) cnode.address = v.curatorAddress;
      addNode(cnode);
      addEdge("curated_by", vid, cid, null);
    }
    const proto: NodeId = `protocol:${v.protocolSlug}`;
    addNode({ id: proto, type: "protocol", label: protocolLabel(v.protocolSlug), depth: -1, attrs: {} });
    addEdge("runs_on", vid, proto, null);
    const chain: NodeId = `chain:${v.chainId}`;
    addNode({ id: chain, type: "chain", label: chainLabel(v.chainId), chainId: v.chainId, depth: -1, attrs: {} });
    addEdge("lives_on", vid, chain, null);
  }

  for (const m of inputs.markets) {
    const mid = marketId(m.chainId, m.key);
    addEdge(
      "collateralized_by",
      mid,
      assetId(m.chainId, m.collateralAssetAddress),
      null,
      m.lltv ? { lltv: m.lltv } : {},
    );
    const oid = oracleId(m.chainId, m.oracleAddress);
    const ro = regOracles.get(key(m.chainId, m.oracleAddress));
    const kind = ro?.kind ?? "unknown";
    const flags: Flag[] = [];
    if (kind === "fixed") flags.push("fixed-oracle");
    if (kind === "nav") flags.push("nav-oracle");
    const onode: Omit<NodeDraft, "flags"> & { flags: Flag[] } = {
      id: oid,
      type: "oracle",
      label: ro ? ro.label.replace(/\s*\((Ethereum|Base)\)$/, "") : "Unknown oracle",
      chainId: m.chainId,
      address: m.oracleAddress,
      depth: -1,
      flags,
      attrs: ro ? { oracleKind: kind } : { oracleKind: kind, unverified: true },
    };
    if (ro?.shortLabel) onode.shortLabel = ro.shortLabel;
    addNode(onode);
    addEdge("priced_by", mid, oid, null);
  }

  for (const b of dedupBacking.values()) {
    const eid = `backed_by:${b.from}>${b.to}`;
    const share = b.record
      ? store.registry(
          `${eid}.share`,
          b.share,
          "registry/assets.yaml",
          key(b.record.chainId, b.record.address),
          b.record.reviewedAt,
        )
      : store.derive(`${eid}.share`, 1, "ratio", "no registry record: backing unknown", [], { confidence: "unknown" });
    addEdge("backed_by", b.from, b.to, share);
  }

  for (const [id] of assetLevel) {
    if (!id.startsWith("asset:")) continue;
    const [, chainStr, address] = id.split(":") as [string, string, string];
    const record = regAssets.get(key(Number(chainStr), address));
    if (!record) continue;
    const iid: NodeId = `issuer:${record.issuer.slug}`;
    addNode({ id: iid, type: "issuer", label: record.issuer.name, depth: -1, attrs: {} });
    addEdge("issued_by", id, iid, null);
  }

  // ── back edges (C-05) ─────────────────────────────────────────────────────────────────────
  const backingOut = new Map<NodeId, EdgeDraft[]>();
  for (const e of edges.values()) {
    if (e.kind !== "backed_by") continue;
    const list = backingOut.get(e.from) ?? [];
    list.push(e);
    backingOut.set(e.from, list);
  }
  for (const list of backingOut.values()) list.sort((a, b) => cmp(a.to, b.to));
  const roots = [...new Set(rootAssets.map((a) => assetId(a.chainId, a.address)))].sort(cmp);
  const done = new Set<NodeId>();
  const onStack = new Set<NodeId>();
  const dfs = (id: NodeId) => {
    onStack.add(id);
    for (const e of backingOut.get(id) ?? []) {
      if (onStack.has(e.to)) {
        e.backEdge = true;
        nodes.get(e.from)?.flags.add("loop");
        nodes.get(e.to)?.flags.add("loop");
      } else if (!done.has(e.to)) {
        dfs(e.to);
      }
    }
    onStack.delete(id);
    done.add(id);
  };
  for (const r of roots) if (!done.has(r)) dfs(r);

  // ── tree usd (C-01.1) ────────────────────────────────────────────────────────────────────
  const treeUsd = new Map<NodeId, number>();
  const usdFact = new Map<NodeId, FactId>();
  for (const w of inputs.wallets) {
    const usd = walletUsd.get(w.id) as Num;
    treeUsd.set(`wallet:${w.id}`, usd.v ?? 0);
    usdFact.set(`wallet:${w.id}`, usd.f);
  }
  const edgeUsd = (e: EdgeDraft, fromUsd: Num) => {
    e.usd =
      e.mode === "allocation"
        ? store.derive(
            `${e.id}.usd`,
            (fromUsd.v ?? 0) * (e.share?.v ?? 0),
            "usd",
            "usd(from) × share",
            [fromUsd.f, e.share?.f ?? ""].filter(Boolean),
          )
        : store.derive(`${e.id}.usd`, fromUsd.v ?? 0, "usd", "usd(from)", [fromUsd.f]);
    return e.usd;
  };
  const byKind = (kind: EdgeKind) => [...edges.values()].filter((e) => e.kind === kind);
  for (const e of byKind("holds")) edgeUsd(e, nodes.get(e.from)?.usd as Num);
  for (const p of positionsIn) {
    treeUsd.set(`position:${p.id}`, p.valueUsd.v ?? 0);
    usdFact.set(`position:${p.id}`, p.valueUsd.f);
  }
  for (const e of byKind("deposits_into")) edgeUsd(e, nodes.get(e.from)?.usd as Num);
  const sumIncoming = (id: NodeId, kind: EdgeKind, pooled: boolean) => {
    const incoming = byKind(kind).filter((e) => e.to === id);
    const usd = store.derive(
      `${id}.usd`,
      incoming.reduce((a, e) => a + (e.usd?.v ?? 0), 0),
      "usd",
      "Σ incoming allocation edge usd",
      incoming.map((e) => e.usd?.f ?? ""),
      { estimate: pooled },
    );
    treeUsd.set(id, usd.v ?? 0);
    usdFact.set(id, usd.f);
    return usd;
  };
  for (const v of inputs.venues) {
    const id = venueId(v.chainId, v.address);
    const node = nodes.get(id) as NodeDraft;
    node.usd = sumIncoming(id, "deposits_into", v.pooled);
  }
  for (const e of byKind("allocates_to")) edgeUsd(e, nodes.get(e.from)?.usd as Num);
  for (const m of inputs.markets) {
    const id = marketId(m.chainId, m.key);
    const node = nodes.get(id) as NodeDraft;
    node.usd = sumIncoming(id, "allocates_to", m.pooled);
  }

  // ── look-through usd for every other node (C-01.2–4) ─────────────────────────────────────
  const nodeList = [...nodes.values()].map((n) => ({ id: n.id, type: n.type, flags: [...n.flags] }));
  const ltEdges: LtEdge[] = [...edges.values()].map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    kind: e.kind,
    share: e.share?.v ?? null,
    backEdge: e.backEdge,
  }));
  const lt = lookThrough(nodeList, ltEdges, treeUsd);
  for (const n of nodes.values()) {
    if (n.usd) continue;
    const r = lt.reachUsd(n.id);
    n.usd = store.derive(
      `${n.id}.usd`,
      r.usd,
      "usd",
      "Σ atoms usd × min(1, Σ path shares) (look-through)",
      r.atomNodes.map((a) => usdFact.get(a) ?? ""),
      { estimate: r.estimate },
    );
  }
  for (const e of edges.values()) {
    if (e.usd) continue;
    if (TREE_KINDS.has(e.kind)) continue;
    edgeUsd(e, nodes.get(e.from)?.usd as Num);
  }

  // ── positions: exit, composition, pending ────────────────────────────────────────────────
  const positionsBase: Position[] = positionsIn.map((p) => {
    const venue = p.venueAddress ? (venuesByKey.get(key(p.chainId, p.venueAddress)) ?? null) : null;
    const vid = venue ? venueId(venue.chainId, venue.address) : null;
    const composition: CompositionRow[] = [];
    const pending: PendingChange[] = [];
    if (venue && vid) {
      for (const a of venue.allocations) {
        const m = a.market ? marketsByKey.get(key(venue.chainId, a.market)) : undefined;
        const shareOfVenue = allocShare.get(`${vid}|${a.market ?? "idle"}`) as Num;
        const row: CompositionRow = {
          marketId: m ? marketId(m.chainId, m.key) : null,
          collateralAssetId: m ? assetId(m.chainId, m.collateralAssetAddress) : null,
          oracleId: m ? oracleId(m.chainId, m.oracleAddress) : null,
          oracleKind: m ? oracleKindOf(m) : null,
          allocationUsd: a.allocationUsd,
          shareOfVenue,
          lltv: m?.lltv ?? null,
          utilization: m?.utilization ?? null,
        };
        if (venue.pooled) {
          row.yourUsd = store.derive(
            `pos:${p.id}.composition.${a.market ?? "idle"}.yourUsd`,
            p.valueUsd.v === null || shareOfVenue.v === null ? null : p.valueUsd.v * shareOfVenue.v,
            "usd",
            "yourUsd = valueUsd × shareOfVenue",
            [p.valueUsd.f, shareOfVenue.f],
            { estimate: true },
          );
        }
        composition.push(row);
      }
      for (const pc of venue.pending) {
        const change: PendingChange = {
          kind: pc.kind,
          description: pc.description,
          executableAt: pc.executableAt,
          marketId: pc.market ? marketId(venue.chainId, pc.market) : null,
          f: pc.f,
        };
        if (pc.effect) change.effect = effectOnSnapshot(pc.effect, venue.chainId);
        if (pc.revocable !== undefined) change.revocable = pc.revocable;
        pending.push(change);
      }
    }
    return {
      id: p.id,
      nodeId: `position:${p.id}`,
      venueId: vid,
      label: positionLabel(p),
      protocol: p.protocol,
      chainId: p.chainId,
      tokenAddress: p.tokenAddress,
      denomAssetId: assetId(p.chainId, p.denomAssetAddress),
      balanceToken: p.balanceToken,
      valueUsd: p.valueUsd,
      sharePrice: p.sharePrice,
      apy: p.apy,
      exit: buildExit(p, venue, store),
      composition,
      pending,
      status: positionStatus.get(p.id) as PositionStatus,
      walletId: `wallet:${p.wallet}`,
    };
  });

  // C-27 (A8): kind, realised yield and withRewards of every position
  const positions = applyYield(positionsBase, inputs, store);

  // ── exposure ─────────────────────────────────────────────────────────────────────────────
  const walletOfPosition = new Map(positionsIn.map((p) => [`position:${p.id}`, `wallet:${p.wallet}`]));
  const exposure = buildExposure(
    {
      lt,
      nodes: nodeList,
      positions,
      totalUsd: totalValue.v ?? 0,
      totalFact: totalValue.f,
      usdFact: (n) => usdFact.get(n),
      walletOf: (p) => walletOfPosition.get(p),
    },
    store,
  );

  // ── totals ───────────────────────────────────────────────────────────────────────────────
  const nowSteps = positions.map((p) => p.exit.steps.find((s) => s.horizon === "now")?.usd);
  const withdrawableNowUsd = store.derive(
    "totals.withdrawableNowUsd",
    nowSteps.reduce((a, s) => a + (s?.v ?? 0), 0),
    "usd",
    "Σ positions exit.now.usd",
    nowSteps.map((s) => s?.f ?? "").filter(Boolean),
  );
  const withdrawableNowShare = store.derive(
    "totals.withdrawableNowShare",
    total > 0 ? (withdrawableNowUsd.v ?? 0) / total : null,
    "ratio",
    "withdrawableNowShare = withdrawableNowUsd ÷ valueUsd",
    [withdrawableNowUsd.f, totalValue.f],
  );
  // C-23 (R-4): APY over positions with a known APY only; the covered share says how much that is
  const apyInputs = priced.filter((p) => p.apy.stated && p.apy.stated.v !== null);
  const apyBase = apyInputs.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
  const apyFacts = apyInputs.flatMap((p) => [p.valueUsd.f, p.apy.stated?.f ?? ""]).filter(Boolean);
  const statedApy = store.derive(
    "totals.statedApy",
    apyBase > 0 ? apyInputs.reduce((a, p) => a + (p.valueUsd.v ?? 0) * (p.apy.stated?.v ?? 0), 0) / apyBase : null,
    "ratio",
    "statedApy = Σ (valueUsd × apy) ÷ Σ valueUsd, over positions with a known APY",
    apyFacts,
  );
  // C-36: the denominator is the value of yield-bearing positions (apy.kind ≠ "none")
  const pricedPositions = positions.filter((p) => p.valueUsd.v !== null);
  const bearing = pricedPositions.filter((p) => p.apy.kind !== "none");
  const bearingUsd = bearing.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
  const apyCoverageShare = store.derive(
    "totals.apyCoverageShare",
    bearingUsd > 0 ? Math.min(1, apyBase / bearingUsd) : null,
    "ratio",
    "apyCoverageShare = Σ valueUsd of positions with a known APY ÷ Σ valueUsd of yield-bearing positions",
    [...bearing.map((p) => p.valueUsd.f)],
  );
  const organic = bearing.flatMap((p) => {
    const o = organicApy(p.apy);
    return o ? [{ p, o }] : [];
  });
  const organicUsd = organic.reduce((a, x) => a + (x.p.valueUsd.v ?? 0), 0);
  const realizedApy = store.derive(
    "totals.realizedApy",
    organicUsd > 0 ? organic.reduce((a, x) => a + (x.p.valueUsd.v ?? 0) * x.o.v, 0) / organicUsd : null,
    "ratio",
    "realizedApy = Σ (valueUsd × organic APY) ÷ Σ valueUsd, over positions with a realised 30d (else 7d) APY",
    organic.flatMap((x) => [x.p.valueUsd.f, x.o.f]),
  );
  const realizedCoverageShare = store.derive(
    "totals.realizedCoverageShare",
    bearingUsd > 0 ? Math.min(1, organicUsd / bearingUsd) : null,
    "ratio",
    "realizedCoverageShare = Σ valueUsd with a realised APY ÷ Σ valueUsd of yield-bearing positions",
    [...bearing.map((p) => p.valueUsd.f)],
  );
  const statusCount = (st: PositionStatus) => positions.filter((p) => p.status === st).length;
  const estimatedAtoms = lt.atoms.filter((a) => a.estimate);
  const estimatedUsd = store.derive(
    "totals.estimatedUsd",
    estimatedAtoms.reduce((a, x) => a + x.usd, 0),
    "usd",
    "estimatedUsd = Σ dollars whose path passes a pooled (pro-rata) estimate",
    [...new Set(estimatedAtoms.map((a) => usdFact.get(a.node) ?? ""))].filter(Boolean),
    { estimate: estimatedAtoms.length > 0 },
  );
  const unmappedUsd = [...nodes.values()]
    .filter((n) => n.type === "venue" && n.attrs.unmapped)
    .reduce((a, n) => a + (n.usd?.v ?? 0), 0);
  const unknownBackingUsd = lt.unionUsd(unknownAssets);
  const ofTotal = (x: number) => (total > 0 ? Math.min(1, Math.max(0, x / total)) : 0);
  const coverage = {
    mappedShare: total > 0 ? 1 - ofTotal(unmappedUsd) : 0,
    unmappedShare: ofTotal(unmappedUsd),
    unknownBackingShare: ofTotal(unknownBackingUsd),
    estimatedShare: ofTotal(estimatedUsd.v ?? 0),
  };

  // ── finalize graph ───────────────────────────────────────────────────────────────────────
  const graphNodes: GraphNode[] = [];
  const typeRank = (t: string) => NODE_TYPE_ORDER.indexOf(t as (typeof NODE_TYPE_ORDER)[number]);
  const ordered = [...nodes.values()].sort((a, b) => {
    const r = typeRank(a.type) - typeRank(b.type);
    if (r !== 0) return r;
    if (a.type === "wallet" || a.type === "position") return 0;
    return cmp(a.id, b.id);
  });
  for (const n of ordered) {
    const { flags, usd, ...rest } = n;
    // C-23: under MINOR_SHARE of the portfolio, a tree or asset node may be folded into "others" by the map
    if (MINOR_TYPES.has(n.type) && total > 0 && (usd?.v ?? 0) / total < MINOR_SHARE)
      rest.attrs = { ...rest.attrs, minor: true };
    graphNodes.push({ ...rest, usd: usd as Num, flags: sortFlags(flags) });
  }
  // C-23 (R-5): one display group per shared pool
  const groupMap = new Map<string, GraphGroup>();
  for (const n of graphNodes) {
    if (n.type !== "market" || !n.attrs.poolId) continue;
    const g = groupMap.get(n.attrs.poolId) ?? {
      id: n.attrs.poolId,
      kind: "pooled-collateral",
      label: `${protocolLabel(n.attrs.poolId.split(":")[0] as string)} shared pool collateral (${chainLabel(n.chainId ?? 1)})`,
      memberNodeIds: [],
      venueIds: [],
    };
    g.memberNodeIds.push(n.id);
    groupMap.set(n.attrs.poolId, g);
  }
  for (const v of inputs.venues) {
    const poolId = v.pool?.id ?? (v.pooled ? `${v.protocol}:${v.chainId}` : undefined);
    const g = poolId ? groupMap.get(poolId) : undefined;
    if (!g) continue;
    g.venueIds.push(venueId(v.chainId, v.address));
    if (v.pool && g.collateralUsd === undefined) {
      g.collateralUsd = v.pool.collateralUsd;
      g.debtUsd = v.pool.debtUsd;
      g.liquidationThreshold = v.pool.liquidationThreshold;
    }
  }
  const groups = [...groupMap.values()]
    .map((g) => ({ ...g, memberNodeIds: [...g.memberNodeIds].sort(cmp), venueIds: [...new Set(g.venueIds)].sort(cmp) }))
    .sort((a, b) => cmp(a.id, b.id));
  const kindRank = (k: EdgeKind) => EDGE_KIND_ORDER.indexOf(k);
  const graphEdges: GraphEdge[] = [...edges.values()]
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || cmp(a.id, b.id))
    .map((e) => ({ ...e, usd: e.usd as Num }));

  const nodeById = new Map(graphNodes.map((n) => [n.id, n]));
  const positionsReaching = (target: NodeId): string[] => {
    const ids = new Set<string>();
    for (const atom of lt.atoms) {
      const pos = atom.path[1];
      if (!pos?.startsWith("position:")) continue;
      if (atom.path.includes(target) || atom.path.some((st) => lt.depPaths(st).some((d) => d.to === target))) {
        ids.add(pos.slice("position:".length));
      }
    }
    return [...ids].sort(cmp);
  };
  const signals = buildSignals({
    nodes: graphNodes,
    edges: graphEdges,
    inputs,
    failedSources,
    nodeById,
    positions,
    exposure,
    totalUsd: total,
    facts: store.facts,
    previous: opts.previous ?? null,
    now,
    positionsReaching,
  });
  const risk = signals.filter((x) => x.category === "risk");
  const level = risk.some((x) => (x.severity ?? 0) >= 4)
    ? "alarm"
    : risk.some((x) => (x.severity ?? 0) >= 2)
      ? "attention"
      : "ok";
  const counts = { risk: 0, coverage: 0, data: 0 };
  for (const x of signals) counts[x.category ?? "risk"] += 1;

  return {
    schemaVersion: "1.0",
    id: inputs.synthetic ? "demo" : now.replace(/:/g, ""),
    asOf: now,
    synthetic: inputs.synthetic,
    wallets: inputs.wallets.map((w) => ({ id: `wallet:${w.id}`, label: w.label, address: w.address })),
    blocks: { ...inputs.blocks },
    totals: {
      valueUsd: totalValue,
      withdrawableNowUsd,
      statedApy,
      withdrawableNowShare,
      apyCoverageShare,
      realizedApy,
      realizedCoverageShare,
      positionsActive: statusCount("active"),
      positionsEmpty: statusCount("empty"),
      positionsUnpriced: statusCount("unpriced"),
      positionsFailed: statusCount("failed"),
      estimatedUsd,
    },
    coverage,
    status: { level, signals, counts },
    graph:
      groups.length > 0 ? { nodes: graphNodes, edges: graphEdges, groups } : { nodes: graphNodes, edges: graphEdges },
    positions,
    exposure,
    facts: store.sorted(),
    sources: inputs.sources,
    ...(inputs.reference ? { reference: { usd: { ...inputs.reference.usd } } } : {}),
  };
}

/** C-28: a pending effect on a snapshot names markets by NodeId (inputs use MarketInput.key). */
function effectOnSnapshot(e: PendingEffect, chainId: number): PendingEffect {
  switch (e.kind) {
    case "supply-cap":
    case "relative-cap":
    case "market-removal":
      return { ...e, market: marketId(chainId, e.market) };
    case "adapter-removal":
      return { ...e, markets: e.markets.map((m) => marketId(chainId, m)) };
    default:
      return { ...e };
  }
}

/** C-23: tree and asset nodes under this share of the portfolio get `attrs.minor` (the map may fold them). */
export const MINOR_SHARE = 0.01;
const MINOR_TYPES: ReadonlySet<string> = new Set(["position", "venue", "market", "asset", "opaque"]);

/** A registry stablecoin priced this far from $1 is a confirmed depeg (severity 4); from PEG_WATCH it is 2. */
export const DEPEG_CRITICAL = 0.03;
export const PEG_WATCH = 0.01;
/** A share price below the previous snapshot's by more than this is critical; any smaller drop is a watch. */
export const SHARE_PRICE_CRITICAL_DROP = 0.001;
/** A dependency row above this share of the portfolio is a concentration (R-2). */
export const CONCENTRATION_SHARE = 0.5;

const CATEGORY_RANK: Record<SignalCategory, number> = { risk: 0, data: 1, coverage: 2 };

const HELP: Record<string, string> = {
  "unknown-backing": "flag-unknown-backing",
  "unmapped-venue": "flag-unmapped",
  "unpriced-position": "total-value",
  "source-error": "flag-source-error",
  "stale-registry": "flag-stale-registry",
  "fixed-oracle-market": "flag-fixed-oracle",
  "nav-oracle-market": "flag-nav-oracle",
  "loop-fixed-oracle": "flag-fixed-oracle",
  "backing-loop": "flag-loop",
  "pending-change": "flag-pending-change",
  paused: "flag-paused",
  frozen: "flag-paused",
  "low-exit": "exit-now",
  concentration: "stands-on",
  depeg: "family-stable-depeg",
  "peg-deviation": "family-stable-depeg",
  "share-price-drop": "share-price",
  "yield-gap": "signal-yield-gap",
  "negative-yield": "yield-realised",
  "yield-source-mismatch": "yield-stated",
};

/** A8 (spec §2.4): a stated APY above the realised 30d one by more than max(YIELD_GAP_ABS, YIELD_GAP_REL × stated). */
export const YIELD_GAP_ABS = 0.01;
export const YIELD_GAP_REL = 0.3;
/** A realised 7d APY below this means the share price fell over the week. */
export const NEGATIVE_YIELD = -0.001;
/** The stated-APY source's TVL differs from the venue's by more than this share: the curated pool id may be wrong. */
export const YIELD_SOURCE_TVL_TOLERANCE = 0.25;

type SignalContext = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  inputs: CollectInputs;
  failedSources: CollectInputs["sources"];
  nodeById: Map<NodeId, GraphNode>;
  positions: Position[];
  exposure: Snapshot["exposure"];
  totalUsd: number;
  facts: Record<FactId, Snapshot["facts"][string]>;
  previous: Snapshot | null;
  now: IsoTime;
  positionsReaching: (target: NodeId) => string[];
};

const pct = (x: number) => `${Number((x * 100).toFixed(2))}%`;
const clip = (t: string, n = 60) => (t.length <= n ? t : `${t.slice(0, n - 1)}…`);
const sev = (x: number): SignalSeverity => Math.max(0, Math.min(4, Math.round(x))) as SignalSeverity;

/**
 * C-22 (R-2) signals: category (risk, coverage, data), severity 0–4, the dollars concerned. Only risk signals drive
 * `status.level`. Ordered by category (risk, data, coverage), severity desc, usd desc, code, nodeId.
 */
function buildSignals(ctx: SignalContext): Signal[] {
  const { nodes, edges, inputs, failedSources, nodeById, totalUsd } = ctx;
  const out: Signal[] = [];
  const sorted = [...nodes].sort((a, b) => cmp(a.id, b.id));
  const assets = sorted.filter((n) => n.type === "asset");
  const shareOf = (usd: number | null) => (usd === null || totalUsd <= 0 ? null : usd / totalUsd);
  const emit = (x: {
    code: string;
    category: SignalCategory;
    severity: number;
    title: string;
    text: string;
    nodeId: NodeId | null;
    usd: number | null;
    f: FactId | null;
    positionIds?: string[];
  }) => {
    const severity = sev(x.severity);
    out.push({
      level: severity >= 3 ? "alarm" : "attention",
      code: x.code,
      text: x.text,
      nodeId: x.nodeId,
      f: x.f,
      category: x.category,
      severity,
      title: clip(x.title),
      positionIds: x.positionIds ?? (x.nodeId ? ctx.positionsReaching(x.nodeId) : []),
      usd: x.usd,
      share: shareOf(x.usd),
      helpId: HELP[x.code] ?? "signals",
    });
  };

  // Assets reached outside shared-pool collateral: denominations, idle, isolated-market collateral, their backing.
  const pooledMarket = (id: NodeId) => nodeById.get(id)?.flags.includes("pooled-estimate") === true;
  const direct = new Set<NodeId>();
  for (const e of edges) {
    if (e.kind === "denominated_in" || (e.kind === "allocates_to" && e.to.startsWith("asset:"))) direct.add(e.to);
    if (e.kind === "collateralized_by" && !pooledMarket(e.from)) direct.add(e.to);
  }
  const queue = [...direct];
  while (queue.length > 0) {
    const id = queue.shift() as NodeId;
    for (const e of edges) {
      if (e.kind === "backed_by" && e.from === id && !direct.has(e.to)) {
        direct.add(e.to);
        queue.push(e.to);
      }
    }
  }

  // ── coverage ──
  for (const n of assets.filter((a) => a.flags.includes("unknown-backing"))) {
    const usd = n.usd.v ?? 0;
    const s = shareOf(usd) ?? 0;
    const pooledOnly = !direct.has(n.id);
    const severity = pooledOnly ? (s < 0.01 ? 0 : 1) : s < 0.01 ? 1 : s < 0.05 ? 2 : s < 0.2 ? 3 : 4;
    emit({
      code: "unknown-backing",
      category: "coverage",
      severity,
      title: `${n.shortLabel ?? n.label}: backing unknown`,
      text: pooledOnly
        ? `${n.label} has no registry record, so what backs it is unknown. You reach it only as collateral of a shared pool (pro-rata estimate, ${pct(s)} of the portfolio).`
        : `${n.label} has no registry record, so what backs it is unknown (${pct(s)} of the portfolio).`,
      nodeId: n.id,
      usd,
      f: n.usd.f,
    });
  }
  for (const n of sorted.filter((v) => v.type === "venue" && v.attrs.unmapped && (v.usd.v ?? 0) > 0)) {
    const usd = n.usd.v ?? 0;
    const s = shareOf(usd) ?? 0;
    emit({
      code: "unmapped-venue",
      category: "coverage",
      severity: s < 0.1 ? 1 : s < 0.3 ? 2 : 3,
      title: `${n.shortLabel ?? n.label}: composition not read`,
      text: `Lookthrough does not read what ${n.label} lends to or holds, so ${pct(s)} of the portfolio is not mapped beyond the vault.`,
      nodeId: n.id,
      usd,
      f: n.usd.f,
    });
  }
  for (const n of assets.filter((a) => a.flags.includes("stale-registry"))) {
    emit({
      code: "stale-registry",
      category: "coverage",
      severity: 1,
      title: `${n.shortLabel ?? n.label}: registry record is old`,
      text: `The registry record for ${n.label} was reviewed more than ${REGISTRY_STALE_DAYS} days ago.`,
      nodeId: n.id,
      usd: n.usd.v,
      f: null,
    });
  }

  // ── data ──
  for (const p of ctx.positions.filter((x) => x.status === "unpriced")) {
    emit({
      code: "unpriced-position",
      category: "data",
      severity: 2,
      title: `${p.label}: no price`,
      text: `${p.label} has no USD price, so it is left out of the total.`,
      nodeId: p.nodeId,
      usd: null,
      f: p.valueUsd.f,
      positionIds: [p.id],
    });
  }
  const before = new Map((ctx.previous?.positions ?? []).map((p) => [p.id, p]));
  const prevTotal = ctx.previous?.totals.valueUsd.v ?? 0;
  for (const src of failedSources) {
    const target = src.id.match(/(\d+):(0x[0-9a-f]{40})$/);
    let nodeId: NodeId | null = null;
    const ids: string[] = [];
    if (target) {
      const [, chain, address] = target;
      const candidates = [`venue:${chain}:${address}`];
      for (const p of inputs.positions) {
        if (`${p.chainId}` === chain && (p.tokenAddress === address || p.venueAddress === address)) {
          candidates.push(`position:${p.id}`);
          ids.push(p.id);
        }
      }
      nodeId = candidates.find((c) => nodeById.has(c)) ?? null;
    }
    const lastKnown = ids.reduce((a, id) => a + (before.get(id)?.valueUsd.v ?? 0), 0);
    emit({
      code: "source-error",
      category: "data",
      severity: prevTotal > 0 && lastKnown / prevTotal > 0.2 ? 3 : 2,
      title: `${src.label}: could not be read`,
      text: `${src.label} failed: ${src.error ?? "unknown error"}. The numbers it feeds are missing, not zero.`,
      nodeId,
      usd: lastKnown > 0 ? lastKnown : null,
      f: null,
      positionIds: ids.sort(cmp),
    });
  }

  // ── risk ──
  const marketsWithMoney = sorted.filter((m) => m.type === "market" && (m.usd.v ?? 0) > 0);
  for (const m of marketsWithMoney) {
    const usd = m.usd.v ?? 0;
    const s = shareOf(usd) ?? 0;
    const kind = m.attrs.oracleKind;
    if (kind !== "fixed" && kind !== "nav") continue;
    const loopColl = edges
      .filter((e) => e.kind === "collateralized_by" && e.from === m.id)
      .map((e) => nodeById.get(e.to))
      .find((a) => a?.flags.includes("loop"));
    if (kind === "fixed" && loopColl) {
      emit({
        code: "loop-fixed-oracle",
        category: "risk",
        severity: s > 0.2 ? 4 : 3,
        title: `${m.shortLabel ?? m.label}: looped collateral, fixed price`,
        text: `${m.label}: collateral ${loopColl.label} sits in a backing loop and its oracle is fixed, so a fall in its value triggers no liquidations (${pct(s)} of the portfolio).`,
        nodeId: m.id,
        usd,
        f: m.usd.f,
      });
    }
    emit({
      code: kind === "fixed" ? "fixed-oracle-market" : "nav-oracle-market",
      category: "risk",
      severity: s < 0.01 ? 1 : s <= 0.1 ? 2 : 3,
      title: `${m.shortLabel ?? m.label}: ${kind === "fixed" ? "fixed" : "NAV"} oracle`,
      text:
        kind === "fixed"
          ? `${m.label} is priced by a fixed oracle: a fall in the collateral's market price triggers no liquidations.`
          : `${m.label} is priced from the collateral's own NAV: a market discount triggers no liquidations.`,
      nodeId: m.id,
      usd,
      f: m.usd.f,
    });
  }
  for (const n of assets.filter((a) => a.flags.includes("loop"))) {
    const s = shareOf(n.usd.v ?? 0) ?? 0;
    emit({
      code: "backing-loop",
      category: "risk",
      severity: s < 0.05 ? 2 : 3,
      title: `${n.shortLabel ?? n.label}: backing loop`,
      text: `${n.label} is backed, directly or through other assets, by itself.`,
      nodeId: n.id,
      usd: n.usd.v,
      f: n.usd.f,
    });
  }
  const venues = [...inputs.venues].sort((a, b) => cmp(venueId(a.chainId, a.address), venueId(b.chainId, b.address)));
  for (const v of venues) {
    const id = venueId(v.chainId, v.address);
    const node = nodeById.get(id);
    for (const pc of v.pending) {
      const description = pc.description.replace(/\.$/, "");
      const soon = pc.executableAt !== null && Date.parse(pc.executableAt) - Date.parse(ctx.now) <= 72 * 3_600_000;
      emit({
        code: "pending-change",
        category: "risk",
        severity: soon ? 3 : 2,
        title: `${node?.shortLabel ?? node?.label ?? v.label}: change queued`,
        text: `${node?.label ?? v.label}: ${description}.`,
        nodeId: id,
        usd: node?.usd.v ?? null,
        f: pc.f,
      });
    }
  }
  for (const n of sorted.filter((v) => v.type === "venue" && (v.usd.v ?? 0) > 0)) {
    if (n.flags.includes("paused")) {
      emit({
        code: "paused",
        category: "risk",
        severity: 4,
        title: `${n.shortLabel ?? n.label}: paused`,
        text: `${n.label} is paused: withdrawals are blocked while your money is in it.`,
        nodeId: n.id,
        usd: n.usd.v,
        f: n.usd.f,
      });
    }
    if (n.flags.includes("frozen")) {
      emit({
        code: "frozen",
        category: "risk",
        severity: 2,
        title: `${n.shortLabel ?? n.label}: frozen`,
        text: `${n.label} is frozen by its governance: no new supply or borrowing. Withdrawals still work; check why.`,
        nodeId: n.id,
        usd: n.usd.v,
        f: n.usd.f,
      });
    }
  }
  for (const p of ctx.positions.filter((x) => x.status === "active")) {
    const now = p.exit.steps.find((x) => x.horizon === "now")?.share;
    if (!now || now.v === null || now.v >= 0.5) continue;
    const s = shareOf(p.valueUsd.v) ?? 0;
    const queue = p.exit.steps.find((x) => x.horizon === "now")?.mechanism === "queue";
    emit({
      code: "low-exit",
      category: "risk",
      severity: s > 0.1 && now.v < 0.1 ? 3 : 2,
      title: queue ? `${p.label}: exits through a queue` : `${p.label}: ${pct(now.v)} withdrawable now`,
      text: queue
        ? `${p.label} pays out withdrawals through a request queue: ${pct(now.v)} can be withdrawn at once, the rest waits in the queue, whose length Lookthrough does not read yet.`
        : `Only ${pct(now.v)} of ${p.label} could be withdrawn right now; the rest waits for borrowers to repay or for a queue.`,
      nodeId: p.nodeId,
      usd: p.valueUsd.v,
      f: now.f,
      positionIds: [p.id],
    });
  }
  for (const n of assets) {
    if (!n.chainId || !n.address || (n.usd.v ?? 0) <= 0) continue;
    if (n.attrs.assetKind !== "fiat-stable" && n.attrs.assetKind !== "crypto-stable") continue;
    const price = ctx.facts[`price:${n.chainId}:${n.address}`];
    if (!price || typeof price.value !== "number" || price.source.kind === "assumption") continue;
    const dev = Math.abs(price.value - 1);
    if (dev < PEG_WATCH) continue;
    emit({
      code: dev >= DEPEG_CRITICAL ? "depeg" : "peg-deviation",
      category: "risk",
      severity: dev >= DEPEG_CRITICAL ? 4 : 2,
      title: `${n.shortLabel ?? n.label} at $${price.value.toFixed(3)}`,
      text: `${n.label} trades at $${price.value.toFixed(4)}, ${pct(dev)} off its $1 peg.`,
      nodeId: n.id,
      usd: n.usd.v,
      f: price.id,
    });
  }
  for (const p of ctx.positions) {
    const prev = before.get(p.id)?.sharePrice?.v;
    const cur = p.sharePrice?.v;
    if (prev == null || cur == null || prev <= 0 || cur >= prev * (1 - 1e-9)) continue;
    const drop = 1 - cur / prev;
    emit({
      code: "share-price-drop",
      category: "risk",
      severity: drop > SHARE_PRICE_CRITICAL_DROP ? 4 : 2,
      title: `${p.label}: share price fell ${pct(drop)}`,
      text: `${p.label}: the share price fell ${pct(drop)} since the previous snapshot; vault shares normally only grow.`,
      nodeId: p.nodeId,
      usd: p.valueUsd.v,
      f: p.sharePrice?.f ?? null,
      positionIds: [p.id],
    });
  }
  // ── A8 yield signals (spec §2.4) ──
  for (const p of ctx.positions.filter((x) => x.status === "active")) {
    const stated = p.apy.stated?.v;
    const r30 = p.apy.realized30d;
    const s = shareOf(p.valueUsd.v) ?? 0;
    if (stated != null && r30?.v != null && stated - r30.v > Math.max(YIELD_GAP_ABS, YIELD_GAP_REL * stated)) {
      emit({
        code: "yield-gap",
        category: "risk",
        severity: s > 0.1 ? 2 : 1,
        title: `${p.label}: paid ${pct(r30.v)}, states ${pct(stated)}`,
        text: `${p.label} states ${pct(stated)} a year but its share price grew at ${pct(r30.v)} a year over the last 30 days.`,
        nodeId: p.nodeId,
        usd: p.valueUsd.v,
        f: r30.f,
        positionIds: [p.id],
      });
    }
    const r7 = p.apy.realized7d;
    if (r7?.v != null && r7.v < NEGATIVE_YIELD) {
      emit({
        code: "negative-yield",
        category: "risk",
        severity: 3,
        title: `${p.label}: negative yield over 7 days`,
        text: `${p.label}: the share price fell over the last 7 days (${pct(r7.v)} a year); vault shares normally only grow.`,
        nodeId: p.nodeId,
        usd: p.valueUsd.v,
        f: r7.f,
        positionIds: [p.id],
      });
    }
    const sourceTvl = ctx.facts[`pos:${p.id}.apy.sourceTvlUsd`];
    const venue = p.venueId ? nodeById.get(p.venueId) : undefined;
    const venueTvl = venue?.attrs.tvlUsd?.v;
    if (typeof sourceTvl?.value === "number" && venueTvl != null && venueTvl > 0) {
      const off = Math.abs(sourceTvl.value - venueTvl) / venueTvl;
      if (off > YIELD_SOURCE_TVL_TOLERANCE) {
        emit({
          code: "yield-source-mismatch",
          category: "coverage",
          severity: 1,
          title: `${p.label}: APY source may be another pool`,
          text: `The pool that reports the stated APY of ${p.label} holds ${pct(off)} more or less than the venue itself, so the APY may describe another pool.`,
          nodeId: p.nodeId,
          usd: p.valueUsd.v,
          f: sourceTvl.id,
          positionIds: [p.id],
        });
      }
    }
  }

  // concentration: one collateral, issuer (not of a deposited asset), oracle or curator row above half the portfolio
  const ownIssuers = new Set<NodeId>();
  for (const p of ctx.positions) {
    for (const e of edges) if (e.kind === "issued_by" && e.from === p.denomAssetId) ownIssuers.add(e.to);
  }
  for (const axis of ctx.exposure.filter((a) => ["collateral", "issuer", "oracle", "curator"].includes(a.axis))) {
    for (const row of axis.rows) {
      const s = row.shareOfPortfolio.v ?? 0;
      if (s <= CONCENTRATION_SHARE) continue;
      if (axis.axis === "issuer" && ownIssuers.has(row.nodeId)) continue;
      const n = nodeById.get(row.nodeId);
      emit({
        code: "concentration",
        category: "risk",
        severity: 2,
        title: `${pct(s)} depends on ${n?.shortLabel ?? n?.label ?? "one dependency"}`,
        text: `${pct(s)} of the portfolio depends on one ${axis.axis}: ${n?.label ?? row.nodeId}.`,
        nodeId: row.nodeId,
        usd: row.usd.v,
        f: row.shareOfPortfolio.f,
      });
    }
  }

  return out.sort(
    (a, b) =>
      CATEGORY_RANK[a.category ?? "risk"] - CATEGORY_RANK[b.category ?? "risk"] ||
      (b.severity ?? 0) - (a.severity ?? 0) ||
      (b.usd ?? 0) - (a.usd ?? 0) ||
      cmp(a.code, b.code) ||
      cmp(a.nodeId ?? "", b.nodeId ?? ""),
  );
}
