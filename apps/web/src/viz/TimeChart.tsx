import { scaleLinear, scaleUtc } from "d3-scale";
import { area, curveLinear, line } from "d3-shape";
import { useId, useMemo, useState } from "react";
import { useWidth } from "../lib/useWidth.ts";

export type TimePoint = { t: number; v: number | null };
export type TimeSeries = {
  id: string;
  label: string;
  /** a CSS color (a token var) for the mark; text never takes it */
  color: string;
  kind: "area" | "line";
  points: TimePoint[];
};
export type TimeMarker = { t: number; label: string };

const DAY = 86_400_000;
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const LONG_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hourCycle: "h23",
});

export function shortDate(t: number): string {
  return SHORT_DATE.format(new Date(t));
}
export function longDate(t: number): string {
  return `${LONG_DATE.format(new Date(t))} UTC`;
}

/** Four clean ticks; the domain is padded so a flat series does not sit on an edge. */
function yDomainOf(values: number[], zero: boolean): [number, number] {
  if (values.length === 0) return [0, 1];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (zero) lo = Math.min(0, lo);
  if (hi - lo < Math.abs(hi) * 1e-6 || hi === lo) {
    const pad = Math.abs(hi) * 0.01 || 1;
    lo -= pad;
    hi += pad;
  }
  return [lo, hi];
}

/**
 * One time axis, one value scale (never two). Area series are a 10% wash under a 2 px line; markers are drawn on
 * the x axis. Pointer and keyboard (←/→ when focused) move a crosshair whose readout lists every series at that
 * moment. A visually hidden table carries every value.
 */
