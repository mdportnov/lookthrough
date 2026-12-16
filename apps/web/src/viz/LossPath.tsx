import type { StressResult, TraceRule, TraceStep } from "@lookthrough/schema";
import { useMemo, useState } from "react";
import { Popover } from "../components/Popover.tsx";
import { formatPct, formatUsd } from "../lib/format.ts";
import { displayName } from "../lib/names.ts";
import type { SnapshotIndex } from "../lib/snapshot-index.ts";
import { measureName } from "./diagramLabels.ts";

type Role = 0 | 1 | 2 | 3 | 4 | 5;
const ROLE_NAMES = ["Shock", "Passes through", "Market", "Vault / pool", "Your position", "Total"];

const RULE_WORDS: Record<TraceRule | "pooled_bound", string> = {
  shock_origin: "the shock starts here",
  backing_passthrough: "falls with what backs it",
  market_bad_debt: "bad debt: borrowers owe more than the collateral is worth",
  market_drain_bound: "frozen oracle: the market can be drained",
  vault_socialization: "spreads the loss over all depositors",
  direct_revaluation: "repriced directly",
  venue_failure: "the venue loses funds",
  position_loss: "your share of the loss",
  pooled_bound: "upper bound for the shared pool",
};

function roleOf(rule: TraceRule, type: string | undefined): Role {
  if (rule === "shock_origin") return 0;
  if (rule === "backing_passthrough") return 1;
  if (rule === "market_bad_debt" || rule === "market_drain_bound") return 2;
  if (rule === "vault_socialization") return 3;
  if (rule === "venue_failure") return type === "position" ? 4 : 3;
  if (rule === "position_loss" || rule === "direct_revaluation") return type === "position" ? 4 : 3;
  return 3;
}

type Card = {
  id: string;
  role: Role;
  /** not-modelled exposure: dashed, no width scale (§3.4.5) */
  dashed?: boolean;
  name: string;
  rule: string;
  share: number;
  usd: number;
  step: TraceStep | null;
  high: number;
};
type Flow = { from: string; to: string; usd: number; high: number };

export function buildLossPath(index: SnapshotIndex, result: StressResult) {
  const cards = new Map<string, Card>();
  const flows = new Map<string, Flow>();
  const positionByNode = new Map(index.snapshot.positions.map((p) => [p.nodeId, p]));
  const posLoss = new Map(result.positions.map((p) => [p.positionId, p]));
  for (const s of result.trace) {
    const n = index.node(s.nodeId);
    const role = roleOf(s.rule, n?.type);
    if (s.lossUsd <= 0 && role !== 0 && role !== 4) continue;
    const pos = positionByNode.get(s.nodeId);
    const pl = pos ? posLoss.get(pos.id) : undefined;
    if (role === 4 && pl && pl.lossUsd.high <= 0) continue;
    const cur = cards.get(s.nodeId);
    const usd = role === 4 && pl ? pl.lossUsd.v : s.lossUsd;
    const high = role === 4 && pl ? pl.lossUsd.high : s.lossUsd;
    if (!cur || role > cur.role) {
      cards.set(s.nodeId, {
        id: s.nodeId,
        role,
        name: pos?.label ?? displayName(n, s.nodeId).short,
        rule: RULE_WORDS[s.rule],
        share: role === 4 && pl ? pl.lossShare.high : s.lossShare,
        usd,
        high,
        step: s,
      });
    }
  }
  // a vault that is the position under the same name is one card: its flows are rewired to the position
  const alias = new Map<string, string>();
  const posByName = new Map([...cards.values()].filter((c) => c.role === 4).map((c) => [c.name.toLowerCase(), c.id]));
  for (const c of [...cards.values()]) {
    const twin = c.role === 3 ? posByName.get(c.name.toLowerCase()) : undefined;
    if (twin) {
      alias.set(c.id, twin);
      cards.delete(c.id);
    }
  }
  for (const p of index.snapshot.positions)
    if (p.venueId && cards.has(p.nodeId) && !cards.has(p.venueId)) alias.set(p.venueId, p.nodeId);
  const resolve = (id: string) => alias.get(id) ?? id;
  for (const s of result.trace) {
    const self = resolve(s.nodeId);
    if (!s.viaEdgeId || !cards.has(self)) continue;
    const e = index.snapshot.graph.edges.find((x) => x.id === s.viaEdgeId);
    if (!e) continue;
    const other = resolve(e.from === s.nodeId ? e.to : e.from);
    const a = cards.get(other);
    const b = cards.get(self) as Card;
    if (!a || a.id === b.id) continue;
    const [from, to] = a.role <= b.role ? [a, b] : [b, a];
    const key = `${from.id}>${to.id}`;
    if (!flows.has(key)) flows.set(key, { from: from.id, to: to.id, usd: to.usd, high: to.high });
  }
  // cards without an inbound flow (except shocks) hang off the shock directly
  const shocks = [...cards.values()].filter((c) => c.role === 0);
  for (const c of cards.values()) {
    if (c.role === 0 || [...flows.values()].some((f) => f.to === c.id)) continue;
    const src = shocks[0];
    if (src) flows.set(`${src.id}>${c.id}`, { from: src.id, to: c.id, usd: c.usd, high: c.high });
  }
  // two shocks or cards of the same name (USDC on two chains) say which chain they are on
  const seen = new Map<string, Card[]>();
  for (const c of cards.values()) seen.set(`${c.role}:${c.name}`, [...(seen.get(`${c.role}:${c.name}`) ?? []), c]);
  for (const list of seen.values()) {
    if (list.length < 2) continue;
    for (const c of list) {
      const chain = index.node(c.id)?.chainId;
      if (chain === 8453 || chain === 1) c.name = `${c.name} (${chain === 8453 ? "Base" : "Ethereum"})`;
    }
  }
  const total: Card = {
    id: "total",
    role: 5,
    name: "Your portfolio",
    rule: "total loss",
    share: result.totalLossShare.high,
    usd: result.totalLossUsd.v,
    high: result.totalLossUsd.high,
    step: null,
  };
  cards.set("total", total);
  for (const c of cards.values())
    if (c.role === 4) flows.set(`${c.id}>total`, { from: c.id, to: "total", usd: c.usd, high: c.high });
  return { cards: [...cards.values()], flows: [...flows.values()] };
}

