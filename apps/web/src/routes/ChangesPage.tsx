import type { ExposureAxisId, FutureView, SnapshotDiff, TimelineResponse } from "@lookthrough/schema";
import { type ReactNode, useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { Segmented } from "../components/Segmented.tsx";
import { SeverityGlyph } from "../components/Severity.tsx";
import { Chip, Notice, PageHeader, Panel, Skeleton } from "../components/ui.tsx";
import { useDiffQuery, useFutureQuery, useTimelineQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { HelpTip } from "../help/HelpTip.tsx";
import {
  AXIS_NOUN,
  breakdown,
  collateralLookup,
  exposureLine,
  type FutureRow,
  futureRows,
  inDays,
  pendingEffect,
  signedUsd,
  sinceSentence,
} from "../lib/changes.ts";
import { formatUsd, formatUsdCompact } from "../lib/format.ts";
import { AXIS_LABELS, type SnapshotIndex, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { longDate, TimeChart } from "../viz/TimeChart.tsx";
import { NoHistoryYet } from "./OverviewHistory.tsx";

type Tab = "since" | "ahead";
type Range = "7d" | "30d" | "90d" | "all";
const RANGE_DAYS: Record<Range, number | null> = { "7d": 7, "30d": 30, "90d": 90, all: null };

const ms = (iso: string) => new Date(iso).getTime();

/* ------------------------------------------------------------------------------------------- states */

/** What to say when a history read fails: no history yet, an older server, or a real error. */
export function HistoryUnavailable({ error, what }: { error: unknown; what: string }) {
  const code = error instanceof SourceError ? error.code : null;
  if (code === "not_enough_history") return <NoHistoryYet />;
  if (code === "not_available")
    return (
      <p className="text-body text-ink-2" data-testid="history-unavailable">
        {what} is not available from this server yet. Update Lookthrough and restart <code>serve</code>.
      </p>
    );
  return (
    <Notice tone="warn" testId="history-error">
      {what} could not be loaded: {error instanceof Error ? error.message : String(error)}
    </Notice>
  );
}

function PanelSkeleton({ h = 160 }: { h?: 160 | 220 }) {
  return <Skeleton className={`w-full ${h === 220 ? "h-[220px]" : "h-40"}`} />;
}

/* ------------------------------------------------------------------------------------- since: chart */

function ValueOverTime({
  timeline,
  range,
  setRange,
}: {
  timeline: TimelineResponse;
  range: Range;
  setRange: (r: Range) => void;
}) {
  const days = RANGE_DAYS[range];
  const last = timeline.points.at(-1);
  const from = days && last ? ms(last.asOf) - days * 86_400_000 : Number.NEGATIVE_INFINITY;
  const pts = timeline.points.filter((p) => ms(p.asOf) >= from);
  return (
    <Panel
      title="Value over time"
      help="value-over-time"
      testId="value-over-time"
      aside={
        <Segmented
          label="Time range"
          size="sm"
          value={range}
          onChange={setRange}
          options={(["7d", "30d", "90d", "all"] as Range[]).map((r) => ({ value: r, label: r === "all" ? "All" : r }))}
        />
      }
    >
      {pts.length < 2 ? (
        <NoHistoryYet compact />
      ) : (
        <TimeChart
          ariaLabel="Total value and withdrawable now, per snapshot"
          height={220}
          zero={false}
          format={(v) => formatUsdCompact(v)}
          series={[
            {
              id: "value",
              label: "Total value",
              color: "var(--lt-cat-1)",
              kind: "area",
              points: pts.map((p) => ({ t: ms(p.asOf), v: p.valueUsd })),
            },
            {
              id: "withdrawable",
              label: "Withdrawable now",
              color: "var(--lt-cat-2)",
              kind: "line",
              points: pts.map((p) => ({ t: ms(p.asOf), v: p.withdrawableUsd })),
            },
          ]}
          testId="value-chart"
        />
      )}
    </Panel>
  );
}

/* ---------------------------------------------------------------------------------- since: lists */

function ChangeItem({ glyph, children, to }: { glyph: ReactNode; children: ReactNode; to?: string }) {
  return (
    <li className="flex items-start gap-3 border-t border-line py-2.5 first:border-t-0" data-testid="change-item">
      <span className="mt-[5px] flex w-3 shrink-0 justify-center">{glyph}</span>
      <span className="min-w-0 flex-1 text-body text-pretty text-ink">
        {to ? (
          <Link to={to} className="hover:text-accent">
            {children}
          </Link>
        ) : (
          children
        )}
      </span>
    </li>
  );
}

const dot = <span className="inline-block h-1.5 w-1.5 rounded-full bg-ink-3" aria-hidden="true" />;
const tri = (
  <span className="text-[10px] leading-none text-accent" aria-hidden="true">
    ▲
  </span>
);

function WhatChanged({ diff, index }: { diff: SnapshotDiff; index: SnapshotIndex }) {
  const when = longDate(ms(diff.from.asOf));
  const exposure = diff.exposure.filter((r) => !["protocol", "chain", "denomination"].includes(r.axis)).slice(0, 6);
  const nothing =
    diff.structure.length === 0 &&
    diff.signals.length === 0 &&
    exposure.length === 0 &&
    diff.positions.every((p) => p.change === "changed");
  return (
    <Panel title="What changed" help="changes-since" testId="what-changed" className="lg:col-span-8">
      <p className="text-h3 font-semibold text-balance text-ink" data-testid="since-answer">
        {sinceSentence(diff, when)}
      </p>
      <ul className="mt-3" data-testid="change-list">
        {diff.positions
          .filter((p) => p.change !== "changed")
          .map((p) => (
            <ChangeItem
              key={p.positionId}
              glyph={tri}
              to={p.change === "added" ? `/positions/${p.positionId}` : undefined}
            >
              {p.change === "added" ? `New position: ${p.label}` : `Position gone: ${p.label}`}
            </ChangeItem>
          ))}
        {diff.structure.map((s) => (
          <ChangeItem
            key={`${s.kind}-${s.venueId}-${s.nodeId}`}
            glyph={tri}
            to={s.positionIds[0] ? `/positions/${s.positionIds[0]}` : undefined}
          >
            {s.text}
          </ChangeItem>
        ))}
        {diff.signals.map((s) => (
          <ChangeItem
            key={`${s.change}-${s.code}-${s.nodeId}`}
            glyph={<SeverityGlyph sev={(s.toSeverity ?? s.fromSeverity ?? 0) as 0 | 1 | 2 | 3 | 4} size={10} />}
          >
            {s.change === "appeared"
              ? `New signal: ${s.title}`
              : s.change === "resolved"
                ? `Signal resolved: ${s.title}`
                : `${(s.toSeverity ?? 0) > (s.fromSeverity ?? 0) ? "Signal raised" : "Signal lowered"}: ${s.title}`}
          </ChangeItem>
        ))}
        {exposure.map((r) => (
          <ChangeItem
            key={`${r.axis}-${r.nodeId}`}
            glyph={dot}
            to={`/exposure?by=${r.axis}&focus=${encodeURIComponent(r.nodeId)}`}
          >
            {exposureLine(r)} <span className="text-ink-3">· {AXIS_NOUN[r.axis]}</span>
          </ChangeItem>
        ))}
      </ul>
      {nothing && (
        <p className="mt-1 text-body-sm text-ink-3" data-testid="nothing-moved">
          No new markets, collateral, curators or signals; no exposure moved by more than $1 and half a point.
        </p>
      )}
      {index.snapshot.id !== diff.to.id && (
        <p className="mt-3 text-body-sm text-ink-3">Compared up to {longDate(ms(diff.to.asOf))}.</p>
      )}
    </Panel>
  );
}

function WhereItWent({ diff }: { diff: SnapshotDiff }) {
  const rows = breakdown(diff);
  const max = Math.max(...rows.map((r) => Math.abs(r.usd)), 0.01);
  const total = diff.totals.value.deltaUsd;
  return (
    <Panel title="Where it went" help="where-it-went" testId="where-it-went" className="lg:col-span-4">
      <dl className="flex flex-col">
        {rows.map((r) => {
          const w = (Math.abs(r.usd) / max) * 50;
          return (
            <div
              key={r.key}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-line py-2.5 first:border-t-0"
            >
              <dt className="min-w-0 text-body-sm text-ink-2">{r.label}</dt>
              <dd className="text-right text-body font-medium text-ink tnum" data-testid={`went-${r.key}`}>
                {signedUsd(r.usd)}
              </dd>
              <dd className="col-span-2 mt-1.5" aria-hidden="true">
                <div className="relative h-2 w-full">
                  <div className="absolute inset-y-[-2px] left-1/2 w-px bg-line-strong" />
                  {Math.abs(r.usd) >= 0.005 && (
                    <div
                      className="absolute inset-y-0"
                      style={{
                        left: r.usd >= 0 ? "50%" : `calc(${50 - w}% )`,
                        width: `max(2px, ${w}%)`,
                        background:
                          r.key === "unsplit"
                            ? "var(--lt-text-3)"
                            : r.usd >= 0
                              ? "var(--lt-cat-1)"
                              : "var(--lt-loss-3)",
                        borderRadius: r.usd >= 0 ? "0 4px 4px 0" : "4px 0 0 4px",
                        opacity: r.key === "unsplit" ? 0.5 : 1,
                      }}
                    />
                  )}
                </div>
              </dd>
            </div>
          );
        })}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-t border-line-strong pt-2.5">
          <dt className="text-body-sm font-medium text-ink">Total change</dt>
          <dd className="text-right text-body font-semibold text-ink tnum" data-testid="went-total">
            {signedUsd(total)}
          </dd>
        </div>
      </dl>
      {rows.some((r) => r.key === "unsplit") && (
        <p className="mt-3 text-body-sm text-pretty text-ink-3">
          Not split: positions without a share price, or that appeared or left, count only in the total.
        </p>
      )}
    </Panel>
  );
}

/* ---------------------------------------------------------------------- since: exposure over time */

const OT_AXES: ExposureAxisId[] = ["collateral", "issuer", "oracle", "curator", "venue"];

function ExposureOverTime({
  timeline,
  index,
  axis,
  setAxis,
}: {
  timeline: TimelineResponse;
  index: SnapshotIndex;
  axis: ExposureAxisId;
  setAxis: (a: ExposureAxisId) => void;
}) {
  const series = timeline.exposure?.[axis] ?? {};
  const rows = Object.entries(series)
    .map(([nodeId, pts]) => ({ nodeId, pts, last: [...pts].reverse().find((p) => p.usd !== null)?.usd ?? 0 }))
    .sort((a, b) => b.last - a.last || a.nodeId.localeCompare(b.nodeId))
    .slice(0, 5);
  const allValues = rows.flatMap((r) => r.pts.flatMap((p) => (p.usd === null ? [] : [p.usd])));
  const hi = Math.max(0, ...allValues);
  return (
    <Panel
      title="Exposure over time"
      help="exposure-over-time"
      testId="exposure-over-time"
      aside={
        <span className="max-md:hidden">
          <Segmented
            label="Axis"
            size="sm"
            value={axis}
            onChange={setAxis}
            options={OT_AXES.map((a) => ({ value: a, label: AXIS_LABELS[a] }))}
          />
        </span>
      }
    >
      <label className="mb-3 block md:hidden">
        <span className="sr-only">Axis</span>
        <select
          value={axis}
          onChange={(e) => setAxis(e.target.value as ExposureAxisId)}
          className="h-9 w-full rounded-sm border border-line-strong bg-surface-1 px-2.5 text-body-sm font-medium text-ink outline-none focus:border-accent"
        >
          {OT_AXES.map((a) => (
            <option key={a} value={a}>
              {AXIS_LABELS[a]}
            </option>
          ))}
        </select>
      </label>
      {timeline.points.length < 2 || rows.length === 0 ? (
        <NoHistoryYet compact />
      ) : (
        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-5" data-testid="small-multiples">
          {rows.map((r) => {
            const name = index.label(r.nodeId);
            return (
              <div key={r.nodeId} className="min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <Link
                    to={`/exposure?by=${axis}&focus=${encodeURIComponent(r.nodeId)}`}
                    className="min-w-0 truncate text-body-sm font-medium text-ink hover:text-accent"
                    title={name}
                  >
                    {name}
                  </Link>
                  <span className="shrink-0 text-body-sm text-ink-2 tnum">{formatUsdCompact(r.last)}</span>
                </div>
                <SharedScaleChart pts={r.pts} hi={hi} label={`${name}: exposure per snapshot`} />
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function SharedScaleChart({
  pts,
  hi,
  label,
}: {
  pts: { asOf: string; usd: number | null }[];
  hi: number;
  label: string;
}) {
  return (
    <TimeChart
      ariaLabel={label}
      height={96}
      minimal
      zero
      endLabels={false}
      yDomain={[0, hi > 0 ? hi : 1]}
      format={(v) => formatUsdCompact(v)}
      series={[
        {
          id: "row",
          label: "Exposure",
          color: "var(--lt-cat-1)",
          kind: "area",
          points: pts.map((p) => ({ t: ms(p.asOf), v: p.usd })),
        },
      ]}
    />
  );
}

/* ------------------------------------------------------------------------------------------- ahead */

function Scheduled({ view, index }: { view: FutureView; index: SnapshotIndex }) {
  const refs = [...view.applied, ...view.notApplied].sort((a, b) =>
    (a.executableAt ?? "9999").localeCompare(b.executableAt ?? "9999"),
  );
  const lookup = collateralLookup(index.snapshot.positions, index.label);
  return (
    <Panel title="Scheduled changes" help="changes-ahead" testId="scheduled" className="lg:col-span-5">
      <ol className="relative flex flex-col gap-5 border-l border-line pl-4">
        {refs.map((r) => {
          const effect = pendingEffect(r, view, lookup, r.executableAt);
          const revocable = index.snapshot.positions.flatMap((p) => p.pending).find((c) => c.f === r.f)?.revocable;
          return (
            <li key={r.f} className="relative" data-testid="scheduled-item">
              <span
                className="absolute top-1.5 -left-[21px] h-2 w-2 rounded-full bg-accent ring-2 ring-surface-1"
                aria-hidden="true"
              />
              <div className="flex flex-wrap items-baseline gap-x-2 text-label text-ink-3">
                <span className="font-medium text-ink-2">{inDays(r.executableAt, view.now.asOf)}</span>
                {r.executableAt && <span>{longDate(ms(r.executableAt))}</span>}
              </div>
              <p className="mt-1 text-body text-pretty text-ink">{r.description}</p>
              <p className="text-body-sm text-ink-3">
                {index.label(r.venueId)}
                {r.positionIds.length > 0 && (
                  <>
                    {" · "}
                    <Link to={`/positions/${r.positionIds[0]}`} className="hover:text-accent">
                      your position
                    </Link>
                  </>
                )}
              </p>
              {effect && (
                <p className="mt-1.5 text-body text-pretty text-ink" data-testid="scheduled-effect">
                  {effect}
                </p>
              )}
              {r.reason && (
                <p className="mt-1 text-body-sm text-ink-3">
                  Not applied to the map:{" "}
                  {r.reason === "no-executable-at"
                    ? "it has no execution date."
                    : r.reason === "after-until"
                      ? "it executes later than the map's horizon."
                      : "it does not change where money can go."}
                </p>
              )}
              <p className="mt-1 text-body-sm text-ink-3">
                {revocable === false ? "Cannot be revoked once queued." : "Can be revoked before it executes."}
              </p>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function FutureBar({ r, max }: { r: FutureRow; max: number }) {
  const pct = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="flex flex-col gap-[3px]" aria-hidden="true">
      <div className="relative h-2 w-full">
        <div
          className="absolute inset-y-0 left-0 rounded-r-[4px] bg-ink-3/60"
          style={{ width: `max(2px, ${pct(r.nowUsd)})` }}
        />
      </div>
      <div className="relative h-2 w-full">
        {r.upToUsd > r.exactUsd && (
          <div
            className="absolute inset-y-0 left-0 rounded-r-[4px]"
            style={{
              width: pct(r.upToUsd),
              backgroundImage: "repeating-linear-gradient(135deg, var(--lt-cat-1) 0 1.5px, transparent 1.5px 4px)",
            }}
          />
        )}
        <div
          className="absolute inset-y-0 left-0 rounded-r-[4px] bg-[var(--lt-cat-1)]"
          style={{ width: `max(2px, ${pct(r.exactUsd)})` }}
        />
      </div>
    </div>
  );
}

function ExposureAfter({ view }: { view: FutureView }) {
  const rows = futureRows(view).filter((r) => !["protocol", "chain", "denomination"].includes(r.axis));
  const collateral = rows.filter((r) => r.axis === "collateral");
  const max = Math.max(1, ...collateral.flatMap((r) => [r.nowUsd, r.upToUsd, r.exactUsd]));
  return (
    <Panel
      title="Your exposure after them"
      help="future-exposure"
      testId="exposure-after"
      className="lg:col-span-7"
      flush
    >
      {rows.length === 0 ? (
        <p className="px-5 pb-5 text-body text-ink-2 xl:px-6">These changes do not move any of your exposure.</p>
      ) : (
        <>
          <ul className="sm:hidden" data-testid="future-cards">
            {rows.slice(0, 10).map((r) => (
              <li key={`${r.axis}-${r.nodeId}`} className="border-t border-line px-5 py-3 first:border-t-0">
                <div className="text-body-sm text-pretty text-ink">{r.label}</div>
                <div className="text-label text-ink-3">{AXIS_LABELS[r.axis]}</div>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-body-sm tnum">
                  <div>
                    <dt className="text-label text-ink-3">Now</dt>
                    <dd className="text-ink-2">{formatUsd(r.nowUsd)}</dd>
                  </div>
                  <div>
                    <dt className="text-label text-ink-3">Exact</dt>
                    <dd className={Math.abs(r.exactUsd - r.nowUsd) < 0.5 ? "text-ink-3" : "text-ink"}>
                      {Math.abs(r.exactUsd - r.nowUsd) < 0.5 ? "same" : formatUsd(r.exactUsd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-label text-ink-3">If caps fill</dt>
                    <dd className="text-ink">
                      {formatUsd(r.upToUsd)}{" "}
                      <span className="text-label text-ink-3">{signedUsd(r.upToUsd - r.nowUsd)}</span>
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <div className="max-sm:hidden">
            <table className="w-full table-fixed text-body-sm" data-testid="future-table">
              <colgroup>
                <col />
                <col className="w-[96px]" />
                <col className="w-[96px]" />
                <col className="w-[148px]" />
              </colgroup>
              <thead>
                <tr className="border-y border-line text-left text-label text-ink-3">
                  <th className="h-9 pl-5 font-medium xl:pl-6">Exposure</th>
                  <th className="pr-3 text-right font-medium">Now</th>
                  <th className="pr-3 text-right font-medium">Exact</th>
                  <th className="pr-5 text-right font-medium xl:pr-6">If raised caps fill</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 10).map((r) => (
                  <tr
                    key={`${r.axis}-${r.nodeId}`}
                    className="border-b border-line last:border-b-0"
                    data-testid="future-row"
                  >
                    <td className="py-2.5 pr-3 pl-5 xl:pl-6">
                      <span className="block truncate text-ink" title={r.label}>
                        {r.label}
                      </span>
                      <span className="text-label text-ink-3">{AXIS_LABELS[r.axis]}</span>
                    </td>
                    <td className="pr-3 text-right text-ink-2 tnum">{formatUsd(r.nowUsd)}</td>
                    <td
                      className={`pr-3 text-right tnum ${Math.abs(r.exactUsd - r.nowUsd) < 0.5 ? "text-ink-3" : "text-ink"}`}
                    >
                      {Math.abs(r.exactUsd - r.nowUsd) < 0.5 ? "no change" : formatUsd(r.exactUsd)}
                    </td>
                    <td className="pr-5 text-right tnum xl:pr-6">
                      <span className="block text-ink">{formatUsd(r.upToUsd)}</span>
                      <span className="block text-label text-ink-3">{signedUsd(r.upToUsd - r.nowUsd)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {collateral.length > 0 && (
            <div className="border-t border-line px-5 pt-4 pb-5 xl:px-6" data-testid="future-bars">
              <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-ink-3">
                <span className="font-medium text-ink-2">Collateral, before and after</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-3 rounded-xs bg-ink-3/60" /> now
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-3 rounded-xs bg-[var(--lt-cat-1)]" /> exact
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="inline-block h-2 w-3 rounded-xs"
                    style={{
                      backgroundImage:
                        "repeating-linear-gradient(135deg, var(--lt-cat-1) 0 1.5px, transparent 1.5px 4px)",
                    }}
                  />
                  if raised caps fill
                </span>
              </div>
              <div className="flex flex-col gap-3">
                {collateral.slice(0, 6).map((r) => (
                  <div
                    key={r.nodeId}
                    className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] items-center gap-3 max-sm:grid-cols-1 max-sm:gap-1"
                  >
                    <span className="truncate text-body-sm text-ink" title={r.label}>
                      {r.label}
                    </span>
                    <FutureBar r={r} max={max} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <div className="border-t border-line px-5 py-3 text-body-sm text-pretty text-ink-3 xl:px-6">
        A guardian can revoke a queued change. The allocator can move money within the current caps at any time; the map
        does not model that.
      </div>
    </Panel>
  );
}

function Ahead({ index }: { index: SnapshotIndex }) {
  const q = useFutureQuery();
  if (q.isPending)
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="panel p-6 lg:col-span-5">
          <PanelSkeleton />
        </div>
        <div className="panel p-6 lg:col-span-7">
          <PanelSkeleton />
        </div>
      </div>
    );
  if (q.isError)
    return (
      <Panel title="Scheduled changes" help="changes-ahead">
        <HistoryUnavailable error={q.error} what="The future map" />
      </Panel>
    );
  const view = q.data;
  if (view.applied.length + view.notApplied.length === 0)
    return (
      <Panel title="Scheduled changes" help="changes-ahead" testId="scheduled">
        <p className="text-body text-ink-2" data-testid="nothing-scheduled">
          Nothing is scheduled in your vaults. Aave, Fluid and Maple have no timelocked actions Lookthrough reads.
        </p>
      </Panel>
    );
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
      <Scheduled view={view} index={index} />
      <ExposureAfter view={view} />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------- since */

function Since({
  index,
  from,
  range,
  setRange,
  axis,
  setAxis,
}: {
  index: SnapshotIndex;
  from: string;
  range: Range;
  setRange: (r: Range) => void;
  axis: ExposureAxisId;
  setAxis: (a: ExposureAxisId) => void;
}) {
  const timeline = useTimelineQuery({ days: 365 });
  const diff = useDiffQuery(from);
  return (
    <>
      {timeline.isPending ? (
        <div className="panel p-6">
          <PanelSkeleton h={220} />
        </div>
      ) : timeline.isError ? (
        <Panel title="Value over time" help="value-over-time">
          <HistoryUnavailable error={timeline.error} what="History" />
        </Panel>
      ) : (
        <ValueOverTime timeline={timeline.data} range={range} setRange={setRange} />
      )}
      {diff.isPending ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="panel p-6 lg:col-span-8">
            <PanelSkeleton />
          </div>
          <div className="panel p-6 lg:col-span-4">
            <PanelSkeleton />
          </div>
        </div>
      ) : diff.isError ? (
        <Panel title="What changed" help="changes-since">
          <HistoryUnavailable error={diff.error} what="The comparison" />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <WhatChanged diff={diff.data} index={index} />
          <WhereItWent diff={diff.data} />
        </div>
      )}
      {timeline.isSuccess && <ExposureOverTime timeline={timeline.data} index={index} axis={axis} setAxis={setAxis} />}
    </>
  );
}

function BaseSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const timeline = useTimelineQuery({ days: 365 });
  const pts = (timeline.data?.points ?? []).slice(0, -1).reverse();
  return (
    <label className="inline-flex items-center gap-2 text-body-sm text-ink-2">
      <span className="sr-only">Compare with</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 rounded-sm border border-line-strong bg-surface-1 px-2.5 text-body-sm font-medium text-ink outline-none focus:border-accent"
        data-testid="since-select"
      >
        <option value="yesterday">Since yesterday</option>
        {pts.map((p) => (
          <option key={p.snapshotId} value={p.snapshotId}>
            Since {longDate(ms(p.asOf))}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ChangesPage() {
  const index = useSnapshotIndex();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "ahead" ? "ahead" : "since";
  const from = params.get("from") ?? "yesterday";
  const range = (
    ["7d", "30d", "90d", "all"].includes(params.get("range") ?? "") ? params.get("range") : "30d"
  ) as Range;
  const axis = (
    OT_AXES.includes(params.get("axis") as ExposureAxisId) ? params.get("axis") : "collateral"
  ) as ExposureAxisId;
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v === null) n.delete(k);
        else n.set(k, v);
        return n;
      },
      { replace: true },
    );
  const demo = index.snapshot.synthetic;
  const pendingCount = useMemo(
    () => new Set(index.snapshot.positions.flatMap((p) => p.pending.map((c) => c.f))).size,
    [index],
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Changes"
        help="changes-guide"
        answer="What moved since yesterday, and what is already scheduled."
        actions={demo ? <Chip tone="warn">Demo history</Chip> : undefined}
      />
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-2">
          <Segmented
            label="Changes"
            value={tab}
            onChange={(t) => set("tab", t === "since" ? null : t)}
            options={[
              { value: "since", label: "Since", testId: "tab-since" },
              {
                value: "ahead",
                label: pendingCount > 0 ? `Ahead · ${pendingCount}` : "Ahead",
                testId: "tab-ahead",
              },
            ]}
          />
          <HelpTip id={tab === "since" ? "changes-since" : "changes-ahead"} />
        </span>
        {tab === "since" && <BaseSelect value={from} onChange={(v) => set("from", v === "yesterday" ? null : v)} />}
      </div>
      {tab === "since" ? (
        <Since
          index={index}
          from={from}
          range={range}
          setRange={(r) => set("range", r === "30d" ? null : r)}
          axis={axis}
          setAxis={(a) => set("axis", a === "collateral" ? null : a)}
        />
      ) : (
        <Ahead index={index} />
      )}
    </div>
  );
}
