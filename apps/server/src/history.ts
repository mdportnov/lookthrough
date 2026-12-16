// Snapshot history rows (`points`, spec §5.2) and the timeline built from them (C-33).
import {
  EXPOSURE_AXES,
  type ExposureAxisId,
  PARTITION_AXES,
  type Snapshot,
  TIMELINE_MAX_POINTS,
  type TimelineResponse,
} from "@lookthrough/schema";

export type PointKind = "total" | "position" | "exposure";

export type PointRow = {
  snapshotId: string;
  asOf: string;
  kind: PointKind;
  /** '' | position id | '{axis}:{nodeId}' */
  key: string;
  valueUsd: number | null;
  withdrawableUsd: number | null;
  sharePrice: number | null;
  apy: number | null;
  balance: number | null;
};

/** Overlapping axes keep their top rows only; partition axes keep every row. */
export const EXPOSURE_TOP_ROWS = 10;

/** The share price of a position, or the yield index of an Aave / rebasing position (`pos:{id}.yieldIndex`). */
export function sharePriceOf(s: Snapshot, p: Snapshot["positions"][number]): number | null {
  if (p.sharePrice?.v != null) return p.sharePrice.v;
  const index = s.facts[`pos:${p.id}.yieldIndex`]?.value;
  return typeof index === "number" ? index : null;
}

export function pointsOf(s: Snapshot): PointRow[] {
  const base = { snapshotId: s.id, asOf: s.asOf };
  const out: PointRow[] = [
    {
      ...base,
      kind: "total",
      key: "",
      valueUsd: s.totals.valueUsd.v,
      withdrawableUsd: s.totals.withdrawableNowUsd.v,
      sharePrice: null,
      apy: s.totals.statedApy.v,
      balance: null,
    },
  ];
  for (const p of s.positions) {
    out.push({
      ...base,
      kind: "position",
      key: p.id,
      valueUsd: p.valueUsd.v,
      withdrawableUsd: p.exit.steps.find((x) => x.horizon === "now")?.usd.v ?? null,
      sharePrice: sharePriceOf(s, p),
      apy: p.apy.stated?.v ?? null,
      balance: p.balanceToken.v,
    });
  }
  const partition = new Set<string>(PARTITION_AXES);
  for (const axis of s.exposure) {
    const rows = [...axis.rows].sort((a, b) => (b.usd.v ?? 0) - (a.usd.v ?? 0));
    for (const r of partition.has(axis.axis) ? rows : rows.slice(0, EXPOSURE_TOP_ROWS)) {
      out.push({
        ...base,
        kind: "exposure",
        key: `${axis.axis}:${r.nodeId}`,
        valueUsd: r.usd.v,
        withdrawableUsd: null,
        sharePrice: null,
        apy: null,
        balance: null,
      });
    }
  }
  return out;
}

/** Above TIMELINE_MAX_POINTS, keep the last point of each UTC day (then the newest TIMELINE_MAX_POINTS). */
function thin<T extends { asOf: string }>(rows: T[]): T[] {
  if (rows.length <= TIMELINE_MAX_POINTS) return rows;
  const byDay = new Map<string, T>();
  for (const r of rows) byDay.set(r.asOf.slice(0, 10), r);
  return [...byDay.values()].slice(-TIMELINE_MAX_POINTS);
}

/** Ascending series from point rows (any order) of the snapshots in range. */
export function timelineOf(rows: PointRow[], withPositions: boolean): TimelineResponse {
  const sorted = [...rows].sort((a, b) =>
    a.asOf < b.asOf ? -1 : a.asOf > b.asOf ? 1 : a.snapshotId < b.snapshotId ? -1 : 1,
  );
  const points = thin(
    sorted
      .filter((r) => r.kind === "total")
      .map((r) => ({
        snapshotId: r.snapshotId,
        asOf: r.asOf,
        valueUsd: r.valueUsd,
        withdrawableUsd: r.withdrawableUsd,
        statedApy: r.apy,
      })),
  );
  const out: TimelineResponse = { points };
  if (withPositions) {
    const positions: NonNullable<TimelineResponse["positions"]> = {};
    for (const r of sorted.filter((x) => x.kind === "position")) {
      const list = positions[r.key] ?? [];
      positions[r.key] = list;
      list.push({
        asOf: r.asOf,
        valueUsd: r.valueUsd,
        withdrawableUsd: r.withdrawableUsd,
        sharePrice: r.sharePrice,
      });
    }
    for (const k of Object.keys(positions)) positions[k] = thin(positions[k] ?? []);
    out.positions = positions;
  }
  const exposure = Object.fromEntries(EXPOSURE_AXES.map((a) => [a, {}])) as NonNullable<TimelineResponse["exposure"]>;
  for (const r of sorted.filter((x) => x.kind === "exposure")) {
    const i = r.key.indexOf(":");
    const axis = r.key.slice(0, i) as ExposureAxisId;
    const node = r.key.slice(i + 1);
    const byNode = exposure[axis];
    if (!byNode) continue;
    const list = byNode[node] ?? [];
    byNode[node] = list;
    list.push({ asOf: r.asOf, usd: r.valueUsd });
  }
  for (const axis of Object.values(exposure)) for (const k of Object.keys(axis)) axis[k] = thin(axis[k] ?? []);
  out.exposure = exposure;
  return out;
}

export type HistoryPoint = { asOf: string; sharePrice: number; snapshotId: string };

/** The latest point of a position with from ≤ asOf ≤ to and a known share price. */
export function latestSharePrice(rows: PointRow[], positionId: string, from: string, to: string): HistoryPoint | null {
  let best: PointRow | null = null;
  for (const r of rows) {
    if (r.kind !== "position" || r.key !== positionId || r.sharePrice === null) continue;
    if (r.asOf < from || r.asOf > to) continue;
    if (!best || r.asOf > best.asOf) best = r;
  }
  return best ? { asOf: best.asOf, sharePrice: best.sharePrice as number, snapshotId: best.snapshotId } : null;
}
