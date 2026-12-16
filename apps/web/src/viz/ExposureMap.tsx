import type { GraphNode, Snapshot, TraceStep } from "@lookthrough/schema";
import { motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Figure } from "../components/Figure.tsx";
import { FLAG_META, SeverityGlyph, worstSeverity } from "../components/Severity.tsx";
import { NodeIcon } from "../components/TokenIcon.tsx";
import { nodeConfidence } from "../lib/confidence.ts";
import { MINUS } from "../lib/format.ts";
import { useSnapshotIndex } from "../lib/snapshot-index.ts";
import { LossNodes, LossRibbons, type LossState, lossLabelDelay } from "./LossLayer.tsx";
import { type LabelInput, type LabelPlacement, layoutLabels } from "./labelLayout.ts";
import { traceProvenance } from "./provenance.tsx";
import {
  buildMapModel,
  COLUMN_TITLES,
  connectedLinks,
  linkEnds,
  type MapArc,
  type MapModel,
  type MapNode,
  nodeOf,
  ribbonPath,
} from "./sankeyModel.ts";

type Props = {
  snapshot: Snapshot;
  height: number;
  /** link id → categorical index (0..7); null colours everything neutral */
  linkColors: Map<string, number> | null;
  /** links whose colour is carried down from upstream rather than on an axis path (drawn lighter) */
  inheritedLinks?: ReadonlySet<string>;
  /** node ids that are rows of the active axis (bar tinted with the row colour) */
  rowNodeColors?: Map<string, number>;
  /** externally requested highlight (e.g. hovered axis row) */
  externalHighlight?: Set<string> | null;
  selectedId?: string | null;
  onSelect?: (nodeId: string) => void;
  loss?: LossState | null;
  testId?: string;
  /** "focus": label only the wallet, positions, nodes the loss reaches and the hovered path (narrow maps) */
  labelMode?: "all" | "focus";
  /** node id → group rank: columns are re-sorted by it (axis regrouping), with an animated re-layout */
  groupBy?: ReadonlyMap<string, number> | null;
};

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function nodeAria(node: GraphNode): string {
  const flags = node.flags.map((f) => FLAG_META[f].label);
  if (node.type === "opaque") flags.unshift("unknown backing");
  return `${node.label}, ${node.type}${flags.length ? `, flags: ${flags.join(", ")}` : ""}. Open details`;
}

function arcPath(arc: MapArc, byId: Map<string, MapNode>): { d: string; lx: number; ly: number } | null {
  const a = byId.get(arc.from);
  const b = byId.get(arc.to);
  if (!a || !b) return null;
  const ya = ((a.y0 ?? 0) + (a.y1 ?? 0)) / 2;
  const yb = ((b.y0 ?? 0) + (b.y1 ?? 0)) / 2;
  if (Math.abs((a.x0 ?? 0) - (b.x0 ?? 0)) < 2) {
    // same column: a tight bracket hugging the bars on the left
    const x = (a.x0 ?? 0) - 3;
    const bulge = 16 + Math.min(24, Math.abs(ya - yb) * 0.08);
    return {
      d: `M${x},${ya}C${x - bulge},${ya} ${x - bulge},${yb} ${x},${yb}`,
      lx: x - bulge * 0.75,
      ly: (ya + yb) / 2,
    };
  }
  // backward link: leave the source on its left, return into the target from its right
  const ax = a.x0 ?? 0;
  const bx = b.x1 ?? 0;
  const pull = Math.max(40, (ax - bx) * 0.45);
  return {
    d: `M${ax},${ya}C${ax - pull},${ya} ${bx + pull},${yb} ${bx},${yb}`,
    lx: (ax + bx) / 2,
    ly: (ya + yb) / 2,
  };
}

