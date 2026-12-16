import type { ExposureAxis } from "@lookthrough/schema";
import { Figure } from "../components/Figure.tsx";
import { FLAG_META, SeverityGlyph, worstSeverity } from "../components/Severity.tsx";
import { NodeIcon } from "../components/TokenIcon.tsx";
import { rowConfidence } from "../lib/confidence.ts";
import { useSnapshotIndex } from "../lib/snapshot-index.ts";

export function AxisTable({
  axis,
  onHoverRow,
  onSelect,
  selectedId,
  dense,
}: {
  axis: ExposureAxis;
  onHoverRow?: (nodeId: string | null) => void;
  onSelect?: (nodeId: string) => void;
  selectedId?: string | null;
  dense?: boolean;
}) {
  const index = useSnapshotIndex();
  const max = Math.max(...axis.rows.map((r) => r.shareOfPortfolio.v ?? 0), 0.0001);
  return (
    <table className="w-full border-collapse text-body-sm" data-testid="axis-table">
      <caption className="sr-only">Exposure rows on the {axis.axis} axis</caption>
      <thead>
        <tr className="border-b border-line text-left">
          <th scope="col" className="py-2 pr-2 pl-4 text-label font-medium text-ink-3">
            {axis.partition ? "Share of portfolio" : "Portfolio dollars depending on"}
          </th>
          <th scope="col" className="py-2 pr-2 text-right text-label font-medium text-ink-3">
            USD
          </th>
          <th scope="col" className="py-2 pr-4 text-right text-label font-medium text-ink-3">
            Share
          </th>
        </tr>
      </thead>
      <tbody>
        {axis.rows.map((row, i) => {
          const node = index.node(row.nodeId);
          const flags = node ? [...node.flags, ...(node.type === "opaque" ? (["opaque"] as const) : [])] : [];
          const sev = worstSeverity(flags);
          const share = row.shareOfPortfolio.v ?? 0;
          const cat = Math.min(i, 7) + 1;
          return (
            <tr
              key={row.nodeId}
              className={`group cursor-pointer border-b border-line transition-colors duration-75 hover:bg-surface-2 ${
                selectedId === row.nodeId ? "bg-surface-2" : ""
              }`}
              onMouseEnter={() => onHoverRow?.(row.nodeId)}
              onMouseLeave={() => onHoverRow?.(null)}
              onClick={() => onSelect?.(row.nodeId)}
              data-row={row.nodeId}
            >
              <td className={`pr-2 pl-4 ${dense ? "py-1.5" : "py-2.5"}`}>
                <div className="flex items-center gap-2.5">
                  <span className="h-6 w-[3px] shrink-0 rounded-full" style={{ background: `var(--lt-cat-${cat})` }} />
                  {node && <NodeIcon node={node} size={20} />}
                  <div className="min-w-0">
                    <button
                      type="button"
                      className="block max-w-full truncate text-left font-medium text-ink hover:text-accent"
                      onFocus={() => onHoverRow?.(row.nodeId)}
                      onBlur={() => onHoverRow?.(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect?.(row.nodeId);
                      }}
                    >
                      {node?.label ?? row.nodeId}
                    </button>
                    <div className="mt-1 h-1 w-full max-w-[160px] overflow-hidden rounded-full bg-surface-2 group-hover:bg-surface-3">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${(share / max) * 100}%`, background: `var(--lt-cat-${cat})` }}
                      />
                    </div>
                  </div>
                  {sev !== null && (
                    <span title={flags.map((f) => FLAG_META[f].label).join(", ")}>
                      <SeverityGlyph sev={sev} />
                    </span>
                  )}
                </div>
              </td>
              <td className="pr-2 text-right font-mono text-ink-2">
                <Figure
                  num={row.usd}
                  format="usdCompact"
                  confidence={rowConfidence(index, row)}
                  label={`${node?.label ?? row.nodeId} dollars`}
                />
              </td>
              <td className="pr-4 text-right font-mono text-ink">
                <Figure
                  num={row.shareOfPortfolio}
                  format="pct"
                  confidence={rowConfidence(index, row)}
                  label={`${node?.label ?? row.nodeId} share`}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