const CARD_PAD = 14;
const LINE = { name: 17, small: 15 };
/** Total's ribbon height at full size; every hop is drawn on this scale (§3.4.5, tightened). */
const MAX_RIBBON = { full: 72, compact: 48 };

/** Card height from its content: name (1–2 lines), rule sentence (1–2 lines, full size only), loss line. */
function cardHeight(c: Card, cardW: number, compact: boolean): number {
  const inner = cardW - 24;
  const nameLines = measureName(c.name) > inner ? 2 : 1;
  const showRule = !compact && cardW >= 136 && c.role !== 5;
  const ruleLines = showRule ? (measureName(c.rule) * 0.9 > inner ? 2 : 1) : 0;
  const lossLines = c.role === 5 && Math.abs(c.usd - c.high) >= 0.5 ? 2 : 1;
  return CARD_PAD + nameLines * LINE.name + ruleLines * LINE.small + lossLines * LINE.small;
}

export function LossPath({
  index,
  result,
  width,
  replayKey,
  compact,
  notModelledUsd,
}: {
  index: SnapshotIndex;
  result: StressResult;
  width: number;
  replayKey: string;
  compact: boolean;
  notModelledUsd: number | null;
}) {
  const built = useMemo(() => buildLossPath(index, result), [index, result]);
  const { cards, flows } = useMemo(() => {
    if (!notModelledUsd || notModelledUsd <= 0) return built;
    const shock = built.cards.find((c) => c.role === 0);
    const nm: Card = {
      id: "not-modelled",
      role: 2,
      dashed: true,
      name: "Not modelled",
      rule: "exposed; the loss here is not modelled yet",
      share: 0,
      usd: 0,
      high: 0,
      step: null,
    };
    return {
      cards: [...built.cards, nm],
      flows: shock ? [...built.flows, { from: shock.id, to: nm.id, usd: 0, high: 0 }] : built.flows,
    };
  }, [built, notModelledUsd]);
  const [open, setOpen] = useState<{ card: Card; el: HTMLElement } | null>(null);
  const anchor = useMemo(() => ({ current: open?.el ?? null }), [open]);
  const roles = [...new Set(cards.map((c) => c.role))].sort((a, b) => a - b);
  const cols = roles.length;
  const cardW = Math.min(196, Math.max(120, (width - (cols - 1) * 44) / cols));
  const gap = cols > 1 ? (width - cols * cardW) / (cols - 1) : 0;
  const maxHigh = Math.max(1, result.totalLossUsd.high);
  const k = (compact ? MAX_RIBBON.compact : MAX_RIBBON.full) / maxHigh;
  const wOf = (usd: number) => (usd > 0 ? Math.max(2, usd * k) : 0);
  const DASHED_W = 6;
  const byRole = roles.map((r) =>
    cards
      .filter((c) => c.role === r)
      .sort((a, b) => b.high - a.high)
      .slice(0, 8),
  );
  const heights = new Map<string, number>();
  for (const c of cards) {
    const ins = flows.filter((f) => f.to === c.id).reduce((a, f) => a + wOf(f.high), 0);
    const outs = flows.filter((f) => f.from === c.id).reduce((a, f) => a + wOf(f.high), 0);
    heights.set(c.id, Math.max(cardHeight(c, cardW, compact), ins + 8, outs + 8, c.dashed ? DASHED_W + 8 : 0));
  }
  const pos = new Map<string, { x: number; y: number; h: number }>();
  let maxY = 0;
  byRole.forEach((list, ci) => {
    const sum = list.reduce((a, c) => a + (heights.get(c.id) ?? 48), 0) + (list.length - 1) * 12;
    let y = 24;
    if (ci > 0) y = Math.max(24, 24 + (maxY - 24 - sum) / 2);
    for (const c of list) {
      const h = heights.get(c.id) ?? 48;
      pos.set(c.id, { x: ci * (cardW + gap), y, h });
      y += h + 12;
    }
    maxY = Math.max(maxY, y);
  });
  const height = Math.max(96, maxY);
  const outOff = new Map<string, number>();
  const inOff = new Map<string, number>();
  const paths = flows
    .filter((f) => pos.has(f.from) && pos.has(f.to))
    .sort((a, b) => (pos.get(a.to)?.y ?? 0) - (pos.get(b.to)?.y ?? 0))
    .map((f) => {
      const a = pos.get(f.from) as { x: number; y: number; h: number };
      const b = pos.get(f.to) as { x: number; y: number; h: number };
      const dashed = f.to === "not-modelled";
      const w = dashed ? DASHED_W : wOf(f.high);
      const wv = dashed ? 0 : wOf(f.usd);
      const wid = (x: Flow) => (x.to === "not-modelled" ? DASHED_W : wOf(x.high));
      const outTotal = flows.filter((x) => x.from === f.from).reduce((s, x) => s + wid(x), 0);
      const inTotal = flows.filter((x) => x.to === f.to).reduce((s, x) => s + wid(x), 0);
      const so = outOff.get(f.from) ?? 0;
      const ti = inOff.get(f.to) ?? 0;
      outOff.set(f.from, so + w);
      inOff.set(f.to, ti + w);
      const sy = a.y + (a.h - outTotal) / 2 + so;
      const ty = b.y + (b.h - inTotal) / 2 + ti;
      const x0 = a.x + cardW;
      const x1 = b.x;
      const xm = (x0 + x1) / 2;
      const band = (y0: number, y1: number, h: number) =>
        `M${x0},${y0}C${xm},${y0} ${xm},${y1} ${x1},${y1}L${x1},${y1 + h}C${xm},${y1 + h} ${xm},${y0 + h} ${x0},${y0 + h}Z`;
      const ci = roles.indexOf(cards.find((c) => c.id === f.from)?.role as Role);
      return {
        key: `${f.from}>${f.to}`,
        solid: wv > 0 ? band(sy, ty, wv) : null,
        hatch: !dashed && w > wv ? band(sy + wv, ty + wv, w - wv) : null,
        dashed: dashed ? band(sy, ty, w) : null,
        col: ci,
      };
    });

  return (
    <div className="relative" style={{ width, height }} key={replayKey} data-testid="loss-path">
      {roles.map((r, ci) => (
        <div key={r} className="absolute top-0 text-label text-ink-3" style={{ left: ci * (cardW + gap) }}>
          {ROLE_NAMES[r]}
        </div>
      ))}
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden="true">
        <defs>
          <pattern id="lt-loss-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--lt-loss)" strokeWidth="1.5" strokeOpacity="0.6" />
          </pattern>
        </defs>
        {paths.map((p) => (
          <g key={p.key} className="lt-wave" style={{ animationDelay: `${p.col * 260 + 120}ms` }}>
            {p.solid && <path d={p.solid} fill="var(--lt-loss)" fillOpacity={0.32} />}
            {p.hatch && <path d={p.hatch} fill="url(#lt-loss-hatch)" />}
            {p.dashed && (
              <path d={p.dashed} fill="none" stroke="var(--lt-warn)" strokeWidth={1} strokeDasharray="3 2" />
            )}
          </g>
        ))}
      </svg>
      {cards
        .filter((c) => pos.has(c.id))
        .map((c) => {
          const p = pos.get(c.id) as { x: number; y: number; h: number };
          const ci = roles.indexOf(c.role);
          return (
            <button
              key={c.id}
              type="button"
              onClick={(e) => setOpen({ card: c, el: e.currentTarget })}
              className={`lt-wave absolute flex flex-col justify-center rounded-md border px-3 text-left transition-colors hover:border-line-strong ${c.dashed ? "border-dashed border-warn/60 bg-surface-1" : c.role === 5 ? "border-loss/40 bg-surface-1" : "border-line bg-surface-1"}`}
              style={{ left: p.x, top: p.y, width: cardW, height: p.h, animationDelay: `${ci * 260}ms` }}
              aria-label={`${c.name}: ${c.rule}, ${formatUsd(c.high)}`}
            >
              <span className="line-clamp-2 text-body-sm leading-[17px] font-medium text-ink">{c.name}</span>
              {!compact && cardW >= 136 && c.role !== 5 && (
                <span className="line-clamp-2 text-label leading-[15px] text-ink-3">{c.rule}</span>
              )}
              <span
                className={`text-label leading-[15px] whitespace-nowrap tnum ${c.dashed ? "text-warn" : "text-loss"}`}
              >
                {c.dashed
                  ? `${formatUsd(notModelledUsd ?? 0)} exposed`
                  : c.role === 5
                    ? Math.abs(c.usd - c.high) < 0.5
                      ? `−${formatUsd(c.high)}`
                      : `−${formatUsd(c.usd)}`
                    : c.role === 0
                      ? c.share > 0
                        ? `falls ${formatPct(c.share)}`
                        : "the shock"
                      : `loses ${formatPct(c.share)}`}
              </span>
              {c.role === 5 && Math.abs(c.usd - c.high) >= 0.5 && (
                <span className="text-label leading-[15px] whitespace-nowrap text-ink-3 tnum">
                  to {formatUsd(c.high)}
                </span>
              )}
            </button>
          );
        })}

      <Popover
        open={!!open}
        anchor={anchor}
        onClose={() => setOpen(null)}
        width={320}
        label="Step receipt"
        testId="step-receipt"
      >
        {open && (
          <div className="p-4 text-body-sm">
            <div className="font-semibold text-ink">{open.card.name}</div>
            <div className="mt-1 text-ink-2">{open.card.rule}</div>
            {open.card.step && (
              <>
                <code className="mt-3 block rounded-sm bg-surface-2 p-2 whitespace-pre-wrap">
                  {open.card.step.formula}
                </code>
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
                  {Object.entries(open.card.step.inputs).map(([k2, v]) => (
                    <div key={k2} className="contents">
                      <dt className="text-ink-3">{k2}</dt>
                      <dd className="text-ink tnum">{Math.abs(v) >= 100 ? formatUsd(v) : v.toFixed(4)}</dd>
                    </div>
                  ))}
                </dl>
              </>
            )}
            <div className="mt-2 text-ink">
              Loss here: <span className="tnum">{formatUsd(open.card.high)}</span>
            </div>
          </div>
        )}
      </Popover>
    </div>
  );
}

