import { EXPOSURE_AXES, type ExposureAxis, type ExposureAxisId, type GraphNode } from "@lookthrough/schema";
import { Check, ChevronDown, ExternalLink, X } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AddressChip } from "../components/AddressChip.tsx";
import { Figure } from "../components/Figure.tsx";
import { Popover } from "../components/Popover.tsx";
import { SeverityGlyph } from "../components/Severity.tsx";
import { NodeIcon } from "../components/TokenIcon.tsx";
import { Notice, PageHeader, Panel, ShareBar } from "../components/ui.tsx";
import { HelpTip, Labelled } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatPct, formatUsd, formatUsdCompact } from "../lib/format.ts";
import { displayName } from "../lib/names.ts";
import { axisCoverage, mergedSignals, type NSignal } from "../lib/portfolio.ts";
import { positionAxisDollars } from "../lib/positionDeps.ts";
import {
  AXIS_LABELS,
  NODE_TYPE_LABELS,
  PROTOCOL_LABELS,
  type SnapshotIndex,
  useSnapshotIndex,
} from "../lib/snapshot-index.ts";
import { useMediaQuery } from "../lib/theme.ts";
import { safeHref } from "../lib/url.ts";
import { useWidth } from "../lib/useWidth.ts";
import { ExposureDiagram } from "../viz/ExposureDiagram.tsx";
import { buildExposureModel, linkColors } from "../viz/exposureModel.ts";

const isAxis = (v: string | null): v is ExposureAxisId => !!v && (EXPOSURE_AXES as readonly string[]).includes(v);

const AXIS_MENU: { group: string; items: { id: ExposureAxisId; hint: string }[] }[] = [
  {
    group: "What it depends on (rows overlap)",
    items: [
      { id: "collateral", hint: "what borrowers posted against your loans" },
      { id: "issuer", hint: "who stands behind each asset" },
      { id: "oracle", hint: "who prices the collateral" },
      { id: "curator", hint: "who decides where a vault lends" },
    ],
  },
  {
    group: "How it is split (rows sum to 100%)",
    items: [
      { id: "venue", hint: "which vaults and pools hold it" },
      { id: "protocol", hint: "which protocol's contracts" },
      { id: "denomination", hint: "which asset you deposited" },
      { id: "chain", hint: "which network" },
    ],
  },
];
const AXIS_ORDER = AXIS_MENU.flatMap((g) => g.items.map((i) => i.id));

