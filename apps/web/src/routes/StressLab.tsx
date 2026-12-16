import type { Shock, StressAssumptions, StressRequest } from "@lookthrough/schema";
import { useQueries } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus, RotateCcw, X } from "lucide-react";
import { useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Sheet } from "../components/Sheet.tsx";
import { ErrorScreen } from "../components/States.tsx";
import { Button, Notice, PageHeader, Panel, ShareBar, Skeleton } from "../components/ui.tsx";
import { useClients } from "../data/index.ts";
import { shockTarget } from "../data/match.ts";
import { usePresetsQuery, useStressQuery } from "../data/queries.ts";
import type { ClientStressResult } from "../data/types.ts";
import { HelpTip, Labelled } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatPct, formatUsd, MINUS, THIN } from "../lib/format.ts";
import { displayName } from "../lib/names.ts";
import { sortedPositions } from "../lib/portfolio.ts";
import {
  basis,
  exposedNotModelled,
  FAMILY_HELP,
  FAMILY_LABEL,
  type Family,
  familyOf,
  notModelledItems,
  notModelledUsd,
  type ResultKind,
  resultKind,
  type Scenario,
  shortTarget,
  toScenarios,
  whySentence,
} from "../lib/scenarios.ts";
import { PROTOCOL_LABELS, type SnapshotIndex, useSnapshotIndex } from "../lib/snapshot-index.ts";
import { applyKnobs, encodeKnobs, sameScenario, usablePresets } from "../lib/stress-knobs.ts";
import { useMediaQuery } from "../lib/theme.ts";
import { useWidth } from "../lib/useWidth.ts";
import { type LossRange, useAnimatedRange } from "../viz/AnimatedNumber.tsx";
import { LossPath, LossStepper } from "../viz/LossPath.tsx";

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/* ------------------------------------------------------------ custom URL */

const enc = (shocks: Shock[]) =>
  shocks
    .map((s) =>
      s.type === "asset_price"
        ? `p|${s.assetId}|${s.dropPct}|${String(s.oracleFollows)}`
        : s.type === "asset_default"
          ? `d|${s.assetId}|${s.recovery}`
          : s.type === "venue_failure"
            ? `v|${s.nodeId}|${s.lossPct}`
            : `o|${s.oracleId}`,
    )
    .join("~");

export function decodeCustom(raw: string | null): Shock[] | null {
  if (!raw) return null;
  const out: Shock[] = [];
  for (const part of raw.split("~").slice(0, 8)) {
    const [t, id, a, b] = part.split("|");
    const x = Number(a);
    const unit = Number.isFinite(x) && x >= 0 && x <= 1;
    if (!id) return null;
    if (t === "p" && unit)
      out.push({
        type: "asset_price",
        assetId: id,
        dropPct: x,
        oracleFollows: b === "true" ? true : b === "false" ? false : "auto",
      });
    else if (t === "d" && unit) out.push({ type: "asset_default", assetId: id, recovery: x });
    else if (t === "v" && unit) out.push({ type: "venue_failure", nodeId: id, lossPct: x });
    else if (t === "o") out.push({ type: "oracle_failure", oracleId: id });
    else return null;
  }
  return out.length ? out : null;
}

export function customTitle(shocks: Shock[], index: SnapshotIndex): string {
  return shocks
    .map((s) => {
      const name = shortTarget(index, shockTarget(s));
      if (s.type === "asset_price") return `${name} ${MINUS}${Math.round(s.dropPct * 100)}%`;
      if (s.type === "asset_default") return `${name} at $${s.recovery.toFixed(2)}`;
      if (s.type === "venue_failure") return `${name} fails`;
      return `${name} oracle fails`;
    })
    .join(" + ");
}

/** Under the loss path (§3.4.5): positions the scenario does not reach, and the dashed-ribbon legend. */
function Untouched({ index, result }: { index: SnapshotIndex; result: ClientStressResult }) {
  const reached = new Set(
    result.positions
      .filter((p) => p.lossUsd.high > 0.5 || exposedNotModelled(result, p.positionId) > 0.5)
      .map((p) => p.positionId),
  );
  const rows = sortedPositions(index).filter((p) => p.st === "active" && !reached.has(p.id));
  const usd = rows.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0);
  const nm = notModelledUsd(result) ?? 0;
  if (rows.length === 0 && nm <= 0) return null;
  return (
    <div className="mt-3 flex flex-wrap justify-between gap-x-4 gap-y-1 text-label text-ink-3" data-testid="untouched">
      {rows.length > 0 ? (
        <span className="tnum">
          {rows.length} position{rows.length === 1 ? " is" : "s are"} not touched by this scenario ({formatUsd(usd)}).
        </span>
      ) : (
        <span />
      )}
      {nm > 0 && <span>dashed = exposed, loss not modelled</span>}
    </div>
  );
}

/* --------------------------------------------------------------- headline */

function fmtLoss(x: number): string {
  return x < 0.5 ? "$0" : `${MINUS}${formatUsd(x)}`;
}

function exposedUsd(index: SnapshotIndex, r: ClientStressResult): number {
  const own = notModelledUsd(r);
  if (own !== null) return own;
  let sum = 0;
  const seen = new Set<string>();
  for (const n of r.notModelled) {
    const node = index.node(n.nodeId);
    if (!node || node.type === "wallet" || seen.has(n.nodeId)) continue;
    if (!node.flags.includes("pooled-estimate") && !/shared|not modelled without|cannot be modelled/i.test(n.reason))
      continue;
    seen.add(n.nodeId);
    if (node.type === "position") {
      const p = index.positionByNode(n.nodeId);
      const loss = r.positions.find((x) => x.positionId === p?.id)?.lossUsd.high ?? 0;
      if (loss <= 0) sum += p?.valueUsd.v ?? 0;
    } else if (node.type === "market" || node.type === "venue") sum += node.usd.v ?? 0;
  }
  return Math.min(sum, index.snapshot.totals.valueUsd.v ?? sum);
}