export function TimeChart({
  series,
  height = 220,
  format,
  ariaLabel,
  zero = false,
  markers = [],
  endLabels = true,
  testId,
  minimal = false,
  yDomain,
}: {
  series: TimeSeries[];
  height?: number;
  format: (v: number) => string;
  ariaLabel: string;
  /** include 0 in the value scale (bars of money); off for share prices */
  zero?: boolean;
  markers?: TimeMarker[];
  /** name each series at its right end (≤ 2 series that end apart) */
  endLabels?: boolean;
  testId?: string;
  /** small multiple: two y ticks, no end labels */
  minimal?: boolean;
  /** a fixed value domain (small multiples share one scale) */
  yDomain?: [number, number];
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const tableId = useId();
  const times = useMemo(
    () => [...new Set(series.flatMap((s) => s.points.map((p) => p.t)))].sort((a, b) => a - b),
    [series],
  );
  const values = series.flatMap((s) => s.points.flatMap((p) => (p.v === null ? [] : [p.v])));
  const [lo, hi] = yDomain ?? yDomainOf(values, zero);
  const yTicksN = minimal ? 2 : height < 180 ? 3 : 4;
  const y0 = scaleLinear().domain([lo, hi]).nice(yTicksN);
  const ticks = y0.ticks(yTicksN);
  const tickW = Math.max(...ticks.map((t) => format(t).length), 3) * 6.6 + 8;
  const labelW =
    endLabels && !minimal && series.length <= 2 ? Math.max(...series.map((s) => s.label.length)) * 6.6 + 14 : 8;
  const m = { top: 10, right: Math.min(labelW, Math.max(8, width * 0.22)), bottom: minimal ? 18 : 24, left: tickW };
  const iw = Math.max(10, width - m.left - m.right);
  const ih = Math.max(10, height - m.top - m.bottom);
  const t0 = times[0] ?? 0;
  const t1 = times.at(-1) ?? t0 + DAY;
  const x = scaleUtc()
    .domain(t0 === t1 ? [t0 - DAY / 2, t1 + DAY / 2] : [t0, t1])
    .range([0, iw]);
  const y = y0.range([ih, 0]);
  const xTicks = x.ticks(Math.max(2, Math.min(6, Math.floor(iw / 90), times.length)));
  const hx = hover !== null ? times[hover] : undefined;

  const pick = (clientX: number, el: Element) => {
    const r = el.getBoundingClientRect();
    const t = x.invert(clientX - r.left - m.left).getTime();
    let best = 0;
    for (let i = 1; i < times.length; i++)
      if (Math.abs((times[i] ?? 0) - t) < Math.abs((times[best] ?? 0) - t)) best = i;
    setHover(times.length ? best : null);
  };

  const endPoints = series.map((s) => {
    const last = [...s.points].reverse().find((p) => p.v !== null);
    return { s, last };
  });
  const endsApart =
    endPoints.length < 2 || Math.abs(y(endPoints[0]?.last?.v ?? 0) - y(endPoints[1]?.last?.v ?? 0)) >= 14;

  const legend = series.length >= 2 && !minimal;
  return (
    <div data-testid={testId}>
      {legend && (
        <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-label text-ink-2" data-testid="chart-legend">
          {series.map((s) => (
            <li key={s.id} className="inline-flex items-center gap-1.5">
              <span
                className={`inline-block w-3 rounded-full ${s.kind === "area" ? "h-2 opacity-80" : "h-0.5"}`}
                style={{ background: s.color }}
                aria-hidden="true"
              />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: an interactive chart; the table below is its text equivalent
          <svg
            width={width}
            height={height}
            role="group"
            aria-label={ariaLabel}
            aria-describedby={tableId}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: ←/→ move the crosshair; the table carries the values
            tabIndex={0}
            className="block overflow-visible outline-none focus-visible:ring-2 focus-visible:ring-accent/60 rounded-xs"
            onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
            onPointerLeave={() => setHover(null)}
            onBlur={() => setHover(null)}
            onKeyDown={(e) => {
              if (!times.length) return;
              if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
                e.preventDefault();
                const cur = hover ?? (e.key === "ArrowRight" ? -1 : times.length);
                setHover(Math.max(0, Math.min(times.length - 1, cur + (e.key === "ArrowRight" ? 1 : -1))));
              }
              if (e.key === "Escape") setHover(null);
            }}
          >
            <g transform={`translate(${m.left},${m.top})`}>
              {ticks.map((t) => (
                <g key={t} transform={`translate(0,${y(t)})`}>
                  <line x1={0} x2={iw} stroke="var(--lt-line)" strokeWidth={1} shapeRendering="crispEdges" />
                  <text x={-8} dy="0.32em" textAnchor="end" className="fill-ink-3 text-[11px] tnum">
                    {format(t)}
                  </text>
                </g>
              ))}
              {xTicks.map((t) => (
                <text
                  key={t.getTime()}
                  x={x(t)}
                  y={ih + (minimal ? 14 : 18)}
                  textAnchor={x(t) < 20 ? "start" : x(t) > iw - 20 ? "end" : "middle"}
                  className="fill-ink-3 text-[11px]"
                >
                  {shortDate(t.getTime())}
                </text>
              ))}
              {series.map((s) => {
                const pts = s.points.filter((p): p is { t: number; v: number } => p.v !== null);
                const ln = line<{ t: number; v: number }>()
                  .x((p) => x(p.t))
                  .y((p) => y(p.v))
                  .curve(curveLinear);
                const ar = area<{ t: number; v: number }>()
                  .x((p) => x(p.t))
                  .y0(ih)
                  .y1((p) => y(p.v))
                  .curve(curveLinear);
                return (
                  <g key={s.id} data-series={s.id}>
                    {s.kind === "area" && pts.length > 1 && (
                      <path d={ar(pts) ?? ""} fill={s.color} fillOpacity={0.1} stroke="none" />
                    )}
                    {pts.length > 1 && (
                      <path
                        d={ln(pts) ?? ""}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    )}
                    {pts.length === 1 && pts[0] && (
                      <circle
                        cx={x(pts[0].t)}
                        cy={y(pts[0].v)}
                        r={4}
                        fill={s.color}
                        stroke="var(--lt-surface-1)"
                        strokeWidth={2}
                      />
                    )}
                  </g>
                );
              })}
              {endLabels &&
                !minimal &&
                series.length <= 2 &&
                endsApart &&
                endPoints.map(({ s, last }) =>
                  last && last.v !== null ? (
                    <g key={s.id}>
                      <circle
                        cx={x(last.t)}
                        cy={y(last.v)}
                        r={4}
                        fill={s.color}
                        stroke="var(--lt-surface-1)"
                        strokeWidth={2}
                      />
                      <text x={x(last.t) + 9} y={y(last.v)} dy="0.32em" className="fill-ink-2 text-[11px]">
                        {s.label}
                      </text>
                    </g>
                  ) : null,
                )}
              {markers.map((mk) => (
                <g key={`${mk.t}-${mk.label}`} transform={`translate(${x(mk.t)},${ih})`}>
                  <title>{mk.label}</title>
                  <path
                    d="M0,-7 L4.5,0 L-4.5,0 Z"
                    fill="var(--lt-warn)"
                    stroke="var(--lt-surface-1)"
                    strokeWidth={1.5}
                  />
                </g>
              ))}
              {hx !== undefined && (
                <g pointerEvents="none">
                  <line x1={x(hx)} x2={x(hx)} y1={0} y2={ih} stroke="var(--lt-line-strong)" strokeWidth={1} />
                  {series.map((s) => {
                    const p = s.points.find((q) => q.t === hx);
                    return p && p.v !== null ? (
                      <circle
                        key={s.id}
                        cx={x(hx)}
                        cy={y(p.v)}
                        r={4}
                        fill={s.color}
                        stroke="var(--lt-surface-1)"
                        strokeWidth={2}
                      />
                    ) : null;
                  })}
                </g>
              )}
            </g>
          </svg>
        )}
        {hx !== undefined && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded-md border border-line-strong bg-surface-3 px-3 py-2 text-body-sm whitespace-nowrap shadow-pop"
            style={{
              left: Math.min(Math.max(0, m.left + x(hx) + 12), Math.max(0, width - 190)),
            }}
            data-testid="chart-tooltip"
          >
            <div className="mb-1 text-label text-ink-3">{longDate(hx)}</div>
            {series.map((s) => {
              const p = s.points.find((q) => q.t === hx);
              return (
                <div key={s.id} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: s.color }} />
                  <span className="font-medium text-ink tnum">{p?.v != null ? format(p.v) : "—"}</span>
                  <span className="text-ink-3">{s.label}</span>
                </div>
              );
            })}
          </div>
        )}
        <table id={tableId} className="sr-only">
          <caption>{ariaLabel}</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              {series.map((s) => (
                <th key={s.id} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {times.map((t) => (
              <tr key={t}>
                <th scope="row">{longDate(t)}</th>
                {series.map((s) => {
                  const p = s.points.find((q) => q.t === t);
                  return <td key={s.id}>{p?.v != null ? format(p.v) : "—"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 120 × 28 trend line without axes (hero, header cells). Needs at least three points. */
export function Sparkline({
  values,
  width = 120,
  height = 28,
  label,
  color = "var(--lt-cat-1)",
}: {
  values: number[];
  width?: number;
  height?: number;
  label: string;
  color?: string;
}) {
  if (values.length < 3) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = scaleLinear()
    .domain([0, values.length - 1])
    .range([3, width - 3]);
  const y = scaleLinear()
    .domain(hi === lo ? [lo - 1, hi + 1] : [lo, hi])
    .range([height - 4, 4]);
  const d =
    line<number>()
      .x((_, i) => x(i))
      .y((v) => y(v))
      .curve(curveLinear)(values) ?? "";
  const last = values.at(-1) ?? 0;
  return (
    <svg width={width} height={height} className="block overflow-visible" role="img" aria-label={label || "Trend"}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
      <circle
        cx={x(values.length - 1)}
        cy={y(last)}
        r={3}
        fill={color}
        stroke="var(--lt-surface-1)"
        strokeWidth={1.5}
      />
    </svg>
  );
}
