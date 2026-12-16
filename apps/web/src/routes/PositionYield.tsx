import type { BreakEvenRequest, Position, RealizedSource, Source } from "@lookthrough/schema";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";
import { Figure } from "../components/Figure.tsx";
import { Segmented } from "../components/Segmented.tsx";
import { Panel, Skeleton } from "../components/ui.tsx";
import { useClients } from "../data/index.ts";
import { useBreakEvenQuery, usePresetsQuery, useTimelineQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { HelpTip } from "../help/HelpTip.tsx";
import { formatPct, formatUsd } from "../lib/format.ts";
import { toScenarios } from "../lib/scenarios.ts";
import type { SnapshotIndex } from "../lib/snapshot-index.ts";
import { usablePresets } from "../lib/stress-knobs.ts";
import { Sparkline, TimeChart } from "../viz/TimeChart.tsx";

const YIELD_GAP_ABS = 0.01;
const YIELD_GAP_REL = 0.3;
const ms = (iso: string) => new Date(iso).getTime();

const REALIZED_SOURCE: Record<RealizedSource, string> = {
  history: "your snapshots",
  "morpho-rest": "Morpho API",
  archive: "archive node",
};

function sourceText(s: Source | undefined): string {
  if (!s) return "—";
  if (s.kind === "http") {
    try {
      return new URL(s.url).hostname.replace(/^www\./, "");
    } catch {
      return "http";
    }
  }
  if (s.kind === "rpc") return "on-chain";
  if (s.kind === "fixture") return "demo data";
  if (s.kind === "assumption") return "your setting";
  return s.kind;
}

/** Header APY cell (§9.3): realised 30d first, stated with base and rewards under it. */
export function HeaderApy({ p }: { p: Position }) {
  const r = p.apy.realized30d;
  if (p.apy.kind === "none" && p.apy.stated?.v == null)
    return (
      <span className="text-ink-3" data-testid="no-yield">
        no yield
      </span>
    );
  if (r?.v != null)
    return (
      <>
        <span className="flex items-baseline gap-1.5 whitespace-nowrap" data-testid="header-realised">
          <span className="text-body-sm font-normal text-ink-2">Realised 30d</span>
          <Figure num={r} format="pct" label="Realised 30 days" helpId="yield-realised" />
        </span>
        {p.apy.stated?.v != null && (
          <span className="block text-label font-normal text-ink-3 tnum">
            stated {formatPct(p.apy.stated.v)}
            {p.apy.base?.v != null && ` (base ${formatPct(p.apy.base.v)} + rewards ${formatPct(p.apy.reward?.v ?? 0)})`}
          </span>
        )}
      </>
    );
  return <Figure num={p.apy.stated} format="pct" label="APY" nullReason="Not available for this protocol yet." />;
}

export function SharePriceSpark({ p }: { p: Position }) {
  const q = useTimelineQuery({ days: 30, positions: true });
  const pts = (q.data?.positions?.[p.id] ?? []).flatMap((x) => (x.sharePrice === null ? [] : [x.sharePrice]));
  if (pts.length < 3) return null;
  return (
    <span className="mt-1 block text-ink-3" data-testid="share-price-spark">
      <Sparkline values={pts} width={96} height={22} label="Share price over 30 days" />
    </span>
  );
}

export function yieldAnswer(p: Position): string | null {
  const s = p.apy.stated?.v;
  const r = p.apy.realized30d?.v;
  if (r == null) return null;
  if (s == null) return `Over 30 days the vault paid ${formatPct(r)} a year after fees.`;
  if (s - r > Math.max(YIELD_GAP_ABS, YIELD_GAP_REL * s))
    return `It states ${formatPct(s)} but paid ${formatPct(r)} over 30 days.`;
  return `Over 30 days the vault paid ${formatPct(r)} a year after fees; it states ${formatPct(s)}.`;
}

function useSinceFirst(p: Position) {
  const t = useTimelineQuery({ days: 3650, positions: true });
  const pts = (t.data?.positions?.[p.id] ?? []).filter((x) => x.sharePrice !== null && x.sharePrice > 0);
  const a = pts[0];
  const b = pts.at(-1);
  return useQuery({
    queryKey: ["since-first", p.id, a?.asOf, b?.asOf],
    enabled: !!a && !!b && a !== b,
    queryFn: async () => {
      const { realizedApy } = await import("@lookthrough/core");
      const d = (ms(b?.asOf ?? "") - ms(a?.asOf ?? "")) / 1000;
      return { ...realizedApy(a?.sharePrice ?? 0, b?.sharePrice ?? 0, d, "7d"), from: a?.asOf ?? "" };
    },
    staleTime: Number.POSITIVE_INFINITY,
  });
}

type Range = "7d" | "30d" | "all";

export function YieldPanel({ index, p }: { index: SnapshotIndex; p: Position }) {
  const [params, setParams] = useSearchParams();
  const range = (["7d", "30d", "all"].includes(params.get("yr") ?? "") ? params.get("yr") : "30d") as Range;
  const timeline = useTimelineQuery({ days: 3650, positions: true });
  const first = useSinceFirst(p);
  if (p.apy.kind === "none") return null;
  const series = timeline.data?.positions?.[p.id] ?? [];
  const last = series.at(-1);
  const cut =
    range === "all" || !last ? Number.NEGATIVE_INFINITY : ms(last.asOf) - (range === "7d" ? 7 : 30) * 86_400_000;
  const pts = series.filter((x) => ms(x.asOf) >= cut);
  const answer = yieldAnswer(p);
  const src = p.apy.realizedSource ? REALIZED_SOURCE[p.apy.realizedSource] : "—";
  const row = (label: string, value: React.ReactNode, source: string, testId?: string) => (
    <tr className="border-b border-line last:border-b-0" data-testid={testId}>
      <td className="py-2.5 pr-3 text-ink">{label}</td>
      <td className="pr-3 text-right text-ink tnum">{value}</td>
      <td className="truncate text-right text-ink-3">{source}</td>
    </tr>
  );
  const stated = p.apy.stated?.f ? index.fact(p.apy.stated.f) : undefined;
  const reward = p.apy.reward?.f ? index.fact(p.apy.reward.f) : undefined;
  return (
    <Panel title="Yield" help="position-yield" testId="yield-panel">
      {answer && (
        <p className="text-h3 font-semibold text-balance text-ink" data-testid="yield-answer">
          {answer}
        </p>
      )}
      <table className="mt-3 w-full table-fixed text-body-sm">
        <colgroup>
          <col />
          <col className="w-[96px]" />
          <col className="w-[132px]" />
        </colgroup>
        <thead>
          <tr className="border-b border-line text-left text-label text-ink-3">
            <th className="h-8 font-medium">Window</th>
            <th className="pr-3 text-right font-medium">Realised</th>
            <th className="text-right font-medium">Source</th>
          </tr>
        </thead>
        <tbody>
          {row(
            "7 days",
            <Figure
              num={p.apy.realized7d ?? null}
              format="pct"
              label="Realised 7 days"
              nullReason="Less than 7 days of share prices."
            />,
            p.apy.realized7d?.v != null ? src : "—",
          )}
          {row(
            "30 days",
            <Figure
              num={p.apy.realized30d ?? null}
              format="pct"
              label="Realised 30 days"
              nullReason="Less than 30 days of share prices."
            />,
            p.apy.realized30d?.v != null ? src : "—",
          )}
          {row(
            "Since first snapshot",
            first.data?.v != null ? formatPct(first.data.v) : <span className="text-ink-3">—</span>,
            first.data?.v != null ? "your snapshots" : "—",
            "yield-since-first",
          )}
          {row("Stated", <Figure num={p.apy.stated} format="pct" label="Stated APY" />, sourceText(stated?.source))}
          {row(
            "Rewards (not in share price)",
            p.apy.reward ? (
              <Figure num={p.apy.reward} format="pct" label="Rewards" />
            ) : (
              <span className="text-ink-3">none</span>
            ),
            p.apy.reward ? sourceText(reward?.source) : "—",
          )}
        </tbody>
      </table>
      {pts.length >= 2 && (
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-body-sm font-medium text-ink-2">Value and share price</span>
            <Segmented
              label="Range"
              size="sm"
              value={range}
              onChange={(r) =>
                setParams(
                  (q) => {
                    const n = new URLSearchParams(q);
                    if (r === "30d") n.delete("yr");
                    else n.set("yr", r);
                    return n;
                  },
                  { replace: true },
                )
              }
              options={(["7d", "30d", "all"] as Range[]).map((r) => ({ value: r, label: r === "all" ? "All" : r }))}
            />
          </div>
          <TimeChart
            ariaLabel="Position value per snapshot"
            height={140}
            zero={false}
            format={(v) => formatUsd(v)}
            series={[
              {
                id: "v",
                label: "Value",
                color: "var(--lt-cat-1)",
                kind: "area",
                points: pts.map((x) => ({ t: ms(x.asOf), v: x.valueUsd })),
              },
            ]}
          />
          {pts.some((x) => x.sharePrice !== null) && (
            <div className="mt-3">
              <TimeChart
                ariaLabel="Share price per snapshot"
                height={110}
                zero={false}
                format={(v) => v.toFixed(4)}
                series={[
                  {
                    id: "sp",
                    label: "Share price",
                    color: "var(--lt-cat-2)",
                    kind: "line",
                    points: pts.map((x) => ({ t: ms(x.asOf), v: x.sharePrice })),
                  },
                ]}
              />
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------------------------- break-even */

const months = (m: number) => (m >= 10 ? `${Math.round(m)}` : m.toFixed(1).replace(/\.0$/, ""));
const years = (y: number) => (y >= 100 ? `${Math.round(y)}` : y.toFixed(1));
const share = (k: number) => (k >= 0.1 ? `${Math.round(k * 100)}%` : `${(k * 100).toFixed(1)}%`);

const REASON: Record<string, string> = {
  "no-premium": "This position earns no more than the reference rate, so no scenario is paid for.",
  "no-loss": "This scenario costs this position nothing.",
  "no-yield": "The yield of this position is not known, so it cannot be compared with a loss.",
  "not-modelled": "The loss in this scenario is not modelled, so it cannot be compared with yield.",
};

export function WorthIt({ index, p }: { index: SnapshotIndex; p: Position }) {
  const { stress, source } = useClients();
  const presets = usePresetsQuery();
  const [params, setParams] = useSearchParams();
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
    queries: scenarios.map((s) => ({
      queryKey: ["stress", source, JSON.stringify({ ...s.request, snapshotId: index.snapshot.id })],
      queryFn: () => stress.run({ ...s.request, snapshotId: index.snapshot.id }),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const touching = scenarios
    .map((s, i) => {
      const r = results[i]?.data?.positions.find((x) => x.positionId === p.id);
      return { s, loss: r ? Math.max(r.lossUsd.high, r.exposedNotModelledUsd ?? 0) : 0 };
    })
    .filter((x) => x.loss > 0)
    .sort((a, b) => b.loss - a.loss || a.s.id.localeCompare(b.s.id));
  const chosenId = params.get("scenario") ?? touching[0]?.s.id ?? null;
  const chosen = touching.find((x) => x.s.id === chosenId)?.s ?? touching[0]?.s ?? null;
  const n = ([3, 6, 12].includes(Number(params.get("n"))) ? Number(params.get("n")) : 12) as 3 | 6 | 12;
  const req: BreakEvenRequest | null = chosen
    ? {
        snapshotId: index.snapshot.id,
        scenario: { ...chosen.request, snapshotId: index.snapshot.id },
        positionIds: [p.id],
        months: [3, 6, 12],
      }
    : null;
  const be = useBreakEvenQuery(req);
  if (p.apy.kind === "none" || p.protocol === "erc20") return null;
  const set = (k: string, v: string) =>
    setParams(
      (q) => {
        const x = new URLSearchParams(q);
        x.set(k, v);
        return x;
      },
      { replace: true },
    );
  const loading = presets.isPending || results.some((r) => r.isPending);
  const row = be.data?.rows.find((r) => r.positionId === p.id);
  const th = row?.thresholds.find((t) => t.months === n);
  const target = chosen?.targets[0]?.label ?? "the asset";
  return (
    <Panel title="Is the extra yield worth it?" help="breakeven-guide" testId="worth-it">
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : !chosen ? (
        <p className="text-body text-ink-2">No standard scenario touches this position.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label className="min-w-0">
              <span className="sr-only">Scenario</span>
              <select
                value={chosen.id}
                onChange={(e) => set("scenario", e.target.value)}
                className="h-8 max-w-full rounded-sm border border-line-strong bg-surface-1 px-2.5 text-body-sm font-medium text-ink outline-none focus:border-accent"
                data-testid="worth-scenario"
              >
                {touching.map(({ s }) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
            <Segmented
              label="Months of yield"
              size="sm"
              value={String(n)}
              onChange={(v) => set("n", v)}
              options={["3", "6", "12"].map((v) => ({ value: v, label: `N = ${v}`, testId: `worth-n-${v}` }))}
            />
          </div>
          <div className="mt-4 flex flex-col gap-2 text-body text-pretty text-ink" data-testid="worth-lines">
            {be.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : be.isError ? (
              <p className="text-ink-2">
                {be.error instanceof SourceError && be.error.code === "not_available"
                  ? "This server cannot compute break-even yet. Update Lookthrough and restart serve."
                  : be.error instanceof SourceError && be.error.code === "no_fixture"
                    ? "No frozen break-even result for this scenario in fixture mode."
                    : `Break-even could not be computed: ${be.error instanceof Error ? be.error.message : String(be.error)}`}
              </p>
            ) : !row ? null : row.reason && REASON[row.reason] ? (
              <p className="text-ink-2" data-testid="worth-reason">
                {REASON[row.reason]}
              </p>
            ) : (
              <>
                {row.monthsOfYield && (
                  <p data-testid="worth-months">
                    This scenario costs <strong>{months(row.monthsOfYield.v)} months</strong> of this position's yield
                    (up to {months(row.monthsOfYield.high)}).
                    <span className="ml-1 inline-block align-middle">
                      <HelpTip id="breakeven-months" />
                    </span>
                  </p>
                )}
                {row.breakEvenYears && row.premium !== null && (
                  <p data-testid="worth-years">
                    The premium over Aave USDC ({(row.premium * 100).toFixed(1)} pp) pays for it only if it happens less
                    often than <strong>once every {years(row.breakEvenYears.v)} years</strong> (
                    {years(row.breakEvenYears.high)} in the worst case).
                    <span className="ml-1 inline-block align-middle">
                      <HelpTip id="breakeven-years" />
                    </span>
                  </p>
                )}
                {th &&
                  (th.reason === "never" ? (
                    <p data-testid="worth-threshold">Even a total shock costs less than {n} months of yield.</p>
                  ) : th.v !== null ? (
                    <p data-testid="worth-threshold">
                      A drop of <strong>{share(th.v)}</strong> in {target} costs more than {n} months of yield (
                      {th.high !== null ? <strong>{share(th.high)}</strong> : "—"} in the worst case).
                      <span className="ml-1 inline-block align-middle">
                        <HelpTip id="breakeven-threshold" />
                      </span>
                    </p>
                  ) : null)}
              </>
            )}
          </div>
          <p className="mt-4 border-t border-line pt-3 text-body-sm text-ink-3" data-testid="not-a-probability">
            This is not a probability. Lookthrough does not estimate how likely the scenario is.
          </p>
        </>
      )}
    </Panel>
  );
}

export function FutureMapLink() {
  return (
    <Link
      to="/changes?tab=ahead"
      className="mt-3 inline-block text-body-sm font-medium text-accent hover:underline"
      data-testid="future-map-link"
    >
      See the future map →
    </Link>
  );
}
