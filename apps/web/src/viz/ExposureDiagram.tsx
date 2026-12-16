import { ChevronRight } from "lucide-react";
import { type KeyboardEvent, useMemo, useRef, useState } from "react";
import { formatPct, formatUsd, formatUsdCompact } from "../lib/format.ts";
import { LABEL, type LabelNode, measureName, placeLabels } from "./diagramLabels.ts";
import { COLUMN_NAMES, type DCol, type DLink, type DNode, type ExposureModel, pathSet } from "./exposureModel.ts";

const NODE_W = 8;
const PAD = 12;
const GUTTER = 180;
const TOP = 28;

type PlacedNode = DNode & { x: number; y: number; h: number; ci: number };
type PlacedLink = DLink & { w: number; sy: number; ty: number; s: PlacedNode; t: PlacedNode };

export type Layout = { nodes: PlacedNode[]; links: PlacedLink[]; colX: number[]; colGap: number; height: number };

/** Column packing with dollar-proportional heights, 6 px node floor and 2 px ribbon floor (Rules 6, 7). */
export function layoutModel(model: ExposureModel, width: number, height: number): Layout {
  const cols = model.columns;
  const C = cols.length;
  const usable = Math.max(200, width - GUTTER - NODE_W);
  const colGap = C > 1 ? usable / (C - 1) : usable;
  const colX = cols.map((_, i) => i * colGap);
  const H = height - TOP;
  const byCol = cols.map((c) => model.nodes.filter((n) => n.col === c));
  const incoming = new Map<string, DLink[]>();
  const outgoing = new Map<string, DLink[]>();
  for (const l of model.links) {
    incoming.set(l.target, [...(incoming.get(l.target) ?? []), l]);
    outgoing.set(l.source, [...(outgoing.get(l.source) ?? []), l]);
  }
  const maxSum = Math.max(1, ...byCol.map((list) => list.reduce((a, n) => a + n.usd, 0)));
  const maxCount = Math.max(1, ...byCol.map((l) => l.length));
  let ky = (H - PAD * (maxCount - 1)) / maxSum;
  const lw = (l: DLink) => Math.max(2, l.usd * ky);
  const nh = (n: DNode) =>
    Math.max(
      6,
      (incoming.get(n.id) ?? []).reduce((a, l) => a + lw(l), 0),
      (outgoing.get(n.id) ?? []).reduce((a, l) => a + lw(l), 0),
    );
  for (let i = 0; i < 4; i++) {
    const worst = Math.max(...byCol.map((list) => list.reduce((a, n) => a + nh(n), 0) + PAD * (list.length - 1)));
    if (worst <= H + 0.5) break;
    ky *= (H - 2) / worst;
  }
  // order: first column by dollars; later columns by barycentre of their sources; others/unmapped/idle last
  const center = new Map<string, number>();
  const tail = (n: DNode) => (n.kind === "others" ? 3 : n.kind === "unmapped" ? 2 : n.kind === "idle" ? 1 : 0);
  const kindOf = new Map(model.nodes.map((n) => [n.id, n]));
  /** first-column nodes whose dollars mostly end in a tail node (not mapped, others) go last: fewer crossings */
  const downTail = (n: DNode): number => {
    const outs = outgoing.get(n.id) ?? [];
    const top = [...outs].sort((a, b) => b.usd - a.usd)[0];
    if (!top) return 0;
    const t = kindOf.get(top.target);
    if (!t) return 0;
    if (t.col === 1 || t.col === 2) return downTail(t) * 0.5;
    return tail(t);
  };
  const placed: PlacedNode[] = [];
  byCol.forEach((list, ci) => {
    const sorted = [...list].sort((a, b) => {
      if (tail(a) !== tail(b)) return tail(a) - tail(b);
      if (ci === 0) return downTail(a) - downTail(b) || b.usd - a.usd;
      const bc = (n: DNode) => {
        const ins = incoming.get(n.id) ?? [];
        const w = ins.reduce((s, l) => s + l.usd, 0);
        return w > 0 ? ins.reduce((s, l) => s + (center.get(l.source) ?? 0) * l.usd, 0) / w : 0;
      };
      return bc(a) - bc(b) || b.usd - a.usd;
    });
    const hs = sorted.map(nh);
    const sum = hs.reduce((a, b) => a + b, 0) + PAD * (sorted.length - 1);
    let y = TOP + Math.max(0, (H - sum) / 2) * (ci === 0 ? 0 : 0.35);
    sorted.forEach((n, i) => {
      const h = hs[i] as number;
      placed.push({ ...n, x: colX[ci] as number, y, h, ci });
      center.set(n.id, y + h / 2);
      y += h + PAD;
    });
  });
  const pn = new Map(placed.map((n) => [n.id, n]));
  const links: PlacedLink[] = [];
  const outOff = new Map<string, number>();
  const inOff = new Map<string, number>();
  const sortedLinks = [...model.links].sort(
    (a, b) =>
      (center.get(a.target) ?? 0) - (center.get(b.target) ?? 0) ||
      (center.get(a.source) ?? 0) - (center.get(b.source) ?? 0),
  );
  for (const l of sortedLinks) {
    const s = pn.get(l.source);
    const t = pn.get(l.target);
    if (!s || !t) continue;
    const w = lw(l);
    const so = outOff.get(s.id) ?? 0;
    outOff.set(s.id, so + w);
    links.push({ ...l, w, s, t, sy: s.y + so + w / 2, ty: 0 });
  }
  const byTargetSource = [...links].sort((a, b) => a.s.y - b.s.y);
  for (const l of byTargetSource) {
    const to = inOff.get(l.t.id) ?? 0;
    inOff.set(l.t.id, to + l.w);
    l.ty = l.t.y + to + l.w / 2;
  }
  // centre the ribbon stacks on nodes taller than their stack
  for (const l of links) {
    const outTotal = outOff.get(l.s.id) ?? 0;
    const inTotal = inOff.get(l.t.id) ?? 0;
    l.sy += Math.max(0, (l.s.h - outTotal) / 2);
    l.ty += Math.max(0, (l.t.h - inTotal) / 2);
  }
  const bottom = Math.max(height, ...placed.map((n) => n.y + n.h + 8));
  return { nodes: placed, links, colX, colGap, height: bottom };
}

