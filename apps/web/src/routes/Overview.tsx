import type { ExposureAxisId, Position } from "@lookthrough/schema";
import { useQueries } from "@tanstack/react-query";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Figure } from "../components/Figure.tsx";
import { SeverityGlyph } from "../components/Severity.tsx";
import { TokenIcon } from "../components/TokenIcon.tsx";
import { Button, Notice, PageHeader, Panel, ShareBar, Skeleton } from "../components/ui.tsx";
import { useClients } from "../data/index.ts";
import { usePresetsQuery } from "../data/queries.ts";
import { HelpTip, Labelled } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatPct, formatUsd, formatUsdCompact, MINUS, THIN } from "../lib/format.ts";
import { displayName } from "../lib/names.ts";
import {
  axisCoverage,
  coverage,
  exitNow,
  mergedSignals,
  type NSignal,
  sortedPositions,
  topDependency,
  totals,
} from "../lib/portfolio.ts";
import { positionAxisDollars } from "../lib/positionDeps.ts";
import { resultKind, toScenarios } from "../lib/scenarios.ts";
import { PROTOCOL_LABELS, type SnapshotIndex, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { usablePresets } from "../lib/stress-knobs.ts";
import { monthlyYield, monthsText } from "../lib/yield.ts";
import { SinceYesterday, TotalSparkline } from "./OverviewHistory.tsx";

/* -------------------------------------------------------------------- hero */

function barTone(share: number | null): "ok" | "ink" | "warn" {
  if (share === null) return "ink";
  return share >= 0.9 ? "ok" : share >= 0.5 ? "ink" : "warn";
}

function Hero({ index }: { index: SnapshotIndex }) {
  const s = index.snapshot;
  const t = totals(index);
  const excluded = [...t.unpriced, ...t.failed];
  const apyLow = t.apyCoverageShare !== null && t.apyCoverageShare < 0.1;
  return (
    <section
      className="panel grid gap-x-10 gap-y-6 p-5 md:p-6 lg:grid-cols-[minmax(0,1fr)_auto] xl:p-8"
      aria-label="Portfolio"
    >
      <div className="min-w-0">
        <Labelled help="total-value" className="text-body-sm font-medium text-ink-2">
          Total value
        </Labelled>
        <div className="mt-2 flex flex-wrap items-end gap-x-6 gap-y-2">
          <div className="lt-headline text-display font-semibold tracking-[-0.035em] text-ink">
            <Figure
              num={s.totals.valueUsd}
              format="usd"
              label="Total value"
              testId="total-value"
              plain
              helpId="total-value"
            />
          </div>
          <TotalSparkline />
        </div>
        <p className="mt-2 text-body text-ink-2" data-testid="hero-subline">
          {s.synthetic ? "Fictional portfolio · " : ""}
          {t.active} position{t.active === 1 ? "" : "s"} · {s.wallets.length} wallet{s.wallets.length === 1 ? "" : "s"}
        </p>
        {excluded.length > 0 && (
          <p className="mt-1 text-body-sm text-ink-3" data-testid="hero-excludes">
            Excludes{" "}
            {excluded.map((p, i) => (
              <Fragment key={p.id}>
                {i > 0 && (i === excluded.length - 1 ? " and " : ", ")}
                <Link to={`/positions/${p.id}`} className="text-ink-2 hover:text-accent">
                  {p.label}
                </Link>{" "}
                ({p.st === "failed" ? "source failed" : "no price"})
              </Fragment>
            ))}
            .
          </p>
        )}
        {t.estimatedUsd !== null && t.estimatedUsd > 0 && (
          <p className="mt-1 text-body-sm text-ink-3">Includes {formatUsd(t.estimatedUsd)} valued by estimate.</p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-8 gap-y-5 self-end sm:gap-x-12">
        <div className="min-w-0" data-testid="hero-withdrawable">
          <Labelled help="withdrawable-now" className="text-body-sm font-medium text-ink-2">
            Withdrawable now
          </Labelled>
          <div className="mt-2 text-num-lg font-semibold text-ink">
            <Figure num={s.totals.withdrawableNowUsd} format="usd" label="Withdrawable now" helpId="withdrawable-now" />
          </div>
          <div className="mt-2 flex items-center gap-2 text-body-sm text-ink-2 tnum">
            <ShareBar share={t.withdrawableShare} width={120} tone={barTone(t.withdrawableShare)} />
            {t.withdrawableShare !== null ? formatPct(t.withdrawableShare) : "—"}
          </div>
        </div>
        <HeroYield index={index} t={t} apyLow={apyLow} />
      </div>
    </section>
  );
}

/** Hero yield (§9.2): realised first when it covers at least half of the yield-bearing value. */
function HeroYield({ index, t, apyLow }: { index: SnapshotIndex; t: ReturnType<typeof totals>; apyLow: boolean }) {
  const s = index.snapshot;
  const realised = s.totals.realizedApy;
  const cov = s.totals.realizedCoverageShare?.v ?? null;
  const useRealised = realised?.v != null && cov !== null && cov >= 0.5;
  if (useRealised)
    return (
      <div className="min-w-0" data-testid="hero-apy">
        <Labelled help="yield-realised" className="text-body-sm font-medium text-ink-2">
          Yield
        </Labelled>
        <div className="mt-2 flex items-baseline gap-2 text-num-lg font-semibold whitespace-nowrap text-ink">
          <Figure num={realised} format="pct" label="Realised yield" helpId="yield-realised" />
          <span className="text-body-sm font-normal text-ink-2">realised (30 days)</span>
        </div>
        <div className="mt-2 text-body-sm text-ink-3" data-testid="hero-apy-stated">
          {s.totals.statedApy.v !== null ? <>stated {formatPct(s.totals.statedApy.v)} · </> : null}
          on {formatPct(cov)} of value
        </div>
      </div>
    );
  return (
    <div className="min-w-0" data-testid="hero-apy">
      <Labelled help="stated-apy" className="text-body-sm font-medium text-ink-2">
        Stated APY
      </Labelled>
      <div className="mt-2 text-num-lg font-semibold text-ink">
        {apyLow ? (
          <span className="text-ink-3">—</span>
        ) : (
          <Figure num={s.totals.statedApy} format="pct" label="Stated APY" helpId="stated-apy" />
        )}
      </div>
      <div className="mt-2 text-body-sm text-ink-3">
        {t.apyCoverageShare !== null
          ? apyLow
            ? `APY is known for ${formatPct(t.apyCoverageShare)} of value only`
            : `on ${formatPct(t.apyCoverageShare)} of value`
          : `reported for ${t.apyKnown} of ${t.apyCount} positions`}
      </div>
    </div>
  );
}

/* --------------------------------------------------------- needs attention */

function SignalLine({ s, index, nested = false }: { s: NSignal; index: SnapshotIndex; nested?: boolean }) {
  const [open, setOpen] = useState(false);
  const node = s.nodeId ? index.node(s.nodeId) : undefined;
  const coverageTone = s.category === "coverage" ? "coverage" : undefined;
  const sev = s.category === "coverage" && s.severity > 3 ? 3 : s.severity;
  const target =
    s.positionIds.length === 1 && s.members.length === 0
      ? `/positions/${s.positionIds[0]}`
      : node
        ? `/exposure?focus=${encodeURIComponent(node.id)}`
        : null;
  return (
    <li
      className={nested ? "py-1.5" : "border-t border-line py-3 first:border-t-0"}
      data-testid="signal"
      data-code={s.code}
      data-severity={s.severity}
    >
      <div className="flex items-start gap-3">
        <span className="mt-[5px] flex w-3 shrink-0 justify-center">
          <SeverityGlyph sev={sev} size={nested ? 8 : 11} tone={coverageTone} />
        </span>
        <div className="min-w-0 flex-1">
          <p className={`${nested ? "text-body-sm text-ink-2" : "text-body text-ink"} text-pretty`}>
            {target && !nested ? (
              <Link to={target} className="hover:text-accent">
                {s.title}
              </Link>
            ) : nested && node ? (
              <Link to={`/exposure?focus=${encodeURIComponent(node.id)}`} className="hover:text-accent">
                {displayName(node).name}
                {s.share !== null && <span className="ml-2 text-ink-3 tnum">{formatPct(s.share)}</span>}
              </Link>
            ) : (
              s.title
            )}
          </p>
          {s.members.length > 1 && !nested && (
            <>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen((o) => !o)}
                className="mt-1 inline-flex items-center gap-1 text-body-sm text-ink-3 hover:text-ink"
              >
                {open ? "Hide" : `Show ${s.members.length}`}
                <ChevronDown
                  size={13}
                  className={`transition-transform ${open ? "rotate-180" : ""}`}
                  aria-hidden="true"
                />
              </button>
              {open && (
                <ul className="mt-1">
                  {s.members.map((m) => (
                    <SignalLine key={m.key} s={m} index={index} nested />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
        {!nested && <HelpTip id={s.helpId} className="mt-[3px]" />}
      </div>
    </li>
  );
}

function NeedsAttention({ index }: { index: SnapshotIndex }) {
  const signals = useMemo(() => {
    const list = mergedSignals(index).filter((s) => s.severity >= 1 || s.category !== "coverage");
    return list.sort((a, b) => b.severity - a.severity || (b.usd ?? 0) - (a.usd ?? 0));
  }, [index]);
  const [all, setAll] = useState(false);
  const cov = coverage(index);
  const shown = all ? signals : signals.slice(0, 3);
  return (
    <Panel
      title="Needs attention"
      help="signals"
      aside={signals.length > 0 ? <span className="tnum text-ink-3">{signals.length}</span> : null}
      className="lg:col-span-7"
      testId="needs-attention"
      id="attention"
    >
      {signals.length === 0 ? (
        <p className="text-body text-ink-2">
          Nothing flagged in this snapshot. <span className="text-ink-3">The "?" lists what is checked.</span>
        </p>
      ) : (
        <ul data-testid="signals">
          {shown.map((s) => (
            <SignalLine key={s.key} s={s} index={index} />
          ))}
        </ul>
      )}
      {signals.length > 3 && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="mt-1 inline-flex items-center gap-1 text-body-sm font-medium text-accent hover:underline"
        >
          {all ? "Show fewer" : `All ${signals.length}`}
          <ArrowRight size={13} className={all ? "-rotate-90" : "rotate-90"} aria-hidden="true" />
        </button>
      )}
      {cov && (
        <div
          className="mt-4 flex items-start gap-2 border-t border-line pt-3 text-body-sm text-ink-3"
          data-testid="coverage-line"
        >
          <span className="min-w-0 flex-1 text-pretty">
            Look-through coverage: {formatPct(cov.mappedShare)} of value mapped · {formatPct(cov.unmappedShare)} in
            vaults not mapped · {formatPct(cov.unknownBackingShare)} unknown backing.
          </span>
          <HelpTip id="coverage" />
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------ worst scenarios */

export function lossText(low: number, v: number, high: number, kind: ReturnType<typeof resultKind>): string {
  if (kind === "not-modelled") return "not modelled";
  if (kind === "point" || Math.abs(high - low) < 0.5) return high < 0.5 ? "$0" : `${MINUS}${formatUsd(v)}`;
  if (kind === "bound") return `$0${THIN}–${THIN}${formatUsd(high)}`;
  return `${formatUsd(low)}${THIN}–${THIN}${formatUsd(high)}`;
}

function WorstScenarios({ index }: { index: SnapshotIndex }) {
  const presets = usePresetsQuery();
  const { stress, source } = useClients();
  const scenarios = useMemo(
    () =>
      presets.data
        ? toScenarios(
            usablePresets(presets.data, (id) => !!index.node(id)),
            index,
          )
        : [],
    [presets.data, index],
  );
  const results = useQueries({
    queries: scenarios.map((p) => ({
      queryKey: ["stress", source, JSON.stringify({ ...p.request, snapshotId: index.snapshot.id })],
      queryFn: () => stress.run({ ...p.request, snapshotId: index.snapshot.id }),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const loading = presets.isPending || results.some((r) => r.isPending);
  const failed = presets.isError || results.some((r) => r.isError);
  const monthly = monthlyYield(index.snapshot);
  const ranked = scenarios
    .map((p, i) => ({ p, r: results[i]?.data }))
    .filter((x) => x.r)
    .sort((a, b) => (b.r?.totalLossUsd.high ?? 0) - (a.r?.totalLossUsd.high ?? 0))
    .slice(0, 3);
  return (
    <Panel
      title="Worst standard scenarios"
      help="scenario-teaser"
      className="lg:col-span-5"
      testId="worst-scenarios"
      id="scenarios"
    >
      {loading ? (
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex justify-between gap-4 py-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-16" />
            </div>
          ))}
        </div>
      ) : failed && ranked.length === 0 ? (
        <div className="flex items-center justify-between gap-3 text-body text-ink-2">
          Scenarios could not be computed.
          <Button size="sm" onClick={() => void presets.refetch()}>
            Retry
          </Button>
        </div>
      ) : ranked.length === 0 ? (
        <p className="text-body text-ink-2">Nothing to stress yet.</p>
      ) : (
        <ul>
          {ranked.map(({ p, r }) => {
            if (!r) return null;
            const kind = resultKind(r);
            return (
              <li key={p.id} className="border-t border-line first:border-t-0">
                <Link
                  to={`/stress?scenario=${p.id}`}
                  className="group flex items-baseline justify-between gap-4 py-3"
                  data-testid={`scenario-${p.id}`}
                >
                  <span className="min-w-0">
                    <span className="block text-body text-pretty text-ink group-hover:text-accent">{p.title}</span>
                    <span className="line-clamp-2 text-body-sm text-pretty text-ink-3" title={p.rationale}>
                      {p.rationale}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-body font-medium whitespace-nowrap tnum ${kind === "not-modelled" ? "text-ink-3" : "text-ink"}`}
                    title={
                      kind === "not-modelled" ? "Exposed, but the loss is not modelled for this scenario" : undefined
                    }
                  >
                    <span className="block">
                      {lossText(r.totalLossUsd.low, r.totalLossUsd.v, r.totalLossUsd.high, kind)}
                    </span>
                    {monthly && kind !== "not-modelled" && r.totalLossUsd.high >= 0.5 && (
                      <span
                        className="block text-right text-body-sm font-normal text-ink-2"
                        data-testid="scenario-months"
                      >
                        = {monthsText((kind === "bound" ? r.totalLossUsd.high : r.totalLossUsd.v) / monthly.usd)}
                        {kind === "bound" ? " at most" : ""} of yield
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/stress"
          className="inline-flex items-center gap-1 text-body-sm font-medium text-accent hover:underline"
        >
          Open Stress <ArrowRight size={13} aria-hidden="true" />
        </Link>
        {monthly && ranked.length > 0 && (
          <span className="inline-flex items-center gap-1 text-body-sm text-ink-3">
            Months of yield
            <HelpTip id="scenario-months" />
          </span>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------ stands on */

type Seg = { id: string; label: string; usd: number; share: number; cat: number; hatched: boolean; others?: number };

const STAND_AXES: { axis: ExposureAxisId; label: string; empty: string }[] = [
  { axis: "venue", label: "Where it sits", empty: "" },
  { axis: "collateral", label: "Collateral", empty: "not lent against collateral" },
  { axis: "issuer", label: "Issuer", empty: "no registered issuer" },
  { axis: "oracle", label: "Oracle", empty: "in no priced market" },
  { axis: "curator", label: "Curator", empty: "in no curated vault" },
];

function segmentsFor(index: SnapshotIndex, axisId: ExposureAxisId): { segs: Seg[]; cov: number; disjoint: boolean } {
  const axis = index.axis(axisId);
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const cov = axisCoverage(index, axisId) ?? 0;
  if (!axis || total <= 0) return { segs: [], cov: 0, disjoint: true };
  const rows = axis.rows.filter((r) => (r.usd.v ?? 0) > 0);
  const sum = rows.reduce((a, r) => a + (r.shareOfPortfolio.v ?? 0), 0);
  const disjoint = axis.partition || sum <= cov + 0.005;
  const top = axis.partition ? rows.slice(0, 7) : rows.slice(0, 3);
  const segs: Seg[] = top.map((r, i) => {
    const node = index.node(r.nodeId);
    return {
      id: r.nodeId,
      label: displayName(node).short,
      usd: r.usd.v ?? 0,
      share: r.shareOfPortfolio.v ?? 0,
      cat: i,
      hatched: !!node && (node.flags.includes("unknown-backing") || node.type === "opaque"),
    };
  });
  if (disjoint) {
    const rest = rows.slice(top.length);
    const restShare = axis.partition
      ? Math.max(0, 1 - segs.reduce((a, s) => a + s.share, 0))
      : Math.max(0, cov - segs.reduce((a, s) => a + s.share, 0));
    if (rest.length > 0 && restShare > 0.0005) {
      segs.push({
        id: "others",
        label: `${rest.length} other${rest.length === 1 ? "" : "s"}`,
        usd: restShare * total,
        share: restShare,
        cat: 7,
        hatched: false,
        others: rest.length,
      });
    }
  }
  return { segs, cov: axis.partition ? 1 : cov, disjoint };
}

function StandsOn({ index, hover }: { index: SnapshotIndex; hover: string | null }) {
  const navigate = useNavigate();
  const [tip, setTip] = useState<{ axis: string; seg: Seg } | null>(null);
  const hoverPos = hover ? index.position(hover) : undefined;
  const lit = useMemo(() => (hoverPos ? positionAxisDollars(index, hoverPos) : null), [hoverPos, index]);
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const venueAxis = index.axis("venue");
  const nEff = venueAxis?.nEff?.v;
  return (
    <Panel
      title="What your money stands on"
      help="stands-on"
      className="lg:col-span-12"
      testId="stands-on"
      id="stands-on"
    >
      <div className="flex flex-col gap-5 md:gap-4" onPointerLeave={() => setTip(null)}>
        {STAND_AXES.map(({ axis, label, empty }) => {
          const { segs, cov, disjoint } = segmentsFor(index, axis);
          const posMap = lit?.get(axis);
          let x = 0;
          const summary =
            axis === "venue"
              ? `${venueAxis?.rows.length ?? 0} venues${nEff ? ` · effective ${nEff.toFixed(1)}` : ""}`
              : segs.length === 0
                ? "none"
                : disjoint
                  ? `${formatPct(cov)} of value`
                  : segs.map((s) => `${s.label} ${formatPct(s.share)}`).join(" · ");
          const rest = axis !== "venue" && disjoint && cov > 0 && cov < 0.995 ? `${formatPct(1 - cov)} ${empty}` : null;
          return (
            <div
              key={axis}
              className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 md:grid-cols-[132px_minmax(0,1fr)_240px]"
              data-axis={axis}
            >
              <div className="flex items-center gap-1.5">
                <Link to={`/exposure?by=${axis}`} className="text-body-sm font-medium text-ink hover:text-accent">
                  {label}
                </Link>
                <HelpTip id={axis === "venue" ? "axis-partition" : `axis-${axis}`} />
              </div>
              <div
                className="relative h-3 w-full rounded-full bg-surface-2"
                role="img"
                aria-label={`${label}: ${summary}`}
              >
                {disjoint ? (
                  segs.map((s) => {
                    const left = x;
                    x += s.share;
                    return (
                      <button
                        type="button"
                        key={s.id}
                        className={`lt-xhl absolute inset-y-0 overflow-hidden outline-none first:rounded-l-full focus-visible:ring-2 focus-visible:ring-accent ${s.hatched ? "hatch-neutral" : ""}`}
                        style={{
                          left: `${left * 100}%`,
                          width: `max(2px, calc(${s.share * 100}% - 2px))`,
                          background: s.hatched ? undefined : `var(--lt-cat-${s.cat + 1})`,
                          opacity: lit ? 0.22 : 1,
                          borderRadius: left === 0 ? "999px 0 0 999px" : undefined,
                        }}
                        aria-label={`${s.label}: ${formatUsdCompact(s.usd)}, ${formatPct(s.share)} of the portfolio`}
                        onPointerEnter={() => setTip({ axis, seg: s })}
                        onFocus={() => setTip({ axis, seg: s })}
                        onBlur={() => setTip(null)}
                        onClick={() =>
                          navigate(
                            s.id === "others"
                              ? `/exposure?by=${axis}`
                              : `/exposure?by=${axis}&focus=${encodeURIComponent(s.id)}`,
                          )
                        }
                      >
                        <span className="sr-only">{s.label}</span>
                      </button>
                    );
                  })
                ) : (
                  <div
                    className="lt-xhl absolute inset-y-0 left-0 rounded-full"
                    style={{ width: `${cov * 100}%`, background: "var(--lt-cat-1)", opacity: lit ? 0.22 : 0.85 }}
                  />
                )}
                {lit && <LitOverlay segs={segs} disjoint={disjoint} posMap={posMap} total={total} cov={cov} />}
                {tip?.axis === axis && (
                  <div
                    className="pointer-events-none absolute bottom-full z-10 mb-2 -translate-x-1/2 rounded-md border border-line-strong bg-surface-3 px-3 py-2 text-body-sm whitespace-nowrap shadow-pop"
                    style={{
                      left: `${Math.min(85, Math.max(15, (segs.slice(0, segs.indexOf(tip.seg)).reduce((a, s) => a + s.share, 0) + tip.seg.share / 2) * 100))}%`,
                    }}
                  >
                    <div className="font-medium text-ink">{tip.seg.label}</div>
                    <div className="text-ink-2 tnum">
                      {formatUsd(tip.seg.usd)} · {formatPct(tip.seg.share)}
                    </div>
                  </div>
                )}
              </div>
              <div
                className="min-w-0 truncate text-body-sm text-ink-2 md:text-right"
                title={rest ? `${summary} · ${rest}` : summary}
              >
                {summary}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function LitOverlay({
  segs,
  disjoint,
  posMap,
  total,
  cov,
}: {
  segs: Seg[];
  disjoint: boolean;
  posMap: Map<string, number> | undefined;
  total: number;
  cov: number;
}) {
  if (!posMap || total <= 0) return null;
  if (!disjoint) {
    const best = Math.max(0, ...posMap.values());
    return (
      <div
        className="lt-xhl absolute inset-y-0 left-0 rounded-full bg-accent"
        style={{ width: `${Math.min(cov, best / total) * 100}%` }}
      />
    );
  }
  let x = 0;
  return (
    <>
      {segs.map((s) => {
        const left = x;
        x += s.share;
        const usd = posMap.get(s.id) ?? 0;
        if (usd <= 0) return null;
        return (
          <div
            key={s.id}
            className="lt-xhl pointer-events-none absolute inset-y-0"
            style={{
              left: `${left * 100}%`,
              width: `max(2px, ${Math.min(s.share, usd / total) * 100}%)`,
              background: s.hatched ? "var(--lt-text-2)" : `var(--lt-cat-${s.cat + 1})`,
              borderRadius: left === 0 ? "999px 0 0 999px" : undefined,
            }}
          />
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------- positions */

export function positionIconProps(index: SnapshotIndex, p: Position) {
  const denom = index.node(p.denomAssetId);
  return { symbol: denom?.symbol ?? null, label: p.label, seed: p.denomAssetId, chainId: p.chainId };
}

function signalCount(p: Position, signals: NSignal[]): { n: number; sev: number; coverage: number } {
  const mine = signals.filter((s) => s.positionIds.includes(p.id));
  const own = mine.filter((s) => s.category === "risk");
  const coverage = mine.filter((s) => s.category === "coverage").length;
  return { n: own.length, sev: Math.max(0, ...own.map((s) => s.severity)), coverage };
}

/** APY cell: stated, or "no yield" for tokens that earn nothing by design (T9). */
export function ApyCell({ p }: { p: Position }) {
  if (p.apy.kind === "none" && p.apy.stated?.v == null)
    return (
      <span className="text-ink-3" data-testid="no-yield">
        no yield
      </span>
    );
  return (
    <Figure
      num={p.apy.stated}
      format="pct"
      label={`${p.label} APY`}
      nullReason="Not available for this protocol yet."
    />
  );
}

export function PositionsTable({
  index,
  onHover,
  compact = false,
  showEmpty = false,
  extraCols = false,
  rows,
}: {
  index: SnapshotIndex;
  onHover?: (id: string | null) => void;
  compact?: boolean;
  showEmpty?: boolean;
  extraCols?: boolean;
  rows?: (Position & { st: string })[];
}) {
  const navigate = useNavigate();
  const signals = useMemo(() => mergedSignals(index).flatMap((s) => (s.members.length ? s.members : [s])), [index]);
  const all = rows ?? sortedPositions(index);
  const list = showEmpty ? all : all.filter((p) => p.st !== "empty");
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  return (
    <>
      <table className="hidden w-full table-fixed border-collapse text-body-sm md:table" data-testid="positions-table">
        {/* fixed column widths: grouped tables on the Positions page line up with each other */}
        <colgroup>
          <col />
          <col className="w-[132px] max-xl:w-[116px]" />
          <col className={compact ? "w-[80px]" : "w-[124px] max-xl:w-[76px]"} />
          <col className="w-[84px] max-xl:w-[68px]" />
          <col className="w-[132px] max-xl:w-[120px]" />
          {!compact && <col className="w-[168px] max-xl:w-[120px]" />}
          {extraCols && <col className="w-[116px] max-xl:w-[96px]" />}
          <col className="w-[96px] max-xl:w-[84px]" />
        </colgroup>
        <thead>
          <tr className="border-y border-line text-left text-label text-ink-3">
            <th scope="col" className="h-9 pr-3 pl-5 font-medium xl:pl-6">
              Position
            </th>
            <th scope="col" className="pr-4 text-right font-medium">
              <Labelled help="position-value">Value</Labelled>
            </th>
            <th scope="col" className="pr-4 text-right font-medium">
              <Labelled help="share-of-portfolio">Share</Labelled>
            </th>
            <th scope="col" className="pr-4 text-right font-medium">
              <Labelled help="position-apy">APY</Labelled>
            </th>
            <th scope="col" className="pr-4 text-right font-medium">
              <Labelled help="exit-now">Withdrawable</Labelled>
            </th>
            {!compact && (
              <th scope="col" className="pr-4 font-medium">
                <Labelled help="top-dependency">Depends most on</Labelled>
              </th>
            )}
            {extraCols && (
              <th scope="col" className="pr-4 text-right font-medium">
                <Labelled help="pool-bar">Venue TVL</Labelled>
              </th>
            )}
            <th scope="col" className="pr-5 text-right font-medium xl:pr-6">
              <Labelled help="signals">Signals</Labelled>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => {
            const now = exitNow(p);
            const dep = topDependency(index, p);
            const sig = signalCount(p, signals);
            const share = p.valueUsd.v !== null && total > 0 ? p.valueUsd.v / total : null;
            const venue = p.venueId ? index.node(p.venueId) : undefined;
            return (
              <tr
                key={p.id}
                className="group h-12 cursor-pointer border-b border-line transition-colors duration-75 last:border-b-0 hover:bg-surface-2"
                onPointerEnter={() => onHover?.(p.id)}
                onPointerLeave={() => onHover?.(null)}
                onClick={() => navigate(`/positions/${p.id}`)}
                data-position={p.id}
              >
                <td className="pr-3 pl-5 xl:pl-6">
                  <div className="flex items-center gap-3">
                    <TokenIcon {...positionIconProps(index, p)} size={28} />
                    <div className="min-w-0">
                      <Link
                        to={`/positions/${p.id}`}
                        className="line-clamp-2 font-medium break-words text-ink group-hover:text-accent"
                        onFocus={() => onHover?.(p.id)}
                        onBlur={() => onHover?.(null)}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {p.label}
                      </Link>
                      <div className="text-label text-ink-3">
                        {PROTOCOL_LABELS[p.protocol]} · {CHAIN_NAMES[p.chainId]}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="pr-4 text-right text-ink">
                  {p.st === "failed" ? (
                    <span className="text-warn">could not be read</span>
                  ) : p.st === "unpriced" ? (
                    <span className="text-ink-3">no price</span>
                  ) : (
                    <Figure num={p.valueUsd} format="usd" label={`${p.label} value`} />
                  )}
                </td>
                <td className="pr-4 text-right text-ink-2">
                  <span className="inline-flex items-center justify-end gap-2 tnum">
                    {share !== null ? formatPct(share) : "—"}
                    {!compact && (
                      <span className="max-xl:hidden">
                        {share !== null ? (
                          <ShareBar share={share} width={48} />
                        ) : (
                          <span className="inline-block w-12" />
                        )}
                      </span>
                    )}
                  </span>
                </td>
                <td className="pr-4 text-right text-ink-2">
                  <ApyCell p={p} />
                </td>
                <td
                  className={`pr-4 text-right ${now?.share.v !== null && (now?.share.v ?? 1) < 0.5 ? "text-warn" : "text-ink-2"}`}
                >
                  <Figure num={now?.share} format="pct" label={`${p.label} withdrawable now`} />
                </td>
                {!compact && (
                  <td className="truncate pr-4 text-ink-2">
                    {dep.kind === "unmapped" ? <span className="text-ink-3 italic">not mapped</span> : dep.label}
                  </td>
                )}
                {extraCols && (
                  <td className="pr-4 text-right text-ink-2">
                    <Figure
                      num={venue?.attrs.tvlUsd ?? p.exit.poolTotalUsd}
                      format="usdCompact"
                      label={`${p.label} venue TVL`}
                    />
                  </td>
                )}
                <td className="pr-5 text-right xl:pr-6" data-testid="signals-cell">
                  <span className="inline-flex items-center justify-end gap-2.5">
                    {sig.coverage > 0 && (
                      <span
                        className="inline-flex items-center"
                        title={`${sig.coverage} coverage note${sig.coverage === 1 ? "" : "s"}: part of this position is not mapped`}
                        data-testid="signals-coverage"
                      >
                        <SeverityGlyph sev={1} tone="coverage" />
                        <span className="sr-only">{sig.coverage} coverage notes</span>
                      </span>
                    )}
                    {sig.n > 0 ? (
                      <span
                        className="inline-flex items-center gap-1.5 text-ink-2 tnum"
                        title={`${sig.n} risk signal${sig.n === 1 ? "" : "s"}`}
                        data-testid="signals-risk"
                      >
                        <SeverityGlyph sev={sig.sev as 0 | 1 | 2 | 3 | 4} />
                        {sig.n}
                      </span>
                    ) : (
                      <span className="text-ink-3">—</span>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <ul className="md:hidden" data-testid="positions-cards">
        {list.map((p) => {
          const now = exitNow(p);
          return (
            <li key={p.id} className="border-b border-line last:border-b-0">
              <Link to={`/positions/${p.id}`} className="flex items-center gap-3 px-4 py-3">
                <TokenIcon {...positionIconProps(index, p)} size={28} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="line-clamp-2 min-w-0 font-medium break-words text-ink">{p.label}</span>
                    <span className="shrink-0 text-ink tnum">
                      {p.st === "unpriced" ? (
                        <span className="text-ink-3">no price</span>
                      ) : p.valueUsd.v !== null ? (
                        formatUsd(p.valueUsd.v)
                      ) : (
                        "—"
                      )}
                    </span>
                  </span>
                  <span className="flex items-baseline justify-between gap-3 text-body-sm text-ink-3">
                    <span className="min-w-0">
                      {PROTOCOL_LABELS[p.protocol]} · {CHAIN_NAMES[p.chainId]}
                    </span>
                    {now?.share.v !== null && now?.share.v !== undefined && (
                      <span
                        className={`shrink-0 whitespace-nowrap tnum ${now.share.v < 0.5 ? "text-warn" : ""}`}
                        data-testid="card-withdrawable"
                      >
                        {formatPct(now.share.v)} withdrawable
                      </span>
                    )}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function Overview() {
  const index = useSnapshotIndex();
  const [hover, setHover] = useState<string | null>(null);
  const t = totals(index);
  const failed = t.failed;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Overview"
        help="overview-guide"
        answer={
          <span className="font-serif text-lede text-ink-2 italic">
            What your{" "}
            {index.snapshot.totals.valueUsd.v !== null ? formatUsd(index.snapshot.totals.valueUsd.v) : "portfolio"}{" "}
            actually depends on.
          </span>
        }
      />
      <Hero index={index} />
      <SinceYesterday />
      {t.active === 0 && t.unpriced.length === 0 ? (
        <Panel title="No positions">
          <p className="text-body text-ink-2">
            No positions found in {index.snapshot.wallets.length} wallet{index.snapshot.wallets.length === 1 ? "" : "s"}
            .{" "}
            <Link to="/wallets" className="text-accent hover:underline">
              Manage wallets
            </Link>
          </p>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <NeedsAttention index={index} />
            <WorstScenarios index={index} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <StandsOn index={index} hover={hover} />
          </div>
          <Panel
            title="Positions"
            help="positions-guide"
            flush
            testId="positions-panel"
            aside={
              <Link to="/positions" className="text-accent hover:underline">
                All positions
              </Link>
            }
          >
            {failed.length > 0 && (
              <Notice className="mx-5 mb-3">
                {failed.map((p) => p.label).join(", ")} could not be read in this snapshot. Its numbers are missing from
                the totals.
              </Notice>
            )}
            <PositionsTableFolded index={index} onHover={setHover} />
          </Panel>
        </>
      )}
    </div>
  );
}

function PositionsTableFolded({ index, onHover }: { index: SnapshotIndex; onHover: (id: string | null) => void }) {
  const [showEmpty, setShowEmpty] = useState(false);
  const empties = sortedPositions(index).filter((p) => p.st === "empty").length;
  const compact = typeof window !== "undefined" && window.innerWidth < 1280;
  return (
    <div className="pb-1">
      <PositionsTable index={index} onHover={onHover} showEmpty={showEmpty} compact={compact} />
      {empties > 0 && (
        <div className="border-t border-line px-5 py-3 text-body-sm text-ink-3 xl:px-6" data-testid="empty-fold">
          {empties} empty position{empties === 1 ? "" : "s"} {showEmpty ? "shown" : "hidden"} ·{" "}
          <button type="button" className="text-accent hover:underline" onClick={() => setShowEmpty((s) => !s)}>
            {showEmpty ? "hide" : "show"}
          </button>
        </div>
      )}
    </div>
  );
}
