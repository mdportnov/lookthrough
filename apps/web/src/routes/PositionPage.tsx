import type { GraphNode, Position } from "@lookthrough/schema";
import { ChevronDown, ExternalLink } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { AddressChip } from "../components/AddressChip.tsx";
import { Figure } from "../components/Figure.tsx";
import { SeverityGlyph } from "../components/Severity.tsx";
import { TokenIcon } from "../components/TokenIcon.tsx";
import { Notice, Panel, ShareBar } from "../components/ui.tsx";
import { useFutureQuery } from "../data/queries.ts";
import { HelpTip, Labelled } from "../help/HelpTip.tsx";
import { collateralLookup, pendingEffect } from "../lib/changes.ts";
import { CHAIN_NAMES, formatPct, formatUsd, formatValue, shortIds } from "../lib/format.ts";
import { displayName } from "../lib/names.ts";
import { exitNow, isUnmapped, mergedSignals, positionStatus } from "../lib/portfolio.ts";
import { PROTOCOL_LABELS, type SnapshotIndex, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { useMediaQuery } from "../lib/theme.ts";
import { safeHref } from "../lib/url.ts";
import { positionIconProps } from "./Overview.tsx";
import { FutureMapLink, HeaderApy, SharePriceSpark, WorthIt, YieldPanel } from "./PositionYield.tsx";

/** "in 3 days" — counted from now, or from the snapshot if it is newer. */
export function pendingWhen(executableAt: string, asOf: string, now: Date = new Date()): string {
  const t = new Date(executableAt).getTime();
  if (Number.isNaN(t)) return "no date";
  const ref = Math.max(now.getTime(), new Date(asOf).getTime());
  if (t <= ref) return "executable now";
  const days = Math.round((t - ref) / 86_400_000);
  if (days <= 0) return "within a day";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

/** "yUSD-demo / USDC (91.5%)" → "yUSD-demo / USDC · LLTV 91.5%": the bare percentage reads as a share. */
export function lltvLabel(label: string): string {
  return label.replace(/\s*\((\d+(?:\.\d+)?%)\)/, " · LLTV $1");
}

export function exitHeadline(p: Position): string {
  const now = exitNow(p);
  const v = p.valueUsd.v;
  if (!now || now.share.v === null || v === null) return "Not known: the vault does not report it.";
  if (now.share.v >= 0.9995) return `All ${formatUsd(v)} can be withdrawn now.`;
  const usd = now.usd.v ?? now.share.v * v;
  if (usd < 0.5) return `$0 of ${formatUsd(v)} can be withdrawn now.`;
  return `${formatUsd(usd)} of ${formatUsd(v)} (${formatPct(now.share.v)}) can be withdrawn now.`;
}

export function toFreeLine(ratio: number | null): string | null {
  if (ratio === null) return null;
  if (ratio <= 1) {
    const pct = ratio * 100;
    const text = pct >= 1 ? formatPct(ratio) : `${Number(pct.toPrecision(1)).toString()}%`;
    return `You are ${text} of the pool's free liquidity.`;
  }
  return `Your position is ${ratio.toFixed(1)}× the free liquidity. You cannot fully exit now.`;
}

const MECH: Record<string, string> = {
  instant: "instant",
  queue: "queue",
  dex: "DEX",
  "limit-expansion": "limit expansion",
  unknown: "unknown",
};

function Header({ index, p }: { index: SnapshotIndex; p: Position }) {
  const sym = index.node(p.denomAssetId)?.symbol ?? "";
  return (
    <section className="panel grid gap-6 p-5 md:p-6 lg:grid-cols-[minmax(0,1fr)_auto]" aria-label="Position">
      <div className="flex min-w-0 items-start gap-4">
        <TokenIcon {...positionIconProps(index, p)} size={36} />
        <div className="min-w-0">
          <h1 className="text-h1 font-semibold text-balance text-ink" data-testid="position-title">
            {p.label}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-body-sm text-ink-2">
            <span>
              {PROTOCOL_LABELS[p.protocol]} · {CHAIN_NAMES[p.chainId]}
            </span>
            <AddressChip address={p.tokenAddress} chainId={p.chainId} />
          </div>
          <Link
            to={`/exposure?focus=${encodeURIComponent(p.venueId ?? p.nodeId)}`}
            className="mt-3 inline-block text-body-sm font-medium text-accent hover:underline"
          >
            See on the map →
          </Link>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-4 self-end sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <dt>
            <Labelled help="position-value" className="text-body-sm font-medium text-ink-2">
              Value
            </Labelled>
          </dt>
          <dd className="mt-1 text-num-lg font-semibold text-ink">
            <Figure num={p.valueUsd} format="usd" label="Value" nullReason="No price is available for this asset." />
          </dd>
          <dd className="text-label text-ink-3 tnum">
            <Figure num={p.balanceToken} format="token" label="Balance" /> {sym}
          </dd>
        </div>
        <div>
          <dt>
            <Labelled help="share-price" className="text-body-sm font-medium text-ink-2">
              Share price
            </Labelled>
          </dt>
          <dd className="mt-1 text-num-lg font-semibold text-ink">
            <Figure
              num={p.sharePrice}
              format="price"
              label="Share price"
              nullReason={
                p.protocol === "aave-v3" ? "aTokens grow in balance, not in price." : "Not applicable to this position."
              }
            />
            <SharePriceSpark p={p} />
          </dd>
        </div>
        <div>
          <dt>
            <Labelled help="position-apy" className="text-body-sm font-medium text-ink-2">
              APY
            </Labelled>
          </dt>
          <dd className="mt-1 text-num-lg font-semibold text-ink">
            <HeaderApy p={p} />
          </dd>
          {p.apy.realized30d?.v == null && (p.apy.base || p.apy.reward) && (
            <dd className="text-label text-ink-3 tnum">
              {p.apy.base?.v != null && `base ${formatPct(p.apy.base.v)}`}
              {p.apy.reward?.v ? ` · reward ${formatPct(p.apy.reward.v)}` : ""}
            </dd>
          )}
        </div>
      </dl>
    </section>
  );
}

function CanILeave({ index, p }: { index: SnapshotIndex; p: Position }) {
  const venue = p.venueId ? index.node(p.venueId) : undefined;
  const paused = venue?.flags.includes("paused") || venue?.flags.includes("frozen");
  const now = exitNow(p);
  const total = p.exit.poolTotalUsd?.v ?? null;
  const free = p.exit.poolFreeUsd?.v ?? null;
  const v = p.valueUsd.v ?? 0;
  const steps = p.exit.steps;
  const flat = steps.length > 0 && steps.every((s) => s.share.v === steps[0]?.share.v);
  const zero = now?.share.v === 0;
  return (
    <Panel title="Can I leave?" help="exit" testId="can-i-leave">
      {paused && (
        <Notice tone="loss" className="mb-3">
          Withdrawals are paused by the protocol.
        </Notice>
      )}
      <p
        className={`text-h3 font-semibold text-balance ${zero ? "text-warn" : "text-ink"}`}
        data-testid="exit-headline"
      >
        {exitHeadline(p)}
      </p>
      {zero && now && (
        <p className="mt-1 text-body-sm text-warn">
          {now.note || "Withdrawals go through a queue. Queue length is not read yet."}
        </p>
      )}
      {toFreeLine(p.exit.positionToFree?.v ?? null) && (
        <p className="mt-1 flex items-center gap-1.5 text-body text-ink-2">
          {toFreeLine(p.exit.positionToFree?.v ?? null)}
          <HelpTip id="position-to-free" />
        </p>
      )}
      {p.protocol === "erc20" ? (
        <p className="mt-4 text-body text-ink-2">Held in your wallet. Nothing can queue the exit.</p>
      ) : total !== null && total > 0 && free !== null ? (
        <div className="mt-5" data-testid="pool-bar">
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-[color-mix(in_oklab,var(--lt-ok)_28%,var(--lt-surface-2))]">
            <div
              className="absolute inset-y-0 left-0 bg-ink-3/70"
              style={{ width: `${Math.min(100, ((total - free) / total) * 100)}%` }}
            />
            <div
              className="absolute inset-y-0 bg-accent"
              style={{
                left: `${Math.min(99.5, ((total - free) / total) * 100)}%`,
                width: `max(2px, ${Math.min(100, (v / total) * 100)}%)`,
              }}
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-3 tnum">
            <span>
              <span className="mr-1 inline-block h-2 w-2 rounded-xs bg-ink-3/70 align-middle" />
              borrowed {formatValue(total - free, "usdCompact")}
            </span>
            <span>
              <span className="mr-1 inline-block h-2 w-2 rounded-xs bg-[color-mix(in_oklab,var(--lt-ok)_45%,var(--lt-surface-2))] align-middle" />
              free {formatValue(free, "usdCompact")}
            </span>
            <span>
              <span className="mr-1 inline-block h-2 w-0.5 bg-accent align-middle" />
              you {formatValue(v, "usdCompact")}
            </span>
            <HelpTip id="pool-bar" />
          </div>
        </div>
      ) : null}
      {steps.length > 0 && (
        <div className="mt-5 border-t border-line pt-3 text-body-sm text-ink-3" data-testid="horizons">
          {flat ? (
            <p className="flex flex-wrap items-center gap-1.5">
              {steps
                .map(
                  (s) =>
                    `${s.horizon === "now" ? "Now" : s.horizon} ${s.share.v !== null ? formatPct(s.share.v) : "—"}`,
                )
                .join(" · ")}
              <span>· {MECH[steps[0]?.mechanism ?? "unknown"]}. Later horizons are not modelled yet.</span>
              <HelpTip id="exit-now" />
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {steps.map((s) => (
                <div key={s.horizon}>
                  <div className="text-label text-ink-3">{s.horizon === "now" ? "Now" : s.horizon}</div>
                  <div className="text-body text-ink tnum">{s.share.v !== null ? formatPct(s.share.v) : "—"}</div>
                  <div className="text-label text-ink-3">{MECH[s.mechanism]}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function MadeOf({ index, p }: { index: SnapshotIndex; p: Position }) {
  const venue = p.venueId ? index.node(p.venueId) : undefined;
  const v = p.valueUsd.v ?? 0;
  const venueTotal = p.composition.reduce((a, r) => a + (r.allocationUsd.v ?? 0), 0);
  const k = venueTotal > 0 ? v / venueTotal : 0;
  const [all, setAll] = useState(false);
  if (p.protocol === "erc20") {
    const asset = index.node(p.denomAssetId);
    const issuer = index.outgoing(p.denomAssetId).find((e) => e.kind === "issued_by");
    const backs = index.outgoing(p.denomAssetId).filter((e) => e.kind === "backed_by");
    return (
      <Panel title="What it is made of" help="composition">
        <p className="text-body text-ink-2">A plain token balance.</p>
        <dl className="mt-3 grid grid-cols-[120px_minmax(0,1fr)] gap-y-1.5 text-body-sm">
          <dt className="text-ink-3">Asset</dt>
          <dd className="text-ink">{displayName(asset, p.denomAssetId).name}</dd>
          {issuer && (
            <>
              <dt className="text-ink-3">Issuer</dt>
              <dd className="text-ink">{displayName(index.node(issuer.to), issuer.to).name}</dd>
            </>
          )}
          {backs.length > 0 && (
            <>
              <dt className="text-ink-3">Backed by</dt>
              <dd className="text-ink">{backs.map((b) => displayName(index.node(b.to), b.to).name).join(", ")}</dd>
            </>
          )}
        </dl>
      </Panel>
    );
  }
  if (isUnmapped(index, venue) || p.composition.length === 0) {
    const url = typeof venue?.attrs.url === "string" ? safeHref(venue.attrs.url) : null;
    const llama = typeof venue?.attrs.llamaRiskUrl === "string" ? safeHref(venue.attrs.llamaRiskUrl) : null;
    return (
      <Panel title="What it is made of" help="flag-unmapped" testId="made-of">
        <div className="hatch-neutral mb-3 h-1.5 w-full rounded-full opacity-60" aria-hidden="true" />
        <p className="text-body text-pretty text-ink-2">
          Lookthrough does not read inside this vault. It knows the total ({formatUsd(v)}) and what the vault reports as
          withdrawable. What the vault lends against is not visible here.
        </p>
        <div className="mt-3 flex flex-wrap gap-3 text-body-sm">
          {url && (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent hover:underline"
            >
              Open the protocol app <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          {llama && (
            <a
              href={llama}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent hover:underline"
            >
              DefiLlama Risk <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </div>
      </Panel>
    );
  }
  const pooled = p.protocol === "aave-v3";
  const rows = [...p.composition].sort((a, b) => (b.shareOfVenue.v ?? 0) - (a.shareOfVenue.v ?? 0));
  if (pooled) {
    const shown = all ? rows : rows.slice(0, 8);
    return (
      <Panel title="What it is made of · estimate" help="pooled-group" testId="made-of" flush>
        <p className="px-5 pb-3 text-body text-pretty text-ink-2 xl:px-6">
          Shared pool: your deposit is lent to all borrowers against the pool's collateral. Shares below are a pro-rata
          estimate.
        </p>
        <table className="w-full text-body-sm">
          <thead>
            <tr className="border-y border-line text-left text-label text-ink-3">
              <th className="h-9 pl-5 font-medium xl:pl-6">Collateral</th>
              <th className="pr-4 text-right font-medium">Share</th>
              <th className="pr-5 text-right font-medium xl:pr-6">Your dollars</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const id = r.collateralAssetId;
              return (
                <tr key={r.marketId ?? "idle"} className="h-10 border-b border-line last:border-b-0">
                  <td className="pl-5 text-ink xl:pl-6">{id ? displayName(index.node(id), id).short : "Idle"}</td>
                  <td className="pr-4 text-right text-ink-2">
                    <span className="inline-flex items-center gap-2 tnum">
                      {r.shareOfVenue.v !== null ? formatPct(r.shareOfVenue.v) : "—"}
                      <ShareBar share={r.shareOfVenue.v} width={48} />
                    </span>
                  </td>
                  <td className="pr-5 text-right text-ink tnum xl:pr-6">{formatUsd((r.allocationUsd.v ?? 0) * k)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length > 8 && (
          <button
            type="button"
            onClick={() => setAll((a) => !a)}
            className="m-4 text-body-sm font-medium text-accent hover:underline"
          >
            {all ? "Show fewer" : `${rows.length - 8} others`}
          </button>
        )}
      </Panel>
    );
  }
  const view = rows.map((r) => {
    const m = r.marketId ? index.node(r.marketId) : undefined;
    const oracle = r.oracleId ? index.node(r.oracleId) : undefined;
    return {
      key: r.marketId ?? "idle",
      marketId: r.marketId,
      name: r.marketId ? displayName(m, r.marketId).name.replace(/\s*\(\d+(?:\.\d+)?%\)/, "") : "Idle in the vault",
      oracle: oracle ? displayName(oracle, r.oracleId ?? "").short : null,
      kind: r.oracleKind,
      r,
    };
  });
  const nameCell = (x: (typeof view)[number]) =>
    x.marketId ? (
      <Link
        to={`/exposure?focus=${encodeURIComponent(x.marketId)}`}
        className="block truncate text-ink hover:text-accent"
      >
        {x.name}
      </Link>
    ) : (
      <span className="block truncate text-ink-2">{x.name}</span>
    );
  const oracleLine = (x: (typeof view)[number]) =>
    x.oracle ? (
      <span className="flex min-w-0 items-center gap-1.5 text-label text-ink-3">
        <span className="truncate">{x.oracle}</span>
        {x.kind && <span className="shrink-0 rounded-full bg-surface-2 px-1.5">{x.kind}</span>}
      </span>
    ) : null;
  return (
    <Panel title="What it is made of" help="composition" testId="made-of" flush>
      <ul className="md:hidden">
        {view.map((x) => (
          <li key={x.key} className="border-t border-line px-5 py-3">
            <div className="flex items-baseline justify-between gap-3 text-body-sm">
              <span className="min-w-0 flex-1">{nameCell(x)}</span>
              <span className="shrink-0 text-ink tnum">{formatUsd((x.r.allocationUsd.v ?? 0) * k)}</span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-3 text-label text-ink-3 tnum">
              <span className="inline-flex items-center gap-2">
                <ShareBar share={x.r.shareOfVenue.v} width={40} />
                {x.r.shareOfVenue.v !== null ? formatPct(x.r.shareOfVenue.v) : "—"} of vault
              </span>
              <span>
                {x.r.lltv?.v != null ? `LLTV ${formatPct(x.r.lltv.v)}` : ""}
                {x.r.utilization?.v != null ? ` · util ${formatPct(x.r.utilization.v)}` : ""}
              </span>
            </div>
            {oracleLine(x)}
          </li>
        ))}
      </ul>
      <table className="hidden w-full table-fixed text-body-sm md:table">
        <colgroup>
          <col />
          <col className="w-[128px]" />
          <col className="w-[96px]" />
          <col className="w-[72px]" />
          <col className="w-[104px]" />
        </colgroup>
        <thead>
          <tr className="border-y border-line text-left text-label text-ink-3">
            <th className="h-9 pl-5 font-medium xl:pl-6">Market · oracle</th>
            <th className="pr-4 text-right font-medium">Share of vault</th>
            <th className="pr-4 text-right font-medium">Your dollars</th>
            <th className="pr-4 text-right font-medium">
              <Labelled help="lltv">LLTV</Labelled>
            </th>
            <th className="pr-5 text-right font-medium xl:pr-6">
              <Labelled help="utilization">Utilisation</Labelled>
            </th>
          </tr>
        </thead>
        <tbody>
          {view.map((x) => (
            <tr key={x.key} className="border-b border-line last:border-b-0">
              <td className="py-2.5 pr-4 pl-5 xl:pl-6">
                {nameCell(x)}
                {oracleLine(x)}
              </td>
              <td className="pr-4 text-right text-ink-2">
                <span className="inline-flex items-center gap-2 tnum">
                  {x.r.shareOfVenue.v !== null ? formatPct(x.r.shareOfVenue.v) : "—"}
                  <ShareBar share={x.r.shareOfVenue.v} width={40} />
                </span>
              </td>
              <td className="pr-4 text-right text-ink tnum">{formatUsd((x.r.allocationUsd.v ?? 0) * k)}</td>
              <td className="pr-4 text-right text-ink-2 tnum">
                {x.r.lltv ? <Figure num={x.r.lltv} format="pct" label="LLTV" /> : "—"}
              </td>
              <td className="pr-5 text-right text-ink-2 tnum xl:pr-6">
                {x.r.utilization ? <Figure num={x.r.utilization} format="pct" label="Utilisation" /> : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

const DEP_KINDS: { kind: string; label: string; help: string }[] = [
  { kind: "runs_on", label: "Protocol", help: "position-deps" },
  { kind: "denominated_in", label: "Asset", help: "position-deps" },
  { kind: "priced_by", label: "Oracle", help: "axis-oracle" },
  { kind: "curated_by", label: "Curator", help: "axis-curator" },
  { kind: "lives_on", label: "Chain", help: "position-deps" },
];

function DependsOn({ index, p }: { index: SnapshotIndex; p: Position }) {
  const from = [p.nodeId, ...(p.venueId ? [p.venueId] : [])];
  const edges = from.flatMap((id) => index.outgoing(id));
  const markets = p.composition.map((r) => r.oracleId).filter((x): x is string => !!x);
  const rows = DEP_KINDS.map((d) => {
    const ids =
      d.kind === "priced_by"
        ? [...new Set(markets)]
        : [...new Set(edges.filter((e) => e.kind === d.kind).map((e) => e.to))];
    return { ...d, ids };
  });
  return (
    <Panel title="Depends on" help="position-deps" testId="depends-on">
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-2 text-body-sm">
        {rows.map((r) => (
          <div key={r.kind} className="contents">
            <dt className="text-ink-3">{r.label}</dt>
            <dd className="min-w-0 text-ink">
              {r.ids.length === 0 ? (
                <span className="text-ink-3">{r.kind === "curated_by" ? "none" : "—"}</span>
              ) : (
                r.ids.slice(0, 4).map((id, i) => {
                  const n = index.node(id) as GraphNode | undefined;
                  const d = displayName(n, id);
                  return (
                    <span key={id}>
                      {i > 0 && ", "}
                      <Link to={`/exposure?focus=${encodeURIComponent(id)}`} className="hover:text-accent">
                        {d.short}
                      </Link>
                      {n?.type === "oracle" && typeof n.attrs.oracleKind === "string" && (
                        <span className="text-ink-3"> ({n.attrs.oracleKind})</span>
                      )}
                    </span>
                  );
                })
              )}
              {r.ids.length > 4 && <span className="text-ink-3"> +{r.ids.length - 4}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}

function Signals({ index, p }: { index: SnapshotIndex; p: Position }) {
  const list = useMemo(
    () =>
      mergedSignals(index)
        .flatMap((s) => (s.members.length ? s.members : [s]))
        .filter((s) => s.positionIds.includes(p.id))
        .sort((a, b) => (a.category === "risk" ? 0 : 1) - (b.category === "risk" ? 0 : 1) || b.severity - a.severity),
    [index, p.id],
  );
  return (
    <Panel title="Signals" help="signals" testId="position-signals">
      {list.length === 0 ? (
        <p className="text-body-sm text-ink-3">Nothing flagged for this position.</p>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((s, i) => (
            <li
              key={s.key}
              className={`flex items-start gap-2 text-body-sm ${i > 0 && s.category !== "risk" && list[i - 1]?.category === "risk" ? "border-t border-line pt-2.5" : ""}`}
            >
              <span className="mt-[5px]">
                <SeverityGlyph sev={s.severity} size={9} tone={s.category === "coverage" ? "coverage" : undefined} />
              </span>
              <span className="flex-1 text-pretty text-ink">{s.title}</span>
              <HelpTip id={s.helpId} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Pending({ index, p }: { index: SnapshotIndex; p: Position }) {
  const future = useFutureQuery(p.pending.length > 0);
  if (p.protocol === "erc20" || p.protocol === "aave-v3") return null;
  const lookup = collateralLookup(index.snapshot.positions, index.label);
  return (
    <Panel title="Pending changes and what they do" help="pending" testId="pending">
      {p.pending.length === 0 ? (
        <p className="text-body-sm text-ink-3">No queued changes in this snapshot.</p>
      ) : (
        <ol className="flex flex-col gap-3 border-l border-line pl-3">
          {p.pending.map((c) => (
            <li key={c.f} className="text-body-sm">
              <div className="text-ink">{c.description}</div>
              <div className="text-label text-ink-3">
                {c.executableAt ? pendingWhen(c.executableAt, index.snapshot.asOf) : "no date"}
              </div>
              {future.data && (
                <div className="mt-1 text-body-sm text-ink" data-testid="pending-effect">
                  {pendingEffect(c, future.data, lookup, null)}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {p.pending.length > 0 && <FutureMapLink />}
    </Panel>
  );
}

const FACT_NAMES: Record<string, string> = {
  "apy.base": "Base APY",
  "apy.reward": "Reward APY",
  "apy.stated": "Stated APY",
  balanceToken: "Token balance",
  valueUsd: "Position value",
  sharePrice: "Share price",
  "exit.positionToFree": "Position / free liquidity",
  freeUsd: "Venue free liquidity",
  tvlUsd: "Venue TVL",
  usd: "Venue look-through value",
  utilization: "Venue utilisation",
};
const HORIZON_SHORT: Record<string, string> = { now: "now", "24h": "24h", "7d": "7 days", "30d": "30 days" };

/** Human name of a position or venue fact; the raw id stays in the tooltip. */
export function factName(id: string, prefixes: string[]): string {
  const prefix = prefixes.find((x) => id.startsWith(x));
  const key = prefix ? id.slice(prefix.length) : id;
  if (FACT_NAMES[key]) return FACT_NAMES[key];
  const exit = /^exit\.([^.]+)\.(share|usd)$/.exec(key);
  if (exit) return `${exit[2] === "share" ? "Exit share" : "Exit dollars"}, ${HORIZON_SHORT[exit[1] ?? ""] ?? exit[1]}`;
  const alloc = /^alloc\.(.+)\.(share|usd)$/.exec(key);
  if (alloc) return `${alloc[2] === "share" ? "Allocation share" : "Allocation"} · ${shortIds(alloc[1] ?? "")}`;
  return shortIds(key);
}

function Receipts({ index, p }: { index: SnapshotIndex; p: Position }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const prefixes = [`pos:${p.id}.`, ...(p.venueId ? [`${p.venueId}.`] : [])];
  const ids = Object.keys(index.snapshot.facts).filter((id) => prefixes.some((x) => id.startsWith(x)));
  const list = ids.filter((id) => !q || id.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="panel" data-testid="receipts">
      <div className="flex items-center gap-2 px-5 py-4 xl:px-6">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-2 text-left"
        >
          <ChevronDown
            size={15}
            className={`text-ink-3 transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
          <span className="text-body font-medium text-ink">
            Receipts: <span className="tnum">{ids.length}</span> facts behind this page
          </span>
        </button>
        <HelpTip id="receipts" />
      </div>
      {open && (
        <div className="border-t border-line px-5 pb-4 xl:px-6">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter facts"
            aria-label="Filter facts"
            className="mt-3 h-8 w-64 max-w-full rounded-sm border border-line-strong bg-surface-1 px-2.5 text-body-sm text-ink outline-none placeholder:text-ink-3 focus:border-accent"
          />
          <div className="lt-scroll-x mt-3">
            <table className="w-full min-w-[560px] text-body-sm">
              <thead>
                <tr className="border-b border-line text-left text-label text-ink-3">
                  <th className="h-8 font-medium">What</th>
                  <th className="pr-4 text-right font-medium">Value</th>
                  <th className="pr-4 font-medium">Source</th>
                  <th className="font-medium">Confidence</th>
                </tr>
              </thead>
              <tbody>
                {list.map((id) => {
                  const f = index.snapshot.facts[id];
                  if (!f) return null;
                  return (
                    <tr key={id} className="h-9 border-b border-line last:border-b-0">
                      <td className="max-w-[260px] truncate text-ink-2" title={id}>
                        {factName(id, prefixes)}
                      </td>
                      <td className="pr-4 text-right text-ink">
                        {typeof f.value === "number" ? (
                          <Figure num={{ v: f.value, f: id }} format="number" label={factName(id, prefixes)} />
                        ) : (
                          String(f.value ?? "—")
                        )}
                      </td>
                      <td className="pr-4 text-ink-3">{f.source.kind}</td>
                      <td className="text-ink-3">{f.confidence}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

export function PositionPage() {
  const { id } = useParams();
  const index = useSnapshotIndex();
  const p = id ? index.position(id) : undefined;
  const narrow = useMediaQuery("(max-width: 767px)");
  if (!p) {
    return (
      <div className="flex flex-col gap-3 py-10" data-testid="position-missing">
        <h1 className="text-h1 font-semibold text-ink">No such position.</h1>
        <Link to="/positions" className="text-body text-accent hover:underline">
          Back to Positions
        </Link>
      </div>
    );
  }
  const st = positionStatus(index, p);
  const back = (
    <Link to="/positions" className="inline-flex items-center gap-1 text-body-sm text-ink-2 hover:text-accent">
      ← Positions
    </Link>
  );
  let body: ReactNode;
  if (st === "empty") {
    body = (
      <Panel title="Empty">
        <p className="text-body text-ink-2">This position is empty. It is kept because it is in your config.</p>
      </Panel>
    );
  } else if (st === "failed") {
    body = <Notice tone="warn">Could not be read in this snapshot. Refresh from the data status chip to retry.</Notice>;
  } else {
    body = (
      <>
        {st === "unpriced" && (
          <Notice>
            No price is available for {index.node(p.denomAssetId)?.symbol ?? "this asset"}, so dollar figures are
            missing. Token amounts are exact.
          </Notice>
        )}
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
          {narrow ? (
            <>
              <CanILeave index={index} p={p} />
              <YieldPanel index={index} p={p} />
              <WorthIt index={index} p={p} />
              <Signals index={index} p={p} />
              <MadeOf index={index} p={p} />
              <DependsOn index={index} p={p} />
              <Pending index={index} p={p} />
            </>
          ) : (
            <>
              <div className="flex min-w-0 flex-col gap-4 xl:col-span-8">
                <CanILeave index={index} p={p} />
                <YieldPanel index={index} p={p} />
                <WorthIt index={index} p={p} />
                <MadeOf index={index} p={p} />
              </div>
              {/* 1024 (§3.5.2): the side panels go under the main column, two per row */}
              <div
                className="grid min-w-0 grid-cols-1 items-start gap-4 md:grid-cols-2 xl:col-span-4 xl:grid-cols-1"
                data-testid="position-side"
              >
                <div className="flex min-w-0 flex-col gap-4 xl:contents">
                  <div className="min-w-0 xl:order-1">
                    <DependsOn index={index} p={p} />
                  </div>
                  <div className="min-w-0 xl:order-3">
                    <Pending index={index} p={p} />
                  </div>
                </div>
                <div className="min-w-0 xl:order-2">
                  <Signals index={index} p={p} />
                </div>
              </div>
            </>
          )}
        </div>
        <Receipts index={index} p={p} />
      </>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {back}
      <Header index={index} p={p} />
      {body}
    </div>
  );
}