export function ExposureMap({
  snapshot,
  height,
  linkColors,
  inheritedLinks,
  rowNodeColors,
  externalHighlight,
  selectedId,
  onSelect,
  loss,
  testId,
  labelMode = "all",
  groupBy = null,
}: Props) {
  const index = useSnapshotIndex();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<string | null>(null);

  const model: MapModel | null = useMemo(() => {
    if (width < 200) return null;
    const padRight = Math.min(200, Math.max(150, width * 0.15));
    return buildMapModel(snapshot, { width, height, padRight, padTop: 64, padBottom: 12 }, groupBy);
  }, [snapshot, width, height, groupBy]);

  const byId = useMemo(() => new Map((model?.nodes ?? []).map((n) => [n.id, n])), [model]);

  const active = useMemo(() => {
    if (!model) return null;
    if (hover) return connectedLinks(hover, model.links);
    if (externalHighlight && externalHighlight.size > 0) {
      const nodes = new Set<string>();
      for (const l of model.links) {
        if (externalHighlight.has(l.id)) {
          nodes.add(nodeOf(l.source));
          nodes.add(nodeOf(l.target));
        }
      }
      return { links: externalHighlight, nodes };
    }
    return null;
  }, [hover, externalHighlight, model]);

  const ordered = useMemo(
    () =>
      [...(model?.nodes ?? [])].sort((a, b) => a.col - b.col || (a.y0 ?? 0) - (b.y0 ?? 0) || a.id.localeCompare(b.id)),
    [model],
  );

  const onKeyNav = useCallback(
    (e: React.KeyboardEvent, id: string) => {
      if (!model) return;
      const i = ordered.findIndex((n) => n.id === id);
      const cur = ordered[i];
      if (!cur) return;
      let next: MapNode | undefined;
      if (e.key === "ArrowDown") next = ordered.slice(i + 1).find((n) => n.col === cur.col);
      if (e.key === "ArrowUp")
        next = ordered
          .slice(0, i)
          .reverse()
          .find((n) => n.col === cur.col);
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const dir = e.key === "ArrowRight" ? 1 : -1;
        const cy = ((cur.y0 ?? 0) + (cur.y1 ?? 0)) / 2;
        next = ordered
          .filter((n) => n.col === cur.col + dir)
          .sort(
            (a, b) => Math.abs(((a.y0 ?? 0) + (a.y1 ?? 0)) / 2 - cy) - Math.abs(((b.y0 ?? 0) + (b.y1 ?? 0)) / 2 - cy),
          )[0];
      }
      if (next) {
        e.preventDefault();
        document.getElementById(`map-node-${cssId(next.id)}`)?.focus();
      }
    },
    [model, ordered],
  );

  useEffect(() => {
    if (!hover) return;
    if (model && !byId.has(hover)) setHover(null);
  }, [hover, byId, model]);

  const neutral = linkColors === null;
  const colX = useMemo(() => {
    const m = new Map<number, number>();
    for (const n of model?.nodes ?? []) if (!m.has(n.col)) m.set(n.col, n.x0 ?? 0);
    return m;
  }, [model]);
  const labelWidth = useCallback(
    (n: MapNode) => {
      const next = colX.get(n.col + 1);
      return next !== undefined ? next - (n.x1 ?? 0) - 14 : Math.max(120, (model?.width ?? 0) - (n.x1 ?? 0) - 8);
    },
    [colX, model],
  );

  const focusOnly = useCallback(
    (n: MapNode) =>
      labelMode === "focus" &&
      n.node.type !== "wallet" &&
      n.node.type !== "position" &&
      !(loss?.nodeLoss.has(n.id) ?? false),
    [labelMode, loss],
  );

  /** collision-free label slots; independent of hover, so labels never jump while the pointer moves */
  const placements = useMemo(() => {
    if (!model) return new Map<string, LabelPlacement>();
    const inputs: LabelInput[] = model.nodes
      .filter((n) => !focusOnly(n))
      .map((n) => ({
        id: n.id,
        col: n.col,
        y0: n.y0 ?? 0,
        y1: n.y1 ?? 0,
        name: n.node.type === "opaque" ? "Unknown backing" : compactLabel(n.node),
        maxWidth: labelWidth(n),
        sub: n.node.type === "opaque",
        weight: n.node.usd.v ?? 0,
        pinned: n.node.type === "wallet" || n.node.type === "position" || (loss?.nodeLoss.has(n.id) ?? false),
        icon: hasIcon(n.node),
      }));
    return layoutLabels(inputs, { top: 40, bottom: model.height + 6 });
  }, [model, focusOnly, labelWidth, loss]);

  return (
    <div
      ref={ref}
      className="relative w-full overflow-x-clip select-none"
      style={{ height }}
      data-testid={testId ?? "exposure-map"}
    >
      {model && (
        <>
          <svg
            width={model.width}
            height={model.height}
            className="absolute inset-0 overflow-visible"
            role="img"
            aria-label="Exposure map: portfolio dollars flowing from the wallet through positions, venues and markets to collateral and backing"
          >
            <defs>
              <pattern
                id="lt-hatch-loss"
                width="4"
                height="4"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="4" height="4" fill="var(--lt-loss)" fillOpacity="0.14" />
                <line x1="0" y1="0" x2="0" y2="4" stroke="var(--lt-loss)" strokeWidth="1.6" />
              </pattern>
              <pattern
                id="lt-hatch-est"
                width="4"
                height="4"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="4" stroke="var(--lt-text)" strokeOpacity="0.3" strokeWidth="1" />
              </pattern>
            </defs>

            {model.columns.map((c, i) => {
              const n = model.nodes.find((x) => x.col === i);
              if (!n) return null;
              return (
                <line
                  key={c}
                  x1={(n.x0 ?? 0) + 4}
                  x2={(n.x0 ?? 0) + 4}
                  y1={40}
                  y2={model.height - 4}
                  stroke="var(--lt-line)"
                  strokeDasharray="1 5"
                />
              );
            })}

            <g fill="none">
              {model.links.map((l) => {
                const { x0, y0, x1, y1 } = linkEnds(l);
                const cat = linkColors?.get(l.id);
                const color = cat === undefined ? "var(--lt-text-3)" : `var(--lt-cat-${cat + 1})`;
                const isOn = active?.links.has(l.id) ?? false;
                const dimmed = active !== null && !isOn;
                const tinted = !neutral && cat !== undefined;
                const carried = inheritedLinks?.has(l.id) ?? false;
                const factor = dimmed ? 0.2 : isOn ? 2.4 : carried ? 0.95 : 1.35;
                const plainOpacity = dimmed ? 0.05 : isOn ? 0.7 : neutral ? 0.2 : 0.1;
                const estimate = index.fact(l.edge.usd.f)?.confidence === "estimate";
                // 1px of canvas between neighbouring ribbons: no additive wedges where they touch
                const w = Math.max(1, (l.width ?? 1) - 1);
                return (
                  <g key={l.id} data-link={l.id}>
                    <path
                      d={ribbonPath(x0, y0, x1, y1)}
                      stroke={color}
                      strokeWidth={w}
                      className={`lt-link-blend lt-geom ${isOn ? "glow-accent" : ""}`}
                      style={
                        {
                          d: `path("${ribbonPath(x0, y0, x1, y1)}")`,
                          opacity: tinted ? `min(0.85, calc(var(--lt-link-opacity) * ${factor}))` : plainOpacity,
                        } as React.CSSProperties
                      }
                    />
                    {estimate && (
                      <path
                        d={ribbonPath(x0, y0, x1, y1)}
                        stroke="url(#lt-hatch-est)"
                        strokeWidth={w}
                        className="lt-geom"
                        style={
                          {
                            d: `path("${ribbonPath(x0, y0, x1, y1)}")`,
                            opacity: dimmed ? 0.2 : 1,
                          } as React.CSSProperties
                        }
                      />
                    )}
                  </g>
                );
              })}
            </g>

            <g fill="none">
              {model.arcs.map((arc) => {
                const p = arcPath(arc, byId);
                if (!p) return null;
                const on = active?.nodes.has(arc.from) || false;
                return (
                  <g key={arc.id} data-arc={arc.id} className="group/arc">
                    <path d={p.d} stroke="transparent" strokeWidth={12} />
                    <path
                      d={p.d}
                      stroke={on ? "var(--lt-accent)" : "var(--lt-text-3)"}
                      strokeWidth={1.25}
                      strokeDasharray="4 4"
                      className="transition-[stroke] duration-75 group-hover/arc:stroke-accent"
                      markerEnd=""
                    />
                    <text
                      x={p.lx}
                      y={p.ly + 3.5}
                      textAnchor="middle"
                      fontSize={10.5}
                      fill={on ? "var(--lt-accent)" : "var(--lt-text-3)"}
                      className={`font-mono transition-opacity duration-75 group-hover/arc:fill-accent group-hover/arc:opacity-100 ${on ? "opacity-100" : "opacity-0"}`}
                      style={{ paintOrder: "stroke", stroke: "var(--lt-canvas)", strokeWidth: 3 }}
                    >
                      {arc.back ? "↺ loop" : "backed by"}
                    </text>
                  </g>
                );
              })}
            </g>

            {loss && <LossRibbons model={model} loss={loss} />}

            <g>
              {model.nodes.map((n) => {
                const opaque = n.node.type === "opaque";
                const h = Math.max(2, (n.y1 ?? 0) - (n.y0 ?? 0));
                const isSel = selectedId === n.id;
                const dim = active !== null && !active.nodes.has(n.id);
                const rowCat = rowNodeColors?.get(n.id);
                const fill = opaque
                  ? "url(#lt-hatch-loss)"
                  : rowCat !== undefined
                    ? `var(--lt-cat-${rowCat + 1})`
                    : "var(--lt-text-2)";
                return (
                  <g key={n.id} style={{ opacity: dim ? 0.35 : 1 }} className="transition-opacity duration-75">
                    <rect
                      x={n.x0}
                      y={n.y0}
                      width={(n.x1 ?? 0) - (n.x0 ?? 0)}
                      height={h}
                      rx={2}
                      className="lt-geom"
                      style={{ y: n.y0, height: h } as React.CSSProperties}
                      fill={fill}
                      stroke={opaque ? "var(--lt-loss)" : "none"}
                      strokeWidth={opaque ? 1 : 0}
                    />
                    {isSel && (
                      <rect
                        x={(n.x0 ?? 0) - 3}
                        y={(n.y0 ?? 0) - 3}
                        width={(n.x1 ?? 0) - (n.x0 ?? 0) + 6}
                        height={h + 6}
                        rx={3}
                        fill="none"
                        stroke="var(--lt-accent)"
                        strokeWidth={1.5}
                      />
                    )}
                  </g>
                );
              })}
            </g>
            {loss && <LossNodes model={model} loss={loss} />}
          </svg>

          <div className="pointer-events-none absolute inset-x-0 top-0 h-10">
            {model.columns.map((c, i) => {
              const n = model.nodes.find((x) => x.col === i);
              if (!n) return null;
              return (
                <div key={c} className="eyebrow absolute top-3 whitespace-nowrap" style={{ left: n.x0 }}>
                  {COLUMN_TITLES[c] ?? `Depth ${c}`}
                </div>
              );
            })}
          </div>

          <div className="absolute inset-0">
            {ordered.map((n) => {
              const place = placements.get(n.id);
              const expanded = hover === n.id || selectedId === n.id;
              return (
                <NodeLabel
                  key={n.id}
                  n={n}
                  place={place}
                  expanded={expanded}
                  maxWidth={labelWidth(n)}
                  hidden={!place?.visible || (focusOnly(n) && !(active?.nodes.has(n.id) ?? false))}
                  dim={active !== null && !active.nodes.has(n.id)}
                  selected={selectedId === n.id}
                  onHover={setHover}
                  onSelect={onSelect}
                  onKeyNav={onKeyNav}
                  lossStep={loss?.nodeLoss.get(n.id)}
                  reduced={loss?.reduced ?? false}
                  lossKey={loss?.replayKey}
                />
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Shorter name for a closed map label. Market names drop parenthesised details such as the LLTV
 * ("yUSD-demo / USDC (91.5%)" → "yUSD-demo / USDC"); the full name stays in the tooltip, on hover and
 * in the node panel. Other node types keep their label: their parentheses carry honesty markers.
 */
export function compactLabel(node: Pick<GraphNode, "type" | "label">): string {
  if (node.type !== "market") return node.label;
  const short = node.label
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return short.length > 0 ? short : node.label;
}

export function cssId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function hasIcon(node: GraphNode): boolean {
  return node.type !== "wallet" && node.type !== "position" && node.type !== "venue" && node.type !== "market";
}

/**
 * A map label: bare type on the canvas (no box), knocked out of the ribbons by a canvas-coloured halo,
 * numbers in tabular mono. Its slot comes from `layoutLabels`; a label without a slot appears on hover,
 * focus or selection. The whole bar plus label is one button, the only tab stop of the node.
 */
function NodeLabel({
  n,
  place,
  expanded,
  maxWidth,
  hidden,
  dim,
  selected,
  onHover,
  onSelect,
  onKeyNav,
  lossStep,
  reduced,
  lossKey,
}: {
  n: MapNode;
  place: LabelPlacement | undefined;
  /** hovered, focused or selected: full name, drawn above its neighbours */
  expanded: boolean;
  maxWidth: number;
  hidden?: boolean;
  dim: boolean;
  selected: boolean;
  onHover: (id: string | null) => void;
  onSelect?: (id: string) => void;
  onKeyNav: (e: React.KeyboardEvent, id: string) => void;
  lossStep?: TraceStep;
  reduced?: boolean;
  lossKey?: string;
}) {
  const index = useSnapshotIndex();
  const node = n.node;
  const x0 = n.x0 ?? 0;
  const y0 = n.y0 ?? 0;
  const h = Math.max(2, (n.y1 ?? 0) - y0);
  const flags = [...node.flags, ...(node.type === "opaque" ? (["opaque"] as const) : [])];
  const sev = worstSeverity(flags);
  const left = (n.x1 ?? 0) + 6;
  const name = node.type === "opaque" ? "Unknown backing" : expanded ? node.label : compactLabel(node);
  const top = place?.top ?? y0;
  const lines = expanded ? "full" : (place?.lines ?? 1);
  const clamp = expanded ? "whitespace-normal" : lines === 2 ? "line-clamp-2 break-words" : "truncate";
  const show = expanded || !hidden;
  const hitTop = Math.min(y0, top) - 2;
  const hitBottom = Math.max(y0 + Math.max(h, 16), top + (place?.height ?? 30)) + 2;
  return (
    <>
      <button
        type="button"
        id={`map-node-${cssId(n.id)}`}
        data-node-id={n.id}
        aria-label={nodeAria(node)}
        aria-pressed={selected}
        onMouseEnter={() => onHover(n.id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(n.id)}
        onBlur={() => onHover(null)}
        onKeyDown={(e) => onKeyNav(e, n.id)}
        onClick={() => onSelect?.(n.id)}
        title={node.type === "opaque" ? `Unknown backing: ${node.label}` : node.label}
        className="lt-label absolute rounded-xs outline-offset-2"
        style={{
          left: x0 - 3,
          top: show ? hitTop : y0 - 2,
          height: show ? hitBottom - hitTop : Math.max(h, 12) + 4,
          width: show ? left - x0 + Math.min(maxWidth, 200) + 3 : (n.x1 ?? 0) - x0 + 6,
        }}
      />
      <div
        className="lt-label lt-halo pointer-events-none absolute flex flex-col"
        data-label-lines={lines}
        style={{
          left,
          top,
          zIndex: expanded ? 20 : undefined,
          opacity: show ? (dim ? 0.4 : 1) : 0,
          maxWidth: expanded ? Math.max(260, maxWidth) : Math.max(72, maxWidth),
        }}
      >
        <div
          className={`relative flex w-fit max-w-full items-center gap-1.5 text-label leading-[15px] font-medium ${
            expanded ? "text-ink" : "text-ink/90"
          }`}
        >
          {hasIcon(node) && <NodeIcon node={node} size={16} />}
          <span className={`min-w-0 ${clamp}`}>{name}</span>
          {sev !== null && <SeverityGlyph sev={sev} size={9} />}
        </div>
        {node.type === "opaque" && (
          <div
            className={`relative max-w-full text-micro leading-[13px] text-ink-3 ${expanded ? "whitespace-normal" : "truncate"}`}
          >
            {node.label}
          </div>
        )}
        <div className="relative flex w-fit items-baseline gap-1.5 font-mono text-[11.5px] leading-[14px] text-ink-2 tnum">
          <Figure
            num={node.usd}
            format="usdCompact"
            confidence={nodeConfidence(index, node.id)}
            tabIndex={-1}
            label={`${node.label} look-through value`}
          />
          {lossStep && lossStep.lossShare > 0 && (
            <motion.span
              key={lossKey}
              className="text-loss"
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: lossLabelDelay(lossStep.step), duration: 0.18 }}
            >
              <Figure
                value={lossStep.lossShare}
                format="pct"
                sign={MINUS}
                tabIndex={-1}
                label={`${node.label} loss share`}
                provenance={traceProvenance(lossStep)}
              />
            </motion.span>
          )}
        </div>
      </div>
    </>
  );
}