export function RangeBar({ shown, total }: { shown: LossRange; total: number }) {
  const max = Math.max(shown.high * 1.25, total * 0.02, 1);
  const pc = (x: number) => Math.min(100, Math.max(0, (x / max) * 100));
  const point = Math.abs(shown.high - shown.low) < 0.5;
  return (
    <div className="relative mt-5 h-4" data-testid="range-bar" aria-hidden="true">
      <div className="absolute inset-x-0 top-[7px] h-[2px] rounded-full bg-surface-2" />
      {shown.high > 0 && !point && (
        <div
          className="absolute top-[3px] h-[10px] rounded-[3px] bg-loss/20 ring-1 ring-loss/50 transition-[left,width] duration-200"
          data-mark="bracket"
          style={{ left: `${pc(shown.low)}%`, width: `max(2px, ${pc(shown.high) - pc(shown.low)}%)` }}
        />
      )}
      <div
        className="absolute top-0 h-4 w-[3px] rounded-full bg-loss shadow-[0_0_0_2px_var(--lt-surface-1)] transition-[left] duration-200"
        data-mark="v"
        style={{ left: `calc(${pc(shown.v)}% - 1.5px)` }}
      />
    </div>
  );
}

/** Point form (§3.4.4): one pin on a 0–100% track instead of a range of equal ends. */
function SharePin({ share }: { share: number }) {
  const pc = Math.min(100, Math.max(0, share * 100));
  return (
    <div className="relative mt-5 h-4" data-testid="share-pin" aria-hidden="true">
      <div className="absolute inset-x-0 top-[7px] h-[2px] rounded-full bg-surface-2" />
      <div className="absolute top-[7px] left-0 h-[2px] rounded-full bg-loss/40" style={{ width: `${pc}%` }} />
      <div
        className="absolute top-0 h-4 w-[3px] rounded-full bg-loss shadow-[0_0_0_2px_var(--lt-surface-1)] transition-[left] duration-200"
        style={{ left: `calc(${pc}% - 1.5px)` }}
      />
    </div>
  );
}

