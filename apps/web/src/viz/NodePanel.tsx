import type { GraphNode, Num } from "@lookthrough/schema";
import { EXPOSURE_AXES } from "@lookthrough/schema";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { Link } from "react-router";
import { AddressChip } from "../components/AddressChip.tsx";
import { Figure } from "../components/Figure.tsx";
import { IconClose, IconExternal } from "../components/Icons.tsx";
import { FlagBadge } from "../components/Severity.tsx";
import { NodeIcon } from "../components/TokenIcon.tsx";
import { nodeConfidence, rowConfidence } from "../lib/confidence.ts";
import type { FigureFormat } from "../lib/format.ts";
import { AXIS_LABELS, EDGE_LABELS, NODE_TYPE_LABELS, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { safeHref } from "../lib/url.ts";

function Stat({ label, num, format }: { label: string; num: Num | null | undefined; format: FigureFormat }) {
  if (!num) return null;
  return (
    <div className="flex flex-col gap-0.5 bg-surface-1 px-3 py-2.5">
      <span className="text-label text-ink-3">{label}</span>
      <span className="font-mono text-body text-ink">
        <Figure num={num} format={format} label={label} />
      </span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line px-5 py-4">
      <h3 className="eyebrow mb-2.5">{title}</h3>
      {children}
    </section>
  );
}

export function NodePanel({ nodeId, onClose }: { nodeId: string; onClose: () => void }) {
  const index = useSnapshotIndex();
  const reduce = useReducedMotion();
  const node = index.node(nodeId);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Return focus to what opened the panel (the map node or table row) when it closes, not to <body>.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      const target =
        opener?.isConnected && opener !== document.body
          ? opener
          : document.getElementById(`map-node-${nodeId.replace(/[^a-zA-Z0-9_-]/g, "_")}`);
      requestAnimationFrame(() => target?.focus({ preventScroll: true }));
    };
  }, [nodeId]);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!node) return null;
  const position = index.positionByNode(node.id);
  const rows = EXPOSURE_AXES.flatMap((axis) => {
    const a = index.axis(axis);
    const row = a?.rows.find((r) => r.nodeId === node.id);
    return row ? [{ axis, row }] : [];
  });
  const outgoing = index.outgoing(node.id).filter((e) => !(e.kind === "holds"));
  const incoming = index.incoming(node.id);
  const flags = [...node.flags, ...(node.type === "opaque" ? (["opaque"] as const) : [])];
  const a = node.attrs;
  const appUrl = safeHref(a.url);
  const riskUrl = safeHref(a.llamaRiskUrl);

  return (
    <motion.aside
      initial={reduce ? false : { x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={reduce ? { opacity: 0 } : { x: 24, opacity: 0, transition: { duration: 0.15, ease: [0.4, 0, 1, 1] } }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="absolute top-0 right-0 bottom-0 z-20 flex w-full max-w-[400px] flex-col overflow-hidden border-l border-line-strong bg-surface-1 shadow-pop"
      aria-label={`Details: ${node.label}`}
      data-testid="node-panel"
    >
      <header className="flex items-start gap-3 px-5 pt-5 pb-4">
        <NodeIcon node={node} size={28} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow">{NODE_TYPE_LABELS[node.type]}</div>
          <h2 className="mt-0.5 text-h3 font-semibold text-ink">{node.label}</h2>
          {flags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" data-testid="node-flags">
              {flags.map((f) => (
                <FlagBadge key={f} flag={f} />
              ))}
            </div>
          )}
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="-mt-1 -mr-2 flex h-8 w-8 items-center justify-center rounded-sm text-ink-3 hover:bg-surface-2 hover:text-ink"
        >
          <IconClose />
        </button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-5 pb-4">
          <div className="text-label text-ink-3">Portfolio dollars through this node</div>
          <div className="mt-1 font-mono text-mono-lg text-ink">
            <Figure
              num={node.usd}
              format="usd"
              confidence={nodeConfidence(index, node.id)}
              label="Look-through value"
            />
          </div>
          {node.address && node.chainId && (
            <div className="mt-3">
              <AddressChip address={node.address} chainId={node.chainId} />
            </div>
          )}
        </div>

        <AttrGrid node={node} />

        {rows.length > 0 && (
          <Section title="Exposure rows">
            <ul className="flex flex-col gap-1.5">
              {rows.map(({ axis, row }) => (
                <li key={axis} className="flex items-center justify-between text-body-sm">
                  <Link to={`/map?axis=${axis}`} className="text-ink-2 hover:text-accent">
                    {AXIS_LABELS[axis]}
                  </Link>
                  <span className="font-mono text-ink">
                    <Figure
                      num={row.shareOfPortfolio}
                      format="pct"
                      confidence={rowConfidence(index, row)}
                      label={`${AXIS_LABELS[axis]} share`}
                    />
                  </span>
                </li>
              ))}
            </ul>
            {rows[0] && rows[0].row.paths.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 text-label text-ink-3">Largest paths</div>
                <ol className="flex flex-col gap-2">
                  {rows[0].row.paths.map((p) => (
                    <li key={p.nodeIds.join("|")} className="rounded-sm bg-surface-2 px-2.5 py-2">
                      <div className="text-label leading-relaxed text-ink-2">
                        {p.nodeIds
                          .slice(1)
                          .map((id) => index.label(id))
                          .join(" → ")}
                      </div>
                      <div className="mt-1 font-mono text-label text-ink">
                        <Figure
                          value={p.usd}
                          format="usd"
                          provenance={{
                            kind: "exposure path",
                            title: "Dollars along this path (exposure row paths)",
                            confidence: index.fact(rows[0]?.row.usd.f ?? "")?.confidence ?? "exact",
                            rows: [
                              [
                                "Row fact",
                                <span key="v" className="font-mono break-all">
                                  {rows[0]?.row.usd.f}
                                </span>,
                              ],
                            ],
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </Section>
        )}

        {(outgoing.length > 0 || incoming.length > 0) && (
          <Section title="Edges">
            <ul className="flex flex-col divide-y divide-line">
              {[
                ...incoming.map((e) => ({ e, dir: "in" as const })),
                ...outgoing.map((e) => ({ e, dir: "out" as const })),
              ].map(({ e, dir }) => (
                <li key={e.id} className="flex items-center justify-between gap-3 py-1.5 text-body-sm">
                  <span className="min-w-0 truncate text-ink-2">
                    {dir === "in" ? (
                      <>
                        <span className="text-ink">{index.label(e.from)}</span> {EDGE_LABELS[e.kind]} this
                      </>
                    ) : (
                      <>
                        {EDGE_LABELS[e.kind]} <span className="text-ink">{index.label(e.to)}</span>
                      </>
                    )}
                    {e.backEdge && <span className="ml-1 text-sev-3">↺ loop</span>}
                  </span>
                  <span className="shrink-0 font-mono text-ink">
                    {e.share ? <Figure num={e.share} format="pct" /> : <Figure num={e.usd} format="usdCompact" />}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {(position || appUrl || riskUrl) && (
          <Section title="Links">
            <div className="flex flex-col gap-2 text-body-sm">
              {position && (
                <Link to={`/position/${position.id}`} className="font-medium text-accent hover:underline">
                  Open position: exit ladder and composition →
                </Link>
              )}
              {appUrl && (
                <a
                  href={appUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-accent hover:underline"
                >
                  Protocol app <IconExternal />
                </a>
              )}
              {riskUrl && (
                <a
                  href={riskUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-accent hover:underline"
                >
                  DefiLlama Risk page <IconExternal />
                </a>
              )}
            </div>
          </Section>
        )}
      </div>
    </motion.aside>
  );
}

function AttrGrid({ node }: { node: GraphNode }) {
  const a = node.attrs;
  const items: [string, Num | undefined, FigureFormat][] = [
    ["TVL", a.tvlUsd, "usdCompact"],
    ["Supply", a.supplyUsd, "usdCompact"],
    ["Borrow", a.borrowUsd, "usdCompact"],
    ["Collateral", a.collateralUsd, "usdCompact"],
    ["Utilization", a.utilization, "pct"],
    ["LLTV", a.lltv, "pct"],
  ];
  const present = items.filter(([, n]) => n);
  const text: [string, string | undefined][] = [
    ["Protocol", a.protocol],
    ["Asset kind", a.assetKind],
    ["Oracle", a.oracleKind],
  ];
  const presentText = text.filter(([, v]) => v);
  if (present.length === 0 && presentText.length === 0) return null;
  return (
    <div className="border-t border-line">
      {present.length > 0 && (
        <div className="grid grid-cols-2 gap-px bg-line">
          {present.map(([label, num, format]) => (
            <Stat key={label} label={label} num={num} format={format} />
          ))}
        </div>
      )}
      {presentText.length > 0 && (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 border-t border-line px-5 py-3 text-body-sm">
          {presentText.map(([k, v]) => (
            <div key={k} className="flex gap-1.5">
              <dt className="text-ink-3">{k}</dt>
              <dd className={`font-mono ${v === "fixed" ? "text-sev-3" : "text-ink"}`}>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