function ViewBy({ value, onChange }: { value: ExposureAxisId; onChange: (a: ExposureAxisId) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 items-center gap-2 rounded-sm border border-line-strong bg-surface-1 pr-2.5 pl-3 text-body-sm text-ink hover:bg-surface-2"
        data-testid="view-by"
      >
        <span className="text-ink-2">View by</span>
        <span className="font-medium">{AXIS_LABELS[value]}</span>
        <ChevronDown size={14} className="text-ink-3" aria-hidden="true" />
      </button>
      <Popover
        open={open}
        anchor={ref}
        onClose={() => setOpen(false)}
        width={340}
        label="View by"
        testId="view-by-menu"
      >
        <div className="py-2" role="menu">
          {AXIS_MENU.map((g) => (
            <div key={g.group} className="py-1">
              <div className="px-4 pt-1 pb-1.5 text-label font-medium text-ink-3">{g.group}</div>
              {g.items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={value === it.id}
                  data-testid={`axis-${it.id}`}
                  onClick={() => {
                    onChange(it.id);
                    setOpen(false);
                    ref.current?.focus();
                  }}
                  className="grid w-full grid-cols-[16px_88px_minmax(0,1fr)] items-baseline gap-2 px-4 py-1.5 text-left text-body-sm hover:bg-surface-2"
                >
                  <span className="self-center text-accent">
                    {value === it.id && <Check size={14} aria-hidden="true" />}
                  </span>
                  <span className="font-medium text-ink">{AXIS_LABELS[it.id]}</span>
                  <span className="text-ink-3">{it.hint}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

function Toggle<T extends string>({
  value,
  options,
  onChange,
  label,
  testPrefix = "view",
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  testPrefix?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex h-9 rounded-sm border border-line-strong bg-surface-1 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          data-testid={`${testPrefix}-${o.value}`}
          className={`rounded-[4px] px-3 text-body-sm font-medium transition-colors duration-75 ${value === o.value ? "bg-surface-3 text-ink shadow-panel" : "text-ink-2 hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function axisSentence(index: SnapshotIndex, axis: ExposureAxis): string {
  const top = axis.rows[0];
  const topNode = top ? index.node(top.nodeId) : undefined;
  const topName = top ? displayName(topNode)[topNode?.type === "asset" ? "short" : "name"] : null;
  const topShare = top?.shareOfPortfolio.v;
  if (axis.partition) {
    const n = axis.rows.length;
    const unit =
      { venue: "venues", protocol: "protocols", denomination: "assets", chain: "chains" }[axis.axis as string] ??
      "rows";
    return `Split across ${n} ${n === 1 ? unit.replace(/s$/, "") : unit}.${topName && topShare != null ? ` The largest is ${topName} at ${formatPct(topShare)}.` : ""}${axis.nEff?.v ? ` Effective number of ${unit}: ${axis.nEff.v.toFixed(1)}.` : ""}`;
  }
  const cov = axisCoverage(index, axis.axis);
  const verb = {
    collateral: "is lent against collateral",
    issuer: "depends on a registered issuer",
    oracle: "is in markets priced by an oracle",
    curator: "is in curated vaults",
  }[axis.axis as string];
  const single = { collateral: "collateral", issuer: "issuer", oracle: "oracle", curator: "curator" }[
    axis.axis as string
  ];
  return `${cov !== null ? `${formatPct(cov)} of value ${verb}. ` : ""}${topName && topShare != null ? `The largest single ${single} is ${topName} at ${formatPct(topShare)}. ` : ""}Rows overlap, so they do not sum to 100%.`;
}

function nodeSignals(signals: NSignal[], id: string): NSignal[] {
  return signals.flatMap((s) => (s.members.length ? s.members : [s])).filter((s) => s.nodeId === id);
}

/* ------------------------------------------------------------- ranked list */

function RankedList({
  index,
  axis,
  onHover,
  onPick,
  signals,
}: {
  index: SnapshotIndex;
  axis: ExposureAxis;
  onHover: (id: string | null) => void;
  onPick: (id: string) => void;
  signals: NSignal[];
}) {
  const [open, setOpen] = useState<string | null>(null);
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const contributors = useMemo(() => {
    if (!open) return [];
    return index.snapshot.positions
      .map((p) => ({ p, usd: positionAxisDollars(index, p).get(axis.axis)?.get(open) ?? 0 }))
      .filter((x) => x.usd > 0.5)
      .sort((a, b) => b.usd - a.usd);
  }, [open, index, axis.axis]);
  return (
    <ul className="flex flex-col" data-testid="axis-table">
      {axis.rows.map((r) => {
        const node = index.node(r.nodeId);
        const d = displayName(node, r.nodeId);
        const sig = nodeSignals(signals, r.nodeId);
        const sev = Math.max(-1, ...sig.map((s) => s.severity));
        const isOpen = open === r.nodeId;
        return (
          <li key={r.nodeId} className="border-t border-line first:border-t-0" data-row={r.nodeId}>
            <div
              className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2"
              onPointerEnter={() => onHover(r.nodeId)}
              onPointerLeave={() => onHover(null)}
            >
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : r.nodeId)}
                onFocus={() => onHover(r.nodeId)}
                onBlur={() => onHover(null)}
                aria-expanded={isOpen}
                className="flex min-w-0 items-center gap-2.5 text-left"
              >
                {node ? <NodeIcon node={node} size={20} /> : <span className="h-5 w-5" />}
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-body-sm font-medium text-ink group-hover:text-accent" title={d.name}>
                      {d.short}
                    </span>
                    {d.unverified && <span className="text-label text-ink-3">unverified</span>}
                    {sev >= 0 && <SeverityGlyph sev={sev as 0 | 1 | 2 | 3 | 4} size={9} />}
                  </span>
                  <span className="mt-1 block">
                    <ShareBar share={r.shareOfPortfolio.v} width={96} />
                  </span>
                </span>
              </button>
              <span className="text-right">
                <span className="block text-body-sm text-ink tnum">{formatUsdCompact(r.usd.v ?? 0)}</span>
                <span className="block text-label text-ink-3 tnum">
                  {r.shareOfPortfolio.v != null ? formatPct(r.shareOfPortfolio.v) : "—"}
                </span>
              </span>
            </div>
            {isOpen && (
              <div className="mb-3 ml-7 flex flex-col gap-1.5 border-l border-line pl-3 text-body-sm">
                {contributors.map(({ p, usd }) => (
                  <Link key={p.id} to={`/positions/${p.id}`} className="flex justify-between gap-3 hover:text-accent">
                    <span className="truncate text-ink-2">{p.label}</span>
                    <span className="shrink-0 text-ink tnum">{formatUsd(usd)}</span>
                  </Link>
                ))}
                {r.paths.slice(0, 2).map((path) => (
                  <span key={path.nodeIds.join(">")} className="truncate text-label text-ink-3">
                    {path.nodeIds.map((id) => displayName(index.node(id), id).short).join(" → ")}
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => onPick(r.nodeId)}
                  className="self-start text-label font-medium text-accent hover:underline"
                >
                  Focus in diagram
                </button>
              </div>
            )}
          </li>
        );
      })}
      {axis.rows.length === 0 && <li className="py-3 text-body-sm text-ink-3">No rows on this axis.</li>}
      {total > 0 && <li className="sr-only">Shares are of {formatUsd(total)}.</li>}
    </ul>
  );
}

/* -------------------------------------------------------------- node panel */

const ATTR_FIGS: { key: string; label: string; format: "usd" | "usdCompact" | "pct"; help: string }[] = [
  { key: "supplyUsd", label: "Supply", format: "usdCompact", help: "market-figures" },
  { key: "borrowUsd", label: "Borrow", format: "usdCompact", help: "market-figures" },
  { key: "collateralUsd", label: "Collateral value", format: "usdCompact", help: "market-figures" },
  { key: "utilization", label: "Utilisation", format: "pct", help: "utilization" },
  { key: "lltv", label: "LLTV", format: "pct", help: "lltv" },
  { key: "tvlUsd", label: "TVL", format: "usdCompact", help: "pool-bar" },
];

function NodeDetail({
  index,
  id,
  onClose,
  signals,
}: {
  index: SnapshotIndex;
  id: string;
  onClose: () => void;
  signals: NSignal[];
}) {
  const node = index.node(id) as GraphNode | undefined;
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const own = nodeSignals(signals, id);
  const rows = index.snapshot.exposure.flatMap((a) => a.rows.filter((r) => r.nodeId === id).map((r) => ({ a, r })));
  const best = rows.sort((x, y) => (y.r.usd.v ?? 0) - (x.r.usd.v ?? 0))[0];
  const usd = best?.r.usd.v ?? null;
  const d = displayName(node, id);
  const pooled =
    node?.flags.includes("pooled-estimate") ||
    best?.r.paths.some((p) => p.nodeIds.some((n) => index.node(n)?.flags.includes("pooled-estimate")));
  const via = best?.r.paths[0]?.nodeIds.map((n) => displayName(index.node(n), n).short) ?? [];
  const attrs = (node?.attrs ?? {}) as Record<string, unknown>;
  const url = typeof attrs.url === "string" ? safeHref(attrs.url) : null;
  const llama = typeof attrs.llamaRiskUrl === "string" ? safeHref(attrs.llamaRiskUrl) : null;
  return (
    <div className="flex flex-col" data-testid="node-panel">
      <div className="flex items-start gap-3 pb-4">
        {node && <NodeIcon node={node} size={28} />}
        <div className="min-w-0 flex-1">
          <h2 className="text-h3 font-semibold text-balance text-ink">{d.name}</h2>
          <p className="mt-0.5 text-body-sm text-ink-3">
            {node ? NODE_TYPE_LABELS[node.type] : "Group"}
            {node?.chainId ? ` · ${CHAIN_NAMES[node.chainId]}` : ""}
            {d.unverified ? " · unverified" : ""}
          </p>
          {node?.address && node.chainId && (
            <div className="mt-2">
              <AddressChip address={node.address} chainId={node.chainId} />
            </div>
          )}
        </div>
        <button
          type="button"
          aria-label="Exit focus"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {usd !== null && (
        <p className="text-body text-pretty text-ink-2">
          <span className="text-ink tnum">{formatUsd(usd)}</span> of your portfolio
          {total > 0 && <span className="tnum"> ({formatPct(usd / total)})</span>}{" "}
          {best?.a.axis === "collateral" ? "is lent against" : best?.a.partition ? "sits in" : "depends on"} {d.short}
          {via.length > 2 ? `, through ${via.slice(1, -1).join(" → ")}` : ""}.
          {pooled ? " This is a pro-rata estimate." : ""}
        </p>
      )}
      {own.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
          {own.map((s) => (
            <li key={s.key} className="flex items-start gap-2 text-body-sm text-ink">
              <span className="mt-[5px]">
                <SeverityGlyph sev={s.severity} size={9} />
              </span>
              <span className="flex-1 text-pretty">{s.title}</span>
              <HelpTip id={s.helpId} />
            </li>
          ))}
        </ul>
      )}
      {node && ATTR_FIGS.some((f) => attrs[f.key] !== undefined) && (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4">
          {ATTR_FIGS.filter((f) => attrs[f.key] !== undefined).map((f) => {
            const raw = attrs[f.key];
            const num =
              typeof raw === "number"
                ? { v: raw, f: `${id}.attrs.${f.key}` }
                : (raw as { v: number | null; f: string });
            return (
              <div key={f.key}>
                <dt>
                  <Labelled help={f.help} className="text-label text-ink-3">
                    {f.label}
                  </Labelled>
                </dt>
                <dd className="mt-0.5 text-body text-ink">
                  <Figure num={num} format={f.format} label={f.label} />
                </dd>
              </div>
            );
          })}
          {typeof attrs.oracleKind === "string" && (
            <div>
              <dt className="text-label text-ink-3">Oracle kind</dt>
              <dd className="mt-0.5 text-body text-ink">{attrs.oracleKind}</dd>
            </div>
          )}
        </dl>
      )}
      {best && best.r.paths.length > 0 && (
        <div className="mt-4 border-t border-line pt-4">
          <div className="text-label font-medium text-ink-3">How your dollars get here</div>
          <ul className="mt-2 flex flex-col gap-1.5">
            {best.r.paths.map((p) => (
              <li key={p.nodeIds.join(">")} className="flex items-baseline justify-between gap-3 text-body-sm">
                <span className="min-w-0 truncate text-ink-2">
                  {p.nodeIds.map((n, i) => (
                    <Fragment key={n}>
                      {i > 0 && <span className="text-ink-3"> → </span>}
                      {displayName(index.node(n), n).short}
                    </Fragment>
                  ))}
                </span>
                <span className="shrink-0 text-ink tnum">{formatUsd(p.usd)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4">
        {node && (node.type === "asset" || node.type === "venue") && (
          <Link
            to={`/stress?target=${encodeURIComponent(id)}`}
            className="inline-flex h-8 items-center rounded-sm bg-accent px-3 text-body-sm font-medium text-on-accent hover:opacity-90"
          >
            Stress this
          </Link>
        )}
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong px-3 text-body-sm text-ink hover:bg-surface-2"
          >
            Open in{" "}
            {typeof attrs.protocol === "string"
              ? (PROTOCOL_LABELS[attrs.protocol as keyof typeof PROTOCOL_LABELS] ?? attrs.protocol)
              : "protocol"}
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
        {llama && (
          <a
            href={llama}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong px-3 text-body-sm text-ink hover:bg-surface-2"
          >
            DefiLlama Risk <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
}

function GroupDetail({
  name,
  usd,
  total,
  parts,
  onClose,
}: {
  name: string;
  usd: number;
  total: number;
  parts: { id: string; name: string; usd: number }[];
  onClose: () => void;
}) {
  return (
    <div className="flex flex-col" data-testid="node-panel">
      <div className="flex items-start justify-between gap-3 pb-3">
        <div>
          <h2 className="text-h3 font-semibold text-ink">{name}</h2>
          <p className="mt-1 text-body text-ink-2">
            <span className="text-ink tnum">{formatUsd(usd)}</span>
            {total > 0 && <span className="tnum"> ({formatPct(usd / total)})</span>} across {parts.length} item
            {parts.length === 1 ? "" : "s"}, drawn in full in the diagram.
          </p>
        </div>
        <button
          type="button"
          aria-label="Exit focus"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <ul className="border-t border-line pt-2">
        {parts.map((p) => (
          <li key={p.id} className="flex items-baseline justify-between gap-3 py-1.5 text-body-sm">
            <span className="truncate text-ink-2">{p.name}</span>
            <span className="shrink-0 text-ink tnum">
              {formatUsd(p.usd)}
              {total > 0 && <span className="ml-2 text-ink-3">{formatPct(p.usd / total)}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- page */

export function ExposurePage() {
  const index = useSnapshotIndex();
  const snapshot = index.snapshot;
  const [params, setParams] = useSearchParams();
  const raw = params.get("by") ?? params.get("axis");
  const axisId: ExposureAxisId = isAxis(raw) ? raw : "collateral";
  const focus = params.get("focus");
  const detail: "summary" | "full" = params.get("detail") === "full" ? "full" : "summary";
  const axis = index.axis(axisId);
  const signals = useMemo(() => mergedSignals(index), [index]);
  const signalNodes = useMemo(
    () =>
      new Set(
        signals
          .flatMap((s) => (s.members.length ? s.members : [s]))
          .filter((s) => s.severity >= 2 && s.nodeId)
          .map((s) => s.nodeId as string),
      ),
    [signals],
  );
  const xl = useMediaQuery("(min-width: 1280px)");
  const wide = useMediaQuery("(min-width: 900px)");
  const [stored, setStored] = useState<"diagram" | "table" | null>(() => {
    const v = typeof localStorage !== "undefined" ? localStorage.getItem("lt-exposure-view") : null;
    return v === "diagram" || v === "table" ? v : null;
  });
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState(false);
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const baseHeight = xl ? 600 : 520;

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    next.delete("axis");
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const setAxis = (a: ExposureAxisId) => update({ by: a });
  const setFocus = (id: string | null) => update({ focus: id });

  const model = useMemo(
    () =>
      buildExposureModel(
        snapshot,
        { columns: xl || detail === "full" ? 5 : 4, height: baseHeight, focus, showEmpty, detail },
        signalNodes,
      ),
    [snapshot, xl, baseHeight, focus, showEmpty, signalNodes, detail],
  );
  // Full detail draws every node: the diagram grows so each still gets a readable row
  const height = useMemo(() => {
    if (detail !== "full") return baseHeight;
    const perCol = new Map<number, number>();
    for (const n of model.nodes) perCol.set(n.col, (perCol.get(n.col) ?? 0) + 1);
    return Math.max(baseHeight, Math.max(0, ...perCol.values()) * 36 + 48);
  }, [detail, baseHeight, model]);
  const colors = useMemo(() => linkColors(model, axis), [model, axis]);
  const auto = model.tooDense || model.onlyDirect;
  const view: "diagram" | "table" = !wide ? "table" : (stored ?? (auto ? "table" : "diagram"));
  const setView = (v: "diagram" | "table") => {
    setStored(v);
    localStorage.setItem("lt-exposure-view", v);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "Escape" && focus) setFocus(null);
      else if ((e.key === "t" || e.key === "T") && wide) setView(view === "diagram" ? "table" : "diagram");
      else if (e.key === "]" || e.key === "[") {
        const i = AXIS_ORDER.indexOf(axisId);
        const n = AXIS_ORDER[(i + (e.key === "]" ? 1 : AXIS_ORDER.length - 1)) % AXIS_ORDER.length];
        if (n) setAxis(n);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const focusedNode = focus ? model.nodes.find((n) => n.id === focus || n.members.includes(focus)) : undefined;
  const focusLabel = focusedNode?.name ?? (focus ? displayName(index.node(focus), focus).name : null);
  const total = snapshot.totals.valueUsd.v ?? 0;

  let side: ReactNode = null;
  if (
    focus &&
    focusedNode &&
    (focusedNode.kind === "group" ||
      focusedNode.kind === "others" ||
      focusedNode.kind === "unmapped" ||
      focusedNode.kind === "idle")
  ) {
    const fid = focusedNode.id;
    const outs = model.links.filter((l) => l.source === fid);
    const edges = outs.length
      ? outs.map((l) => ({ id: l.target, usd: l.usd }))
      : model.links.filter((l) => l.target === fid).map((l) => ({ id: l.source, usd: l.usd }));
    const parts = edges
      .map((e) => ({ ...e, name: model.nodes.find((n) => n.id === e.id)?.name ?? e.id }))
      .sort((a, b) => b.usd - a.usd);
    side = (
      <GroupDetail
        name={focusedNode.name}
        usd={focusedNode.usd}
        total={total}
        parts={parts}
        onClose={() => setFocus(null)}
      />
    );
  } else if (focus) {
    side = (
      <NodeDetail index={index} id={focusedNode?.graphId ?? focus} onClose={() => setFocus(null)} signals={signals} />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Exposure" help="map-guide" answer="Every dollar, followed to what it stands on." />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ViewBy value={axisId} onChange={setAxis} />
        {wide && (
          <Toggle
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: "diagram", label: "Diagram" },
              { value: "table", label: "Table" },
            ]}
          />
        )}
        {view === "diagram" && (
          <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="inline-flex items-center gap-2">
              <span className="text-body-sm text-ink-2">Detail</span>
              <Toggle
                label="Detail"
                testPrefix="detail"
                value={detail}
                onChange={(d) => update({ detail: d === "full" ? "full" : null })}
                options={[
                  { value: "summary", label: "Summary" },
                  { value: "full", label: "Full" },
                ]}
              />
              <HelpTip id="map-detail" />
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={showEmpty}
              onClick={() => setShowEmpty((s) => !s)}
              className="flex h-9 items-center gap-2 rounded-sm px-2 text-body-sm text-ink-2 hover:text-ink"
            >
              <span
                className={`relative h-4 w-7 rounded-full transition-colors ${showEmpty ? "bg-accent" : "bg-line-strong"}`}
              >
                <span
                  className={`absolute top-0.5 h-3 w-3 rounded-full bg-surface-1 transition-[left] ${showEmpty ? "left-3.5" : "left-0.5"}`}
                />
              </span>
              Show empty
            </button>
          </div>
        )}
      </div>
      {auto && view === "table" && wide && stored === null && (
        <Notice tone="info">
          {model.onlyDirect
            ? "All positions are plain token balances. There is nothing to look through."
            : "Too many nodes to draw legibly. Showing the table."}{" "}
          {!model.onlyDirect && (
            <button type="button" className="font-medium underline" onClick={() => setView("diagram")}>
              Draw anyway
            </button>
          )}
        </Notice>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {view === "diagram" && (
          <Panel
            className="xl:col-span-8"
            title={
              focusLabel ? (
                <span className="inline-flex items-center gap-2">
                  Diagram
                  <span
                    className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--lt-nav-active)] pr-1 pl-3 text-body-sm font-medium text-accent"
                    data-testid="focus-chip"
                  >
                    Focused: {focusLabel}
                    <button
                      type="button"
                      aria-label="Exit focus"
                      onClick={() => setFocus(null)}
                      className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-accent/15"
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                </span>
              ) : (
                "Diagram"
              )
            }
            help="map-view"
            aside={<span className="text-label text-ink-3">Coloured by {AXIS_LABELS[axisId].toLowerCase()}</span>}
          >
            <div ref={wrapRef} className="w-full min-w-0">
              {width > 0 && (
                <ExposureDiagram
                  model={model}
                  width={width}
                  height={height}
                  colors={colors}
                  highlight={hoverRow ? [hoverRow] : null}
                  focused={focus}
                  onFocusNode={(id) => setFocus(id === focus ? null : id)}
                />
              )}
            </div>
            <div
              className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3 text-label text-ink-3"
              data-testid="map-legend"
            >
              <span>Width = your dollars</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-5 rounded-xs bg-[var(--lt-cat-1)]"
                  style={{
                    backgroundImage: "repeating-linear-gradient(45deg, transparent 0 2px, var(--lt-canvas) 2px 3.5px)",
                  }}
                />
                hatched = pro-rata estimate
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="hatch-neutral h-2.5 w-2.5 rounded-xs" />
                striped = backing unknown or not mapped
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs border border-dashed border-ink-2" />
                group, click to open
              </span>
            </div>
            {model.notDrawn.length > 0 && (
              <p className="mt-2 text-label text-ink-3">
                Not drawn: {model.notDrawn.map((n) => `${n.label} (${n.reason})`).join(", ")}
              </p>
            )}
          </Panel>
        )}
        <Panel
          className={view === "diagram" ? "xl:col-span-4" : "xl:col-span-12"}
          title={focus && view === "diagram" ? undefined : AXIS_LABELS[axisId]}
          help={
            focus && view === "diagram"
              ? undefined
              : `axis-${axisId === "venue" || axisId === "protocol" || axisId === "denomination" || axisId === "chain" ? "partition" : axisId}`
          }
          testId={view === "table" ? "exposure-table" : undefined}
        >
          {side && view === "diagram" ? (
            side
          ) : axis ? (
            <>
              <p
                className="mb-3 text-body-sm text-pretty text-ink-2"
                data-testid={axis.partition ? "n-eff" : "overlap-note"}
              >
                {axisSentence(index, axis)}
              </p>
              <RankedList
                index={index}
                axis={axis}
                onHover={setHoverRow}
                onPick={(id) => {
                  if (view === "table") setView("diagram");
                  setFocus(id);
                }}
                signals={signals}
              />
            </>
          ) : (
            <p className="text-body text-ink-2">Nothing to draw yet.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}