function ribbon(l: PlacedLink): string {
  const x0 = l.s.x + NODE_W;
  const x1 = l.t.x;
  const xm = (x0 + x1) / 2;
  const h = l.w / 2;
  return `M${x0},${l.sy - h}C${xm},${l.sy - h} ${xm},${l.ty - h} ${x1},${l.ty - h}L${x1},${l.ty + h}C${xm},${l.ty + h} ${xm},${l.sy + h} ${x0},${l.sy + h}Z`;
}

function nodeAria(n: DNode, total: number): string {
  const parts = [n.name, COLUMN_NAMES[n.col as DCol].toLowerCase(), formatUsd(n.usd)];
  if (total > 0) parts.push(`${formatPct(n.usd / total)} of portfolio`);
  if (n.sub) parts.push(n.sub);
  return parts.join(", ");
}

export function ExposureDiagram({
  model,
  width,
  height,
  colors,
  highlight,
  focused,
  onFocusNode,
  onHoverNode,
}: {
  model: ExposureModel;
  width: number;
  height: number;
  colors: Map<string, number | null>;
  /** node ids to highlight from outside (ranked list hover) */
  highlight: string[] | null;
  focused: string | null;
  onFocusNode: (id: string) => void;
  onHoverNode?: (id: string | null) => void;
}) {
  const layout = useMemo(() => layoutModel(model, width, height), [model, width, height]);
  const labelMax = Math.max(60, layout.colGap - NODE_W - 24);
  const labels = useMemo(() => {
    const last = layout.colX.length - 1;
    const inputs: LabelNode[] = layout.nodes.map((n) => ({
      id: n.id,
      col: n.ci,
      y: n.y,
      h: n.h,
      usd: n.usd,
      // assets and markets are known by their symbol ("wstETH", "cbBTC / USDC"); the full name is in the tooltip
      name: n.kind === "asset" || n.kind === "market" ? n.short : n.name,
      short: n.short,
      value: n.sub ? `${formatUsdCompact(n.usd)} · ${n.sub}` : formatUsdCompact(n.usd),
      compact: formatUsdCompact(n.usd),
      maxWidth: (n.ci === last ? GUTTER - 12 : labelMax) - (n.kind === "group" || n.kind === "others" ? 16 : 0),
      pinned: n.pinned,
    }));
    return placeLabels(inputs, { top: TOP - 6, bottom: layout.height });
  }, [layout, labelMax]);
  const [hover, setHover] = useState<{ kind: "node" | "link"; id: string } | null>(null);
  const [tip, setTip] = useState<PlacedNode | null>(null);
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const active = useMemo(() => {
    if (hover?.kind === "node") return pathSet(model.links, [hover.id]);
    if (hover?.kind === "link") {
      const l = model.links.find((x) => x.id === hover.id);
      if (!l) return null;
      const down = pathSet(model.links, [l.target]);
      const up = pathSet(model.links, [l.source]);
      const linksOn = new Set(
        [...up.links].filter((id) => model.links.find((x) => x.id === id)?.target !== l.target || id === l.id),
      );
      for (const id of down.links) {
        const x = model.links.find((y) => y.id === id);
        if (x && x.source !== l.source) linksOn.add(id);
      }
      linksOn.add(l.id);
      return { nodes: new Set([...down.nodes, ...up.nodes]), links: linksOn };
    }
    if (highlight?.length) {
      const ids = model.nodes
        .filter((n) => highlight.some((h) => n.id === h || n.members.includes(h)))
        .map((n) => n.id);
      return ids.length ? pathSet(model.links, ids) : null;
    }
    return null;
  }, [hover, highlight, model]);

  const total = model.total;

  const move = (n: PlacedNode, e: KeyboardEvent) => {
    const same = layout.nodes.filter((x) => x.ci === n.ci).sort((a, b) => a.y - b.y);
    const i = same.findIndex((x) => x.id === n.id);
    let next: PlacedNode | undefined;
    if (e.key === "ArrowDown") next = same[i + 1];
    else if (e.key === "ArrowUp") next = same[i - 1];
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const right = e.key === "ArrowRight";
      const ls = layout.links.filter((l) => (right ? l.s.id === n.id : l.t.id === n.id)).sort((a, b) => b.usd - a.usd);
      next = ls[0] ? (right ? ls[0].t : ls[0].s) : undefined;
    } else return;
    e.preventDefault();
    if (next) refs.current.get(next.id)?.focus();
  };

  return (
    <div
      className="relative"
      style={{ width, height: layout.height }}
      data-testid="exposure-map"
      onPointerLeave={() => setHover(null)}
    >
      <svg
        width={width}
        height={layout.height}
        role="img"
        aria-label={`Exposure diagram: ${model.nodes.length} nodes in ${model.columns.length} columns. The ranked list and the table view carry the same data.`}
        className="absolute inset-0 overflow-visible"
      >
        <defs>
          <pattern id="lt-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="transparent" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--lt-canvas)" strokeWidth="1.6" strokeOpacity="0.55" />
          </pattern>
          <pattern id="lt-stripe" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="5" height="5" fill="var(--lt-surface-2)" />
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--lt-text-3)" strokeWidth="2" />
          </pattern>
        </defs>
        {layout.colX.map((x, i) => (
          <text key={model.columns[i]} x={x} y={12} className="fill-ink-3 text-label" style={{ fontSize: 12 }}>
            {COLUMN_NAMES[model.columns[i] as DCol]}
          </text>
        ))}
        <g>
          {layout.links.map((l) => {
            const c = colors.get(l.id);
            const on = !active || active.links.has(l.id);
            const fill = c === null || c === undefined ? "var(--lt-neutral-ribbon)" : `var(--lt-cat-${c + 1})`;
            return (
              <g
                key={l.id}
                className="lt-ribbon"
                style={{ opacity: on ? 1 : 0.12 }}
                onPointerEnter={() => setHover({ kind: "link", id: l.id })}
                data-link={l.id}
              >
                <path
                  d={ribbon(l)}
                  fill={fill}
                  style={{
                    fillOpacity: c === null || c === undefined ? 1 : active && on ? 0.85 : "var(--lt-link-opacity)",
                  }}
                  strokeDasharray={l.thin ? "3 2" : undefined}
                  stroke={l.thin ? fill : undefined}
                >
                  <title>
                    {`${l.s.short} → ${l.t.short}: ${formatUsd(l.usd)}${l.estimate ? " (pro-rata estimate)" : ""}${l.via ? ` · via ${l.via}` : ""}${l.through ? ` · through ${l.through}` : ""}${l.thin ? " · under 0.5%, not to scale" : ""}`}
                  </title>
                </path>
                {l.estimate && <path d={ribbon(l)} fill="url(#lt-hatch)" pointerEvents="none" />}
              </g>
            );
          })}
        </g>
        <g>
          {layout.nodes.map((n) => {
            const on = !active || active.nodes.has(n.id);
            const striped = n.unknownBacking || n.kind === "unmapped";
            return (
              <rect
                key={n.id}
                x={n.x}
                y={n.y}
                width={n.kind === "unmapped" ? NODE_W + 4 : NODE_W}
                height={n.h}
                rx={2}
                fill={
                  striped
                    ? "url(#lt-stripe)"
                    : n.kind === "others" || n.kind === "idle"
                      ? "var(--lt-text-3)"
                      : "var(--lt-text-2)"
                }
                stroke={
                  n.kind === "group" || n.kind === "others"
                    ? "var(--lt-text-2)"
                    : striped
                      ? "var(--lt-text-3)"
                      : undefined
                }
                strokeWidth={n.kind === "group" || n.kind === "others" ? 1.5 : 1}
                strokeDasharray={n.kind === "group" || n.kind === "others" ? "2 2" : undefined}
                className="lt-node"
                style={{ opacity: on ? 1 : 0.2 }}
              />
            );
          })}
        </g>
      </svg>
      {layout.nodes.map((n) => {
        const box = labels.get(n.id);
        const on = !active || active.nodes.has(n.id);
        const left = n.x + NODE_W + 8;
        const expandable = n.kind === "group" || n.kind === "others";
        const top = box ? Math.min(box.top, n.y) : n.y;
        const bottom = box ? Math.max(box.top + box.height, n.y + n.h) : n.y + Math.max(n.h, 8);
        const labelW = box ? Math.max(...box.lines.map((t) => measureName(t)), 0) + (expandable ? 16 : 0) + 4 : 0;
        return (
          <button
            key={n.id}
            ref={(el) => {
              if (el) refs.current.set(n.id, el);
              else refs.current.delete(n.id);
            }}
            type="button"
            id={`map-node-${n.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`}
            aria-label={nodeAria(n, total)}
            aria-pressed={focused === n.id}
            title={box?.shortened || !box ? `${n.name} · ${formatUsd(n.usd)}` : undefined}
            data-node={n.id}
            data-kind={n.kind}
            className="lt-node-label group absolute rounded-xs text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
            style={{
              left: n.x - 4,
              top,
              height: bottom - top,
              width: box ? left - (n.x - 4) + Math.max(labelW, 40) : NODE_W + 8,
              opacity: on ? 1 : 0.2,
              pointerEvents: "auto",
            }}
            onPointerEnter={() => {
              setHover({ kind: "node", id: n.id });
              onHoverNode?.(n.id);
              if (!box) setTip(n);
            }}
            onPointerLeave={() => {
              onHoverNode?.(null);
              setTip(null);
            }}
            onFocus={() => {
              setHover({ kind: "node", id: n.id });
              if (!box) setTip(n);
            }}
            onBlur={() => {
              setHover(null);
              setTip(null);
            }}
            onClick={() => onFocusNode(n.id)}
            onKeyDown={(e) => move(n, e)}
          >
            {box && (
              <span
                className="lt-map-halo pointer-events-none absolute flex flex-col whitespace-nowrap"
                style={{ left: left - (n.x - 4), top: box.top - top }}
                data-testid="map-label"
              >
                {box.lines.map((line, i) => (
                  <span
                    key={line}
                    className="flex items-center gap-1 text-[13px] font-medium text-ink"
                    style={{ height: LABEL.nameLine, lineHeight: `${LABEL.nameLine}px` }}
                  >
                    {i === 0 && expandable && (
                      <ChevronRight size={12} className="shrink-0 text-ink-3" aria-hidden="true" />
                    )}
                    <span className={i > 0 && expandable ? "pl-4" : undefined}>{line}</span>
                    {box.form === "inline" && (
                      <span className="font-normal text-ink-2 tnum">· {formatUsdCompact(n.usd)}</span>
                    )}
                  </span>
                ))}
                {box.form === "block" && (
                  <span
                    className={`text-[12px] text-ink-2 tnum ${expandable ? "pl-4" : ""}`}
                    style={{ height: LABEL.valueLine, lineHeight: `${LABEL.valueLine}px` }}
                  >
                    {box.value.split(" · ").map((part, i) =>
                      i === 0 ? (
                        part
                      ) : (
                        <span key={part} className="text-ink-3">
                          {" "}
                          · {part}
                        </span>
                      ),
                    )}
                  </span>
                )}
              </span>
            )}
          </button>
        );
      })}
      {tip && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-line-strong bg-surface-3 px-3 py-2 text-body-sm whitespace-nowrap shadow-pop"
          style={{ left: tip.x + NODE_W + 8, top: tip.y + tip.h / 2 - 22 }}
          role="tooltip"
        >
          <div className="font-medium text-ink">{tip.name}</div>
          <div className="text-ink-2 tnum">
            {formatUsd(tip.usd)}
            {total > 0 && ` · ${formatPct(tip.usd / total)}`}
          </div>
        </div>
      )}
    </div>
  );
}
