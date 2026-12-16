import type { Position } from "@lookthrough/schema";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Segmented } from "../components/Segmented.tsx";
import { PageHeader, Panel } from "../components/ui.tsx";
import { HelpTip } from "../help/HelpTip.tsx";
import { formatUsd } from "../lib/format.ts";
import { exitNow, sortedPositions, totals } from "../lib/portfolio.ts";
import { PROTOCOL_LABELS, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { PositionsTable } from "./Overview.tsx";

export type PositionSort = "value" | "apy" | "withdrawable";
type Row = Position & { st: string };

/** Sorts within a status class (§3.5.1): active by the key, unknown values last; unpriced, failed, empty after. */
export function sortPositions<T extends Row>(rows: T[], by: PositionSort): T[] {
  if (by === "value") return rows;
  const key = (p: T): number | null => (by === "apy" ? (p.apy.stated?.v ?? null) : (exitNow(p)?.share.v ?? null));
  const rank = new Map(rows.map((p, i) => [p.id, i]));
  return [...rows].sort((a, b) => {
    const ra = a.st === "active" ? 0 : 1;
    const rb = b.st === "active" ? 0 : 1;
    if (ra !== rb) return ra - rb;
    const ka = key(a);
    const kb = key(b);
    if (ka === null || kb === null) return ka === kb ? 0 : ka === null ? 1 : -1;
    return kb - ka || (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0);
  });
}

export function PositionsPage() {
  const index = useSnapshotIndex();
  const [params, setParams] = useSearchParams();
  const sort: PositionSort =
    params.get("sort") === "apy" ? "apy" : params.get("sort") === "withdrawable" ? "withdrawable" : "value";
  const grouped = params.get("group") === "protocol";
  const [showEmpty, setShowEmpty] = useState(false);
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v === null) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: true });
  };
  const all = useMemo(() => sortPositions(sortedPositions(index), sort), [index, sort]);
  const empties = all.filter((p) => p.st === "empty");
  const rows = all.filter((p) => p.st !== "empty");
  const groups = useMemo(() => {
    if (!grouped) return [{ key: "all", title: null as string | null, rows, usd: 0 }];
    const by = new Map<string, Row[]>();
    for (const p of rows) by.set(p.protocol, [...(by.get(p.protocol) ?? []), p]);
    return [...by.entries()]
      .map(([k, list]) => ({
        key: k,
        title: PROTOCOL_LABELS[k as Position["protocol"]] ?? k,
        rows: list,
        usd: list.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0),
      }))
      .sort((a, b) => b.usd - a.usd);
  }, [grouped, rows]);
  const t = totals(index);
  const total = index.snapshot.totals.valueUsd.v;
  const order = { value: "largest first", apy: "highest APY first", withdrawable: "most withdrawable first" }[sort];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Positions"
        help="positions-guide"
        answer={`${t.active} active position${t.active === 1 ? "" : "s"}${total !== null ? ` worth ${formatUsd(total)}` : ""}, ${order}.`}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="positions-controls">
        <span className="inline-flex items-center gap-2">
          <span className="text-body-sm text-ink-2">Sort by</span>
          <Segmented
            label="Sort by"
            value={sort}
            onChange={(v) => set("sort", v === "value" ? null : v)}
            options={[
              { value: "value", label: "Value", testId: "sort-value" },
              { value: "apy", label: "APY", testId: "sort-apy" },
              { value: "withdrawable", label: "Withdrawable", testId: "sort-withdrawable" },
            ]}
          />
        </span>
        <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-body-sm text-ink-2 hover:text-ink">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--lt-accent)]"
            checked={grouped}
            onChange={(e) => set("group", e.target.checked ? "protocol" : null)}
            data-testid="group-by-protocol"
          />
          Group by protocol
        </label>
        {empties.length > 0 && (
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-body-sm text-ink-2 hover:text-ink">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--lt-accent)]"
              checked={showEmpty}
              onChange={(e) => setShowEmpty(e.target.checked)}
              data-testid="show-empty"
            />
            Show empty ({empties.length})
          </label>
        )}
        <HelpTip id="positions-guide" />
      </div>
      {groups.map((g) => (
        <Panel
          key={g.key}
          flush
          help={g.title ? "position-value" : undefined}
          testId={g.title ? `positions-group-${g.key}` : "positions-panel"}
          title={g.title ?? undefined}
          aside={
            g.title ? (
              <span className="text-body-sm text-ink-2 tnum">
                {g.rows.length} · {formatUsd(g.usd)}
              </span>
            ) : undefined
          }
        >
          <PositionsTable index={index} rows={g.rows} extraCols />
          {!grouped && empties.length > 0 && !showEmpty && (
            <div className="border-t border-line px-5 py-3 text-body-sm text-ink-3 xl:px-6" data-testid="empty-fold">
              {empties.length} empty position{empties.length === 1 ? "" : "s"} hidden ·{" "}
              <button type="button" className="text-accent hover:underline" onClick={() => setShowEmpty(true)}>
                show
              </button>
            </div>
          )}
        </Panel>
      ))}
      {showEmpty && empties.length > 0 && (
        <Panel flush title="Empty positions" testId="positions-empty" aside={<HelpTip id="positions-guide" />}>
          <ul>
            {empties.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-3 border-b border-line px-5 py-2.5 text-body-sm last:border-b-0 xl:px-6"
              >
                <Link
                  to={`/positions/${p.id}`}
                  className="min-w-0 truncate text-ink-2 hover:text-accent hover:underline"
                >
                  {p.label}
                </Link>
                <span className="text-ink-3 tnum">under $1</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