/** 390: one row per trace step, a red rail whose thickness encodes dollars in three steps. */
export function LossStepper({ index, result }: { index: SnapshotIndex; result: StressResult }) {
  const { cards } = useMemo(() => buildLossPath(index, result), [index, result]);
  const max = Math.max(1, ...cards.map((c) => c.high));
  return (
    <ol className="flex flex-col" data-testid="loss-stepper">
      {[...cards]
        .sort((a, b) => a.role - b.role || b.high - a.high)
        .map((c) => {
          const t = c.high / max;
          return (
            <li key={c.id} className="flex gap-3 py-2">
              <span
                className="w-[3px] shrink-0 rounded-full bg-loss"
                style={{ opacity: t > 0.66 ? 1 : t > 0.33 ? 0.6 : 0.3 }}
              />
              <span className="min-w-0 flex-1">
                <span className="flex justify-between gap-3 text-body-sm">
                  <span className="min-w-0 font-medium text-ink">{c.name}</span>
                  <span className={`shrink-0 tnum ${c.dashed ? "text-warn" : "text-loss"}`}>
                    {c.high > 0 ? `−${formatUsd(c.high)}` : c.role === 0 ? "the shock" : ""}
                  </span>
                </span>
                <span className="block text-label text-ink-3">
                  {ROLE_NAMES[c.role]} · {c.rule}
                  {c.role !== 0 && c.role !== 5 ? ` · loses ${formatPct(c.share)}` : ""}
                </span>
              </span>
            </li>
          );
        })}
    </ol>
  );
}