function Headline({
  index,
  result,
  kind,
  replayKey,
  updating,
  title,
}: {
  index: SnapshotIndex;
  result: ClientStressResult;
  kind: ResultKind;
  replayKey: string;
  updating: boolean;
  title: string;
}) {
  const t = result.totalLossUsd;
  const reduce = useReducedMotion() ?? false;
  const { value, settled } = useAnimatedRange(t, replayKey, reduce ? 0 : 1100);
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const exposed = exposedUsd(index, result);
  const b = basis(result);
  const [spin, setSpin] = useState(false);
  useEffect(() => {
    if (!updating) {
      setSpin(false);
      return;
    }
    const tm = setTimeout(() => setSpin(true), 300);
    return () => clearTimeout(tm);
  }, [updating]);
  const red = (kind === "point" || kind === "range") && t.v > 0.5;
  const unpriced = sortedPositions(index).filter((p) => p.st === "unpriced");
  return (
    <section className="panel p-5 md:p-6 xl:p-7" data-testid="stress-headline" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-h3 font-semibold text-balance text-ink">{title}</h2>
          <div className="mt-3">
            <Labelled help="stress-loss" className="text-body-sm font-medium text-ink-2">
              Scenario loss
            </Labelled>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {result.approximate && (
            <span
              className="rounded-full bg-warn/12 px-2 py-0.5 text-label font-medium text-warn"
              data-testid="approximate-badge"
            >
              approximate — nearest preset
            </span>
          )}
          {spin && (
            <Loader2 size={12} className="lt-spin text-ink-3" aria-label="Updating" data-testid="stress-updating" />
          )}
        </div>
      </div>
      {kind === "not-modelled" ? (
        <div className="mt-2">
          <div className="text-display font-semibold tracking-[-0.03em] text-ink-2" data-testid="stress-counter">
            Not modelled
          </div>
          <p className="mt-2 max-w-[60ch] text-body text-pretty text-ink-2">
            <span className="text-ink tnum">{formatUsd(exposed)}</span> of your portfolio is exposed to this scenario
            through positions Lookthrough cannot model yet.{" "}
            <HelpTip id="stress-not-modelled" className="align-middle" />
          </p>
        </div>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-5 gap-y-1">
            <div
              className={`lt-headline text-display font-semibold tracking-[-0.035em] tnum ${red ? "text-loss" : "text-ink"}`}
              data-testid="stress-counter"
              data-moving={settled ? undefined : "true"}
            >
              {kind === "bound" ? `$0${THIN}–${THIN}${formatUsd(value.high)}` : fmtLoss(value.v)}
            </div>
            <div className="text-body text-ink-2 tnum" data-testid="stress-share">
              {kind === "bound" ? "up to " : ""}
              {total > 0 ? `${formatPct((kind === "bound" ? t.high : t.v) / total)} of ${formatUsd(total)}` : ""}
              {unpriced.length > 0 && (
                <span className="text-ink-3"> · excludes {unpriced.map((p) => p.label).join(", ")}</span>
              )}
            </div>
          </div>
          {kind === "range" && (
            <p className="mt-1 text-body text-ink-2 tnum" data-testid="stress-range">
              between {formatUsd(t.low)} and {formatUsd(t.high)}
            </p>
          )}
          {kind !== "point" ? (
            <RangeBar shown={value} total={total} />
          ) : (
            total > 0 && <SharePin share={value.v / total} />
          )}
          {kind === "range" && (
            <div className="mt-1.5 flex justify-between gap-4 text-label text-ink-3">
              <span>low: {b.low}</span>
              <span className="text-right">high: {b.high}</span>
            </div>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-body-sm text-ink-2">
            {kind === "point"
              ? "Exact for this scenario: a direct repricing with no modelling assumptions."
              : kind === "bound"
                ? `Expected $0 with ${b.v}; ${formatUsd(t.high)} if ${b.high}.`
                : "Why a range"}
            <HelpTip id={kind === "point" ? "stress-result-kind" : "stress-range"} />
          </p>
          {exposed > 0.5 && (
            <p className="mt-2 text-body-sm font-medium text-warn tnum" data-testid="exposed-not-modelled">
              + {formatUsd(exposed)} exposed but not modelled
            </p>
          )}
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- controls */

function Slider({
  label,
  help,
  value,
  min,
  max,
  step,
  format,
  onChange,
  testId,
  ticks,
}: {
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
  testId: string;
  ticks?: number[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <Labelled help={help} className="text-body-sm font-medium text-ink">
          {label}
        </Labelled>
        <span className="text-body-sm font-medium text-ink tnum">{format(value)}</span>
      </div>
      <input
        type="range"
        className="lt-range w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={format(value)}
        data-testid={testId}
        onChange={(e) => onChange(Number(e.target.value))}
        onKeyDown={(e) => {
          if (
            e.shiftKey &&
            (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "ArrowDown")
          ) {
            e.preventDefault();
            const d = (e.key === "ArrowRight" || e.key === "ArrowUp" ? 10 : -10) * step;
            onChange(Math.min(max, Math.max(min, Math.round((value + d) / step) * step)));
          }
        }}
      />
      {ticks && (
        <div className="relative h-3 text-micro text-ink-3">
          {ticks.map((t) => (
            <span
              key={t}
              className="absolute -translate-x-1/2 tnum"
              style={{ left: `${((t - min) / (max - min)) * 100}%` }}
            >
              {format(t)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Seg<T extends string>({
  label,
  help,
  value,
  options,
  onChange,
  note,
}: {
  label: string;
  help: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  note?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Labelled help={help} className="text-body-sm font-medium text-ink">
        {label}
      </Labelled>
      <fieldset
        aria-label={label}
        className="m-0 flex w-full min-w-0 rounded-sm border border-line-strong bg-surface-2 p-0.5"
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={`h-8 flex-1 rounded-[4px] px-2 text-body-sm font-medium whitespace-nowrap transition-colors duration-75 ${value === o.value ? "bg-surface-1 text-ink shadow-panel" : "text-ink-2 hover:text-ink"}`}
          >
            {o.label}
          </button>
        ))}
      </fieldset>
      {note && <span className="text-label text-ink-3">{note}</span>}
    </div>
  );
}

/** "USDC" twice reads as one slider: add the chain when two shocks share a name. */
function shockName(index: SnapshotIndex, shock: Shock, all: Shock[]): string {
  const name = shortTarget(index, shockTarget(shock));
  const twins = all.filter((x) => shortTarget(index, shockTarget(x)) === name);
  if (twins.length < 2) return name;
  const chain = Number(shockTarget(shock).split(":")[1]);
  return `${name} on ${CHAIN_NAMES[chain as keyof typeof CHAIN_NAMES] ?? `chain ${chain}`}`;
}

function ShockControls({
  shock,
  onChange,
  index,
  all,
}: {
  shock: Shock;
  onChange: (s: Shock) => void;
  index: SnapshotIndex;
  all: Shock[];
}) {
  const name = shockName(index, shock, all);
  if (shock.type === "asset_price") {
    const node = index.node(shock.assetId);
    const resolved =
      node?.flags.includes("fixed-oracle") || node?.flags.includes("nav-oracle")
        ? "frozen (fixed or NAV oracle)"
        : "follows (market oracle)";
    return (
      <div className="flex flex-col gap-4">
        <Slider
          label={`${name} price drop`}
          help="ctl-price-drop"
          value={Math.round(shock.dropPct * 100)}
          min={5}
          max={100}
          step={1}
          format={(v) => `${MINUS}${v}%`}
          onChange={(v) => onChange({ ...shock, dropPct: v / 100 })}
          testId="slider-dropPct"
          ticks={[10, 25, 50, 75]}
        />
        <Seg
          label="Oracle"
          help="ctl-oracle"
          value={String(shock.oracleFollows) as "auto" | "true" | "false"}
          options={[
            { value: "auto", label: "By type" },
            { value: "true", label: "Follows" },
            { value: "false", label: "Frozen" },
          ]}
          onChange={(v) => onChange({ ...shock, oracleFollows: v === "auto" ? "auto" : v === "true" })}
          note={shock.oracleFollows === "auto" ? `By type → ${resolved}` : undefined}
        />
      </div>
    );
  }
  if (shock.type === "asset_default") {
    return (
      <Slider
        label={`${name} trades at`}
        help="ctl-new-price"
        value={Math.round(shock.recovery * 100)}
        min={50}
        max={99}
        step={1}
        format={(v) => `$${(v / 100).toFixed(2)}`}
        onChange={(v) => onChange({ ...shock, recovery: v / 100 })}
        testId="slider-recovery"
      />
    );
  }
  if (shock.type === "venue_failure") {
    return (
      <Slider
        label={`${name}: share lost`}
        help="ctl-loss-pct"
        value={Math.round(shock.lossPct * 100)}
        min={10}
        max={100}
        step={1}
        format={(v) => `${v}%`}
        onChange={(v) => onChange({ ...shock, lossPct: v / 100 })}
        testId="slider-lossPct"
        ticks={[25, 50, 75]}
      />
    );
  }
  return <p className="text-body-sm text-ink-2">{name}: the market loses its whole supply. No controls.</p>;
}

/* ------------------------------------------------------------------ builder */

type Candidate = {
  id: string;
  label: string;
  usd: number;
  family: "collateral" | "stable" | "venue" | "curator" | "oracle";
};

function candidates(index: SnapshotIndex): Candidate[] {
  const denoms = new Set(index.snapshot.positions.map((p) => p.denomAssetId));
  const denomSyms = new Set([...denoms].map((d) => index.node(d)?.symbol?.toUpperCase()).filter(Boolean));
  const out: Candidate[] = [];
  const row = (axis: "collateral" | "venue" | "curator" | "oracle" | "denomination") => index.axis(axis)?.rows ?? [];
  for (const r of row("collateral")) {
    const sym = index.node(r.nodeId)?.symbol?.toUpperCase();
    if (sym && denomSyms.has(sym)) continue;
    out.push({
      id: r.nodeId,
      label: displayName(index.node(r.nodeId), r.nodeId).short,
      usd: r.usd.v ?? 0,
      family: "collateral",
    });
  }
  for (const r of row("denomination"))
    out.push({
      id: r.nodeId,
      label: displayName(index.node(r.nodeId), r.nodeId).short,
      usd: r.usd.v ?? 0,
      family: "stable",
    });
  for (const r of row("venue"))
    out.push({
      id: r.nodeId,
      label: displayName(index.node(r.nodeId), r.nodeId).short,
      usd: r.usd.v ?? 0,
      family: "venue",
    });
  for (const r of row("curator"))
    out.push({
      id: r.nodeId,
      label: displayName(index.node(r.nodeId), r.nodeId).short,
      usd: r.usd.v ?? 0,
      family: "curator",
    });
  for (const r of row("oracle"))
    out.push({
      id: r.nodeId,
      label: displayName(index.node(r.nodeId), r.nodeId).short,
      usd: r.usd.v ?? 0,
      family: "oracle",
    });
  return out;
}

const CAND_GROUPS: { key: Candidate["family"]; title: string }[] = [
  { key: "collateral", title: "Collateral" },
  { key: "stable", title: "Stablecoins you hold" },
  { key: "venue", title: "Venues and protocols" },
  { key: "curator", title: "Curators" },
  { key: "oracle", title: "Oracles" },
];

function shockFor(c: Candidate): Shock {
  if (c.family === "collateral") return { type: "asset_price", assetId: c.id, dropPct: 0.4, oracleFollows: "auto" };
  if (c.family === "stable") return { type: "asset_default", assetId: c.id, recovery: 0.9 };
  if (c.family === "oracle") return { type: "oracle_failure", oracleId: c.id };
  return { type: "venue_failure", nodeId: c.id, lossPct: 1 };
}

function Builder({
  index,
  shocks,
  onChange,
  onClose,
}: {
  index: SnapshotIndex;
  shocks: Shock[];
  onChange: (s: Shock[]) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [picking, setPicking] = useState(shocks.length === 0);
  const total = index.snapshot.totals.valueUsd.v ?? 0;
  const list = useMemo(() => candidates(index), [index]);
  const filtered = list.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="flex flex-col gap-4" data-testid="builder">
      <div className="flex items-center justify-between">
        <Labelled help="stress-builder" className="text-body font-semibold text-ink">
          Build your own
        </Labelled>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Back to suggestions
        </Button>
      </div>
      {shocks.map((s, i) => (
        <div key={`${s.type}:${shockTarget(s)}`} className="rounded-md border border-line p-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-label font-medium text-ink-3">{FAMILY_LABEL[familyOf([s], index)]}</span>
            <button
              type="button"
              aria-label="Remove shock"
              onClick={() => onChange(shocks.filter((_, j) => j !== i))}
              className="flex h-6 w-6 items-center justify-center rounded-sm text-ink-3 hover:bg-surface-2 hover:text-ink"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>
          <ShockControls
            index={index}
            shock={s}
            all={shocks}
            onChange={(n) => onChange(shocks.map((x, j) => (j === i ? n : x)))}
          />
        </div>
      ))}
      {shocks.length >= 2 && (
        <p className="flex items-center gap-1.5 text-body-sm text-ink-2">
          Shocks are combined, not added. <HelpTip id="stress-compose" />
        </p>
      )}
      {picking ? (
        <div className="flex flex-col gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="What breaks?"
            aria-label="Search what breaks"
            className="h-9 rounded-sm border border-line-strong bg-surface-1 px-3 text-body-sm text-ink outline-none placeholder:text-ink-3 focus:border-accent"
          />
          <div className="max-h-80 overflow-y-auto">
            {CAND_GROUPS.map((g) => {
              const items = filtered.filter((c) => c.family === g.key).slice(0, 12);
              if (!items.length) return null;
              return (
                <div key={g.key} className="py-1">
                  <div className="py-1 text-label font-medium text-ink-3">{g.title}</div>
                  {items.map((c) => (
                    <button
                      key={`${g.key}:${c.id}`}
                      type="button"
                      onClick={() => {
                        onChange([...shocks, shockFor(c)].slice(0, 8));
                        setPicking(false);
                        setQ("");
                      }}
                      className="flex w-full items-baseline justify-between gap-3 rounded-sm px-2 py-1.5 text-left text-body-sm hover:bg-surface-2"
                    >
                      <span className="truncate text-ink">{c.label}</span>
                      <span className="shrink-0 text-ink-3 tnum">
                        {formatUsd(c.usd)}
                        {total > 0 ? ` · ${formatPct(c.usd / total)}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        shocks.length < 8 && (
          <Button variant="secondary" size="sm" onClick={() => setPicking(true)} className="self-start">
            <Plus size={14} aria-hidden="true" /> Add another shock
          </Button>
        )
      )}
    </div>
  );
}

/* ----------------------------------------------------------- scenario list */

function ScenarioCards({
  scenarios,
  selected,
  onSelect,
  previews,
}: {
  scenarios: Scenario[];
  selected: string | null;
  onSelect: (id: string) => void;
  previews: Map<string, string>;
}) {
  return (
    <fieldset aria-label="Suggested scenarios" className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
      {scenarios.map((s) => {
        const on = s.id === selected;
        return (
          <button
            key={s.id}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(s.id)}
            data-testid={`preset-${s.id}`}
            className={`relative flex flex-col gap-0.5 overflow-hidden rounded-md border px-4 py-3 text-left transition-colors duration-75 ${on ? "border-line-strong bg-surface-2" : "border-line hover:bg-surface-2"}`}
          >
            {on && <span className="absolute inset-y-0 left-0 w-[3px] bg-accent" aria-hidden="true" />}
            <span className="flex items-baseline justify-between gap-3">
              <span className="text-body font-medium text-ink">{s.title}</span>
              <span className="shrink-0 text-body-sm text-ink-2 tnum">{previews.get(s.id) ?? ""}</span>
            </span>
            <span className="text-body-sm text-pretty text-ink-3">{s.rationale}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

function previewText(r: ClientStressResult | undefined): string {
  if (!r) return "";
  const k = resultKind(r);
  const t = r.totalLossUsd;
  if (k === "not-modelled") return "not modelled";
  if (k === "point") return fmtLoss(t.v);
  if (k === "bound") return `$0–${formatUsd(t.high)}`;
  return `${formatUsd(t.low)}–${formatUsd(t.high)}`;
}

/* ------------------------------------------------------ loss by position */

function LossByPosition({ index, result }: { index: SnapshotIndex; result: ClientStressResult }) {
  const [showUnaffected, setShowUnaffected] = useState(false);
  const rows = sortedPositions(index).filter((p) => p.st === "active");
  const by = new Map(result.positions.map((p) => [p.positionId, p]));
  const affected = rows
    .map((p) => ({ p, s: by.get(p.id) }))
    .filter((x) => x.s && x.s.lossUsd.high > 0.005)
    .sort(
      (a, b) => (b.s?.lossUsd.v ?? 0) - (a.s?.lossUsd.v ?? 0) || (b.s?.lossUsd.high ?? 0) - (a.s?.lossUsd.high ?? 0),
    );
  const nmIds = new Set(
    notModelledItems(result)
      .map((n) => index.positionByNode(n.nodeId)?.id)
      .filter(Boolean),
  );
  const exposedOnly = rows.filter((p) => nmIds.has(p.id) && !affected.some((a) => a.p.id === p.id));
  const unaffected = rows.filter((p) => !affected.some((a) => a.p.id === p.id) && !exposedOnly.includes(p));
  const shock = result.shocks[0];
  const sentence = (rules: string[], posId: string) => {
    const p = index.position(posId);
    const venue = p?.venueId ? displayName(index.node(p.venueId)).short : undefined;
    const asset =
      shock && shock.type !== "oracle_failure" && shock.type !== "venue_failure"
        ? shortTarget(index, shockTarget(shock))
        : undefined;
    const price =
      shock?.type === "asset_default" ? shock.recovery : shock?.type === "asset_price" ? 1 - shock.dropPct : undefined;
    return whySentence(rules as never, {
      asset,
      price: shock?.type === "asset_default" ? price : undefined,
      venue,
      pct: shock?.type === "venue_failure" ? Math.round(shock.lossPct * 100) : undefined,
      markets: result.trace.filter((t) => t.rule === "market_bad_debt").length,
    });
  };
  const sumV = affected.reduce((a, x) => a + (x.s?.lossUsd.v ?? 0), 0);
  return (
    <Panel title="Loss by position" help="stress-positions" flush testId="loss-by-position">
      {affected.length === 0 ? (
        <p className="px-5 pb-4 text-body text-ink-2 xl:px-6">No position loses money in this scenario.</p>
      ) : (
        <ul>
          {affected.map(({ p, s }) => {
            if (!s) return null;
            const range = s.lossUsd.high - s.lossUsd.v > 0.5;
            return (
              <li
                key={p.id}
                className="grid grid-cols-1 gap-x-4 gap-y-1 border-t border-line px-5 py-3 md:grid-cols-[minmax(0,1.2fr)_200px_minmax(0,1.6fr)] xl:px-6"
                data-position={p.id}
              >
                <div className="min-w-0">
                  <Link
                    to={`/positions/${p.id}`}
                    className="block text-body-sm font-medium text-pretty text-ink hover:text-accent"
                  >
                    {p.label}
                  </Link>
                  <span className="block text-label text-pretty text-ink-3">
                    {PROTOCOL_LABELS[p.protocol]} · {CHAIN_NAMES[p.chainId]}{" "}
                    <span className="whitespace-nowrap tnum">
                      · {p.valueUsd.v !== null ? formatUsd(p.valueUsd.v) : "—"}
                    </span>
                  </span>
                </div>
                <div className="flex items-start gap-3 md:justify-end">
                  <div className="min-w-[88px] md:text-right">
                    <div className={`text-body-sm font-medium tnum ${s.lossUsd.v > 0.5 ? "text-loss" : "text-ink"}`}>
                      {s.lossUsd.v > 0.5 ? fmtLoss(s.lossUsd.v) : "$0"}
                    </div>
                    {range && <div className="text-label text-ink-3 tnum">to {formatUsd(s.lossUsd.high)}</div>}
                  </div>
                  <div className="flex w-[104px] items-center gap-2 pt-1 text-label text-ink-2 tnum">
                    <ShareBar share={s.lossShare.v} hatchTo={s.lossShare.high} width={64} tone="loss" />
                    {formatPct(s.lossShare.high)}
                  </div>
                </div>
                <p className="text-body-sm text-pretty text-ink-2 md:pl-2">{sentence(s.rules, p.id)}</p>
              </li>
            );
          })}
        </ul>
      )}
      {exposedOnly.length > 0 && (
        <div className="border-t border-line px-5 py-3 xl:px-6">
          <div className="text-label font-medium text-warn">Exposed, not modelled</div>
          {exposedOnly.map((p) => (
            <div key={p.id} className="mt-1 flex justify-between gap-3 text-body-sm">
              <span className="text-ink-2">{p.label}</span>
              <span className="text-ink tnum">{p.valueUsd.v !== null ? formatUsd(p.valueUsd.v) : "—"} exposed</span>
            </div>
          ))}
        </div>
      )}
      {unaffected.length > 0 && (
        <div className="border-t border-line px-5 py-3 xl:px-6">
          <button
            type="button"
            aria-expanded={showUnaffected}
            onClick={() => setShowUnaffected((s) => !s)}
            className="flex items-center gap-1.5 text-body-sm text-ink-2 hover:text-ink"
            data-testid="unaffected-toggle"
          >
            <ChevronDown
              size={14}
              className={`transition-transform ${showUnaffected ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
            {unaffected.length} position{unaffected.length === 1 ? "" : "s"} unaffected ·{" "}
            <span className="tnum">{formatUsd(unaffected.reduce((a, p) => a + (p.valueUsd.v ?? 0), 0))}</span>
          </button>
          {showUnaffected && (
            <ul className="mt-2 ml-5 flex flex-col gap-1">
              {unaffected.map((p) => (
                <li key={p.id} className="flex justify-between gap-3 text-body-sm">
                  <span className="text-ink-2">{p.label}</span>
                  <span className="text-ink tnum">{p.valueUsd.v !== null ? formatUsd(p.valueUsd.v) : "—"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {affected.length > 0 && (
        <div className="flex justify-between border-t border-line px-5 py-3 text-body-sm font-medium xl:px-6">
          <span className="text-ink-2">Total</span>
          <span className={`tnum ${sumV > 0.5 ? "text-loss" : "text-ink"}`}>{fmtLoss(sumV)}</span>
        </div>
      )}
    </Panel>
  );
}

/* ----------------------------------------------------------- leaves out */

const NOT_MODELLED_RANK: Record<string, number> = { position: 0, market: 1, venue: 2, asset: 3, oracle: 3, wallet: 9 };

/** Position- and market-specific caveats first, venue and asset next, generic wallet-level notes last. */
export function orderNotModelled(
  items: ClientStressResult["notModelled"],
  index: Pick<SnapshotIndex, "node">,
  lossByNode: ReadonlyMap<string, number>,
): ClientStressResult["notModelled"] {
  const rank = (id: string) => NOT_MODELLED_RANK[index.node(id)?.type ?? ""] ?? 5;
  return [...items].sort(
    (a, b) =>
      rank(a.nodeId) - rank(b.nodeId) ||
      (lossByNode.get(b.nodeId) ?? 0) - (lossByNode.get(a.nodeId) ?? 0) ||
      (index.node(b.nodeId)?.usd.v ?? 0) - (index.node(a.nodeId)?.usd.v ?? 0) ||
      a.nodeId.localeCompare(b.nodeId),
  );
}

function LeavesOut({ index, result }: { index: SnapshotIndex; result: ClientStressResult }) {
  const ordered = useMemo(() => {
    const loss = new Map<string, number>();
    for (const s of result.trace) loss.set(s.nodeId, Math.max(loss.get(s.nodeId) ?? 0, s.lossUsd));
    return orderNotModelled(result.notModelled, index, loss);
  }, [result, index]);
  const a = result.assumptions;
  return (
    <Panel title="What this number leaves out" help="stress-not-modelled" testId="not-modelled">
      {ordered.length === 0 ? (
        <p className="text-body-sm text-ink-2">Nothing in this scenario was left out of the model.</p>
      ) : (
        <ul className="flex flex-col gap-2.5 border-l-2 border-warn pl-3">
          {ordered.map((n) => (
            <li key={`${n.nodeId}:${n.reason}`} className="text-body-sm">
              <span className="font-medium text-ink">{displayName(index.node(n.nodeId), n.nodeId).name}</span>
              <span className="text-ink-2"> — {n.reason}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 border-t border-line pt-3 text-label text-ink-3" data-testid="assumptions">
        Computed with liquidation efficiency <span className="tnum">{Math.round(a.liquidationEfficiency * 100)}%</span>,{" "}
        {a.ltvProfile === "at-lltv" ? "every borrower at the limit" : "average borrower health"}.
      </p>
    </Panel>
  );
}

/* ------------------------------------------------------------------- page */

export function StressLab() {
  const index = useSnapshotIndex();
  const presetsQ = usePresetsQuery();
  const { stress, source } = useClients();
  const [params, setParams] = useSearchParams();
  const narrow = useMediaQuery("(max-width: 767px)");
  const wide = useMediaQuery("(min-width: 1280px)");
  const reduce = useReducedMotion() ?? false;
  const scenarios = useMemo(
    () =>
      toScenarios(
        usablePresets(presetsQ.data ?? [], (id) => index.node(id) !== undefined),
        index,
      ),
    [presetsQ.data, index],
  );
  const custom = decodeCustom(params.get("c"));
  const target = params.get("target");
  const [building, setBuilding] = useState(!!custom || !!target);
  const wanted = params.get("scenario") ?? params.get("s") ?? params.get("preset");
  const preset = building ? undefined : (scenarios.find((p) => p.id === wanted) ?? scenarios[0]);
  const [shocks, setShocksState] = useState<Shock[]>([]);
  const [assume, setAssume] = useState<StressAssumptions>(() => ({
    liquidationEfficiency: Number(params.get("eta")) > 0 ? Math.min(1, Math.max(0.5, Number(params.get("eta")))) : 0.9,
    ltvProfile: params.get("ltv") === "at-lltv" ? "at-lltv" : "market-average",
  }));
  const [replay, setReplay] = useState(0);
  const [pathRef, pathW] = useWidth<HTMLDivElement>();
  const [sheet, setSheet] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: knobs and custom shocks are read once per scenario
  useEffect(() => {
    if (building) {
      if (custom) setShocksState(custom);
      else if (target && index.node(target)) {
        const c = candidates(index).find((x) => x.id === target);
        setShocksState(c ? [shockFor(c)] : []);
      } else setShocksState([]);
    } else if (preset) setShocksState(applyKnobs(preset.request.shocks, params.get("k")));
  }, [preset?.id, building]);

  const writeUrl = (next: Shock[], a: StressAssumptions = assume) => {
    const p = new URLSearchParams(params);
    p.delete("preset");
    p.delete("s");
    p.delete("target");
    if (building) {
      p.delete("scenario");
      p.delete("k");
      if (next.length) p.set("c", enc(next));
      else p.delete("c");
    } else if (preset) {
      p.set("scenario", preset.id);
      p.set("k", encodeKnobs(next));
      p.delete("c");
    }
    if (a.liquidationEfficiency !== 0.9) p.set("eta", String(a.liquidationEfficiency));
    else p.delete("eta");
    if (a.ltvProfile !== "market-average") p.set("ltv", a.ltvProfile);
    else p.delete("ltv");
    setParams(p, { replace: true });
  };
  const setShocks = (next: Shock[]) => {
    setShocksState(next);
    writeUrl(next);
  };
  const setAssumptions = (a: StressAssumptions) => {
    setAssume(a);
    writeUrl(shocks, a);
  };

  const request = useMemo<StressRequest | null>(() => {
    if (!shocks.length) return null;
    if (!building && preset && !sameScenario({ shocks }, preset.request)) return null;
    return { snapshotId: index.snapshot.id, shocks, assumptions: assume };
  }, [shocks, assume, building, preset, index.snapshot.id]);
  const debounced = useDebounced(request, 120);
  const q = useStressQuery(debounced);
  const result = q.data && request && sameScenario(q.data, request) ? q.data : undefined;
  const updating = !!result && (q.isPlaceholderData || q.isFetching || debounced !== request);
  const replayKey = `${building ? "custom" : (preset?.id ?? "none")}:${replay}`;

  const previewResults = useQueries({
    queries: scenarios.map((p) => ({
      queryKey: ["stress", source, JSON.stringify({ ...p.request, snapshotId: index.snapshot.id })],
      queryFn: () => stress.run({ ...p.request, snapshotId: index.snapshot.id }),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const previews = new Map(scenarios.map((s, i) => [s.id, previewText(previewResults[i]?.data)]));

  if (presetsQ.isError) return <ErrorScreen error={presetsQ.error} />;

  const family: Family | null = shocks.length ? familyOf(shocks, index) : null;
  const usesAssumptions = family === "collateral-drop" || family === "collateral-break" || family === "oracle-failure";
  const title = building ? (shocks.length ? customTitle(shocks, index) : "Your scenario") : (preset?.title ?? "");
  const select = (id: string) => {
    setBuilding(false);
    const p = new URLSearchParams(params);
    for (const k of ["preset", "s", "k", "c", "target"]) p.delete(k);
    p.set("scenario", id);
    setParams(p, { replace: true });
    setSheet(false);
  };

  const scenarioColumn: ReactNode = (
    <div className="flex flex-col gap-5">
      {building ? (
        <Builder
          index={index}
          shocks={shocks}
          onChange={setShocks}
          onClose={() => {
            setBuilding(false);
            const p = new URLSearchParams(params);
            p.delete("c");
            p.delete("target");
            setParams(p, { replace: true });
          }}
        />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <Labelled help="stress-presets" className="text-body-sm font-medium text-ink-2">
              Suggested for this portfolio
            </Labelled>
            {presetsQ.isPending ? (
              [0, 1, 2].map((i) => <Skeleton key={i} className="h-16 w-full" />)
            ) : scenarios.length === 0 ? (
              <p className="text-body text-ink-2">Nothing to stress yet.</p>
            ) : (
              <ScenarioCards
                scenarios={scenarios}
                selected={preset?.id ?? null}
                onSelect={select}
                previews={previews}
              />
            )}
            <Button
              variant="ghost"
              size="sm"
              className="self-start"
              onClick={() => {
                setBuilding(true);
                setSheet(false);
              }}
              data-testid="build-your-own"
            >
              <Plus size={14} aria-hidden="true" /> Build your own
            </Button>
          </div>
          {preset && shocks.length > 0 && (
            <div className="flex flex-col gap-4 border-t border-line pt-5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-body-sm font-medium text-ink-2">
                  Adjust
                  <HelpTip id={FAMILY_HELP[preset.family]} />
                </span>
                <button
                  type="button"
                  onClick={() => setShocks(preset.request.shocks.map((s) => ({ ...s })))}
                  className="inline-flex items-center gap-1 text-label text-ink-3 hover:text-ink"
                >
                  <RotateCcw size={11} aria-hidden="true" /> Reset
                </button>
              </div>
              {shocks.map((s, i) => (
                <ShockControls
                  key={`${s.type}:${shockTarget(s)}`}
                  index={index}
                  shock={s}
                  all={shocks}
                  onChange={(n) => setShocks(shocks.map((x, j) => (j === i ? n : x)))}
                />
              ))}
            </div>
          )}
        </>
      )}
      {usesAssumptions && (
        <div className="flex flex-col gap-4 border-t border-line pt-5">
          <span className="text-body-sm font-medium text-ink-2">Assumptions</span>
          <Slider
            label="Liquidation efficiency"
            help="ctl-eta"
            value={Math.round(assume.liquidationEfficiency * 100)}
            min={50}
            max={100}
            step={1}
            format={(v) => `${v}%`}
            onChange={(v) => setAssumptions({ ...assume, liquidationEfficiency: v / 100 })}
            testId="slider-eta"
          />
          <Seg
            label="Borrower health"
            help="ctl-ltv-profile"
            value={assume.ltvProfile}
            options={[
              { value: "market-average", label: "Average" },
              { value: "at-lltv", label: "At the limit" },
            ]}
            onChange={(v) => setAssumptions({ ...assume, ltvProfile: v })}
          />
        </div>
      )}
    </div>
  );

  const kind = result ? resultKind(result) : null;
  const failed = sortedPositions(index).filter((p) => p.st === "failed");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Stress"
        help="stress-guide"
        answer="Pick something that could break. See what it would cost you."
      />
      <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[300px_minmax(0,1fr)] xl:grid-cols-12">
        {narrow ? (
          <>
            <button
              type="button"
              onClick={() => setSheet(true)}
              className="panel flex items-center justify-between gap-3 px-4 py-3 text-left"
              data-testid="scenario-picker"
            >
              <span className="min-w-0">
                <span className="block text-label text-ink-3">Scenario</span>
                <span className="block truncate text-body font-medium text-ink">{title || "Choose a scenario"}</span>
              </span>
              <ChevronDown size={16} className="text-ink-3" aria-hidden="true" />
            </button>
            <Sheet open={sheet} onClose={() => setSheet(false)} label="Scenarios" tall>
              <div className="p-4">{scenarioColumn}</div>
            </Sheet>
          </>
        ) : (
          <aside
            className="panel p-5 md:sticky md:top-[calc(var(--lt-banner-h)+var(--lt-header-h)+16px)] xl:col-span-4"
            aria-label="Scenario"
          >
            {scenarioColumn}
          </aside>
        )}
        <div className={`flex min-w-0 flex-col gap-4 xl:col-span-8 ${updating ? "opacity-60 transition-opacity" : ""}`}>
          {failed.length > 0 && (
            <Notice>{failed.map((p) => p.label).join(", ")} could not be read; it is not part of this scenario.</Notice>
          )}
          {q.isError && !result ? (
            <Panel title="This scenario could not be computed">
              <p className="text-body text-ink-2">{q.error instanceof Error ? q.error.message : String(q.error)}</p>
              <Button className="mt-3" onClick={() => (preset ? select(preset.id) : setShocks([]))}>
                Reset scenario
              </Button>
            </Panel>
          ) : !result || !kind ? (
            shocks.length === 0 && building ? (
              <Panel title="Your scenario" help="stress-builder">
                <p className="text-body text-ink-2">Pick what breaks on the left to see what it would cost you.</p>
              </Panel>
            ) : (
              <div className="panel flex flex-col gap-4 p-6" aria-busy="true">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-12 w-64" />
                <Skeleton className="h-3 w-full" />
              </div>
            )
          ) : (
            <>
              <Headline
                index={index}
                result={result}
                kind={kind}
                replayKey={replayKey}
                updating={updating}
                title={title}
              />
              {narrow && building && <div className="panel p-4">{scenarioColumn}</div>}
              {kind !== "not-modelled" && (
                <Panel
                  title="How the loss travels"
                  help="stress-path"
                  aside={
                    !reduce && !narrow ? (
                      <button
                        type="button"
                        onClick={() => setReplay((r) => r + 1)}
                        className="text-label font-medium text-accent hover:underline"
                      >
                        Replay
                      </button>
                    ) : null
                  }
                >
                  {narrow ? (
                    <LossStepper index={index} result={result} />
                  ) : (
                    <div ref={pathRef} className="w-full">
                      {pathW > 0 && (
                        <LossPath
                          index={index}
                          result={result}
                          width={pathW}
                          replayKey={replayKey}
                          compact={!wide}
                          notModelledUsd={notModelledUsd(result)}
                        />
                      )}
                    </div>
                  )}
                  <Untouched index={index} result={result} />
                </Panel>
              )}
              <LossByPosition index={index} result={result} />
              <LeavesOut index={index} result={result} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
