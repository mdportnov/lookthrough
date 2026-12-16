import type { SnapshotDiff } from "@lookthrough/schema";
import { ArrowRight } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { SeverityGlyph } from "../components/Severity.tsx";
import { Button, Chip, Panel } from "../components/ui.tsx";
import { useClients } from "../data/index.ts";
import { useDiffQuery, useScheduleQuery, useSetSchedule, useTimelineQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { exposureLine, sinceSentence } from "../lib/changes.ts";
import { formatUsd } from "../lib/format.ts";
import { useSnapshotIndex } from "../lib/snapshot-index.ts";
import { Sparkline } from "../viz/TimeChart.tsx";

/** Hero sparkline: total value over 30 days, ≥3 points, click → /changes. */
export function TotalSparkline() {
  const q = useTimelineQuery({ days: 30 });
  const navigate = useNavigate();
  const pts = q.data?.points ?? [];
  if (pts.length < 3) return null;
  const first = pts[0]?.valueUsd ?? 0;
  const last = pts.at(-1)?.valueUsd ?? 0;
  return (
    <button
      type="button"
      onClick={() => navigate("/changes")}
      className="mb-2 rounded-xs text-ink-3 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
      aria-label={`Total value over ${pts.length} snapshots, from ${formatUsd(first)} to ${formatUsd(last)}. Open Changes`}
      data-testid="hero-sparkline"
    >
      <Sparkline values={pts.flatMap((p) => (p.valueUsd === null ? [] : [p.valueUsd]))} label="Total value trend" />
    </button>
  );
}

function lines(diff: SnapshotDiff): { key: string; text: string; sev: number | null }[] {
  const out: { key: string; text: string; sev: number | null }[] = [];
  for (const s of diff.structure) out.push({ key: `s-${s.kind}-${s.nodeId}`, text: s.text, sev: null });
  for (const s of diff.signals)
    out.push({
      key: `g-${s.code}-${s.nodeId}`,
      text:
        s.change === "appeared"
          ? `New signal: ${s.title}`
          : s.change === "resolved"
            ? `Signal resolved: ${s.title}`
            : `${(s.toSeverity ?? 0) > (s.fromSeverity ?? 0) ? "Signal raised" : "Signal lowered"}: ${s.title}`,
      sev: s.toSeverity ?? s.fromSeverity ?? 0,
    });
  for (const r of diff.exposure.filter((r) => !["protocol", "chain", "denomination"].includes(r.axis)))
    out.push({ key: `e-${r.axis}-${r.nodeId}`, text: exposureLine(r), sev: null });
  return out.slice(0, 3);
}

/** Overview "Since yesterday" (§9.2). */
export function SinceYesterday() {
  const index = useSnapshotIndex();
  const { admin } = useClients();
  const diff = useDiffQuery("yesterday");
  if (diff.isPending) return null;
  if (diff.isError) {
    const code = diff.error instanceof SourceError ? diff.error.code : null;
    if (code === "not_enough_history" && admin.live)
      return (
        <Panel title="Since yesterday" help="changes-since" testId="since-yesterday">
          <NoHistoryYet compact />
        </Panel>
      );
    return null;
  }
  const d = diff.data;
  const items = lines(d);
  return (
    <Panel
      title="Since yesterday"
      help="changes-since"
      testId="since-yesterday"
      aside={index.snapshot.synthetic ? <Chip tone="warn">Demo history</Chip> : undefined}
    >
      <p className="text-h3 font-semibold text-balance text-ink" data-testid="since-yesterday-answer">
        {sinceSentence(d, "yesterday")}
      </p>
      {items.length > 0 && (
        <ul className="mt-2">
          {items.map((l) => (
            <li key={l.key} className="flex items-start gap-3 py-1.5 text-body text-ink">
              <span className="mt-[6px] flex w-3 shrink-0 justify-center">
                {l.sev !== null ? (
                  <SeverityGlyph sev={l.sev as 0 | 1 | 2 | 3 | 4} size={10} />
                ) : (
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-ink-3" aria-hidden="true" />
                )}
              </span>
              <span className="min-w-0 text-pretty">{l.text}</span>
            </li>
          ))}
        </ul>
      )}
      <Link
        to="/changes"
        className="mt-3 inline-flex items-center gap-1 text-body-sm font-medium text-accent hover:underline"
        data-testid="all-changes"
      >
        All changes <ArrowRight size={13} aria-hidden="true" />
      </Link>
    </Panel>
  );
}

export function NoHistoryYet({ compact = false }: { compact?: boolean }) {
  const { admin } = useClients();
  const schedule = useScheduleQuery();
  const set = useSetSchedule();
  const on = schedule.data?.everyMinutes != null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" data-testid="no-history">
      <p className={`${compact ? "text-body-sm" : "text-body"} max-w-[60ch] text-pretty text-ink-2`}>
        History starts with your second snapshot.{" "}
        {on
          ? `Scheduled refresh is on, every ${Math.round((schedule.data?.everyMinutes ?? 0) / 60)} hours.`
          : "Turn on scheduled refresh to see changes day to day."}
      </p>
      {admin.live && !on && schedule.isSuccess && (
        <Button size="sm" onClick={() => set.mutate(360)} disabled={set.isPending}>
          {set.isPending ? "Turning on…" : "Turn on, every 6 hours"}
        </Button>
      )}
    </div>
  );
}
