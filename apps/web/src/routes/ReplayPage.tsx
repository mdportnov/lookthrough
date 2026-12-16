import type { ReplayDataset } from "@lookthrough/schema";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { SeverityGlyph } from "../components/Severity.tsx";
import { Chip, Notice, PageHeader, Panel, Skeleton } from "../components/ui.tsx";
import { useReplayQuery, useReplaysQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { HelpTip } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatPct, formatUsd } from "../lib/format.ts";
import { longDate, shortDate } from "../viz/TimeChart.tsx";
import { lossText } from "./Overview.tsx";

const ms = (iso: string) => new Date(iso).getTime();

function Unavailable({ error }: { error: unknown }) {
  const code = error instanceof SourceError ? error.code : null;
  return code === "not_available" ? (
    <p className="text-body text-ink-2" data-testid="replay-unavailable">
      Incident replays are not available from this server yet. Update Lookthrough and restart <code>serve</code>.
    </p>
  ) : code === "not_found" ? (
    <p className="text-body text-ink-2">No such replay.</p>
  ) : (
    <Notice tone="warn">Could not load: {error instanceof Error ? error.message : String(error)}</Notice>
  );
}

function ReplayList() {
  const q = useReplaysQuery();
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Replay"
        help="replay-guide"
        answer="What Lookthrough would have shown a depositor during a real incident."
      />
      <Panel title="Incidents" help="replay" testId="replay-list">
        {q.isPending ? (
          <Skeleton className="h-20 w-full" />
        ) : q.isError ? (
          <Unavailable error={q.error} />
        ) : (
          <ul>
            {q.data.items.map((r) => (
              <li key={r.id} className="border-t border-line py-3 first:border-t-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  {r.ready ? (
                    <Link to={`/replay/${r.id}`} className="text-body font-medium text-ink hover:text-accent">
                      {r.title}
                    </Link>
                  ) : (
                    <span className="text-body font-medium text-ink-2">{r.title}</span>
                  )}
                  <span className="flex gap-2">
                    {r.synthetic && <Chip tone="warn">Synthetic</Chip>}
                    {!r.ready && <Chip>Not recorded yet</Chip>}
                  </span>
                </div>
                <p className="text-body-sm text-ink-3">
                  {r.vaults.map((v) => v.label).join(" · ")} · {r.chains.map((c) => CHAIN_NAMES[c] ?? c).join(", ")} ·{" "}
                  {shortDate(ms(r.window.from))} – {shortDate(ms(r.window.to))}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

type Marker = { t: number; kind: "flag" | "event" | "loss"; label: string };

function Scrubber({
  frames,
  at,
  setAt,
  markers,
}: {
  frames: { t: string }[];
  at: number;
  setAt: (i: number) => void;
  markers: Marker[];
}) {
  const t0 = ms(frames[0]?.t ?? "");
  const t1 = ms(frames.at(-1)?.t ?? "");
  const span = Math.max(1, t1 - t0);
  const x = (t: number) => `${Math.min(100, Math.max(0, ((t - t0) / span) * 100))}%`;
  const onKey = (e: KeyboardEvent) => {
    const next =
      e.key === "ArrowLeft"
        ? at - 1
        : e.key === "ArrowRight"
          ? at + 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? frames.length - 1
              : null;
    if (next === null) return;
    e.preventDefault();
    setAt(Math.min(frames.length - 1, Math.max(0, next)));
  };
  const cur = frames[at];
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-line-strong text-ink-2 hover:text-ink disabled:opacity-40"
        onClick={() => setAt(at - 1)}
        disabled={at === 0}
        aria-label="Previous frame"
      >
        <ChevronLeft size={16} />
      </button>
      <div className="min-w-0 flex-1 px-2">
        <div
          role="slider"
          tabIndex={0}
          aria-label="Frame"
          aria-valuemin={0}
          aria-valuemax={frames.length - 1}
          aria-valuenow={at}
          aria-valuetext={cur ? longDate(ms(cur.t)) : ""}
          onKeyDown={onKey}
          className="relative h-12 outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          data-testid="scrubber"
        >
          <div className="absolute inset-x-0 top-5 h-px bg-line-strong" />
          {frames.map((f, i) => (
            <button
              key={f.t}
              type="button"
              tabIndex={-1}
              onClick={() => setAt(i)}
              className={`absolute top-[14px] h-3 w-3 -translate-x-1/2 rounded-full border-2 ${i === at ? "border-accent bg-accent" : "border-line-strong bg-surface-1 hover:border-ink-2"}`}
              style={{ left: x(ms(f.t)) }}
              aria-label={longDate(ms(f.t))}
            />
          ))}
          {markers.map((m) => (
            <span
              key={`${m.kind}-${m.t}-${m.label}`}
              className={`absolute top-0 -translate-x-1/2 text-[11px] leading-none ${m.kind === "flag" ? "text-accent" : m.kind === "loss" ? "text-loss" : "text-ink-2"}`}
              style={{ left: x(m.t) }}
              title={m.label}
              data-testid={`marker-${m.kind}`}
            >
              {m.kind === "flag" ? "▲" : m.kind === "loss" ? "✕" : "●"}
            </span>
          ))}
          <div className="absolute inset-x-0 top-8 flex justify-between text-label text-ink-3">
            <span>{shortDate(t0)}</span>
            <span className="font-medium text-ink" data-testid="scrubber-time">
              {cur ? longDate(ms(cur.t)) : ""}
            </span>
            <span>{shortDate(t1)}</span>
          </div>
        </div>
      </div>
      <button
        type="button"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-line-strong text-ink-2 hover:text-ink disabled:opacity-40"
        onClick={() => setAt(at + 1)}
        disabled={at === frames.length - 1}
        aria-label="Next frame"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function ReplayView({ data }: { data: ReplayDataset }) {
  const [params, setParams] = useSearchParams();
  const { manifest, rules, events, result } = data;
  const vaultKey = manifest.vaults.some((v) => v.key === params.get("vault"))
    ? (params.get("vault") as string)
    : (manifest.vaults[0]?.key ?? "");
  const vault = manifest.vaults.find((v) => v.key === vaultKey);
  const frames = useMemo(() => (result?.frames ?? []).filter((f) => f.vault === vaultKey), [result, vaultKey]);
  const tParam = params.get("t");
  const found = tParam ? frames.findIndex((f) => f.t === tParam || String(frames.indexOf(f)) === tParam) : -1;
  const at = Math.max(found, 0);
  const set = (k: string, v: string | null) =>
    setParams(
      (q) => {
        const n = new URLSearchParams(q);
        if (v === null) n.delete(k);
        else n.set(k, v);
        return n;
      },
      { replace: true },
    );
  const setAt = (i: number) => set("t", frames[i]?.t ?? null);
  const frame = frames[at];
  const flags = (result?.firstFlags ?? []).filter((f) => f.vault === vaultKey);
  const flag1 = flags.filter((f) => f.origin === "phase-1").sort((a, b) => a.t.localeCompare(b.t))[0];
  const flagAll = [...flags].sort((a, b) => a.t.localeCompare(b.t))[0];
  const vEvents = events.filter((e) => !e.vault || e.vault === vaultKey);
  const announce = vEvents.find((e) => e.kind === "announcement" || e.kind === "public-warning");
  const outcome = (result?.outcome ?? []).find((o) => o.vault === vaultKey);
  const markers: Marker[] = [
    ...(flagAll ? [{ t: ms(flagAll.t), kind: "flag" as const, label: `First flag: ${flagAll.code}` }] : []),
    ...vEvents.map((e) => ({
      t: ms(e.t),
      kind: (e.kind === "loss-realised" ? "loss" : "event") as Marker["kind"],
      label: e.title,
    })),
    ...(outcome ? [{ t: ms(outcome.t), kind: "loss" as const, label: "Loss realised" }] : []),
  ];
  const ruleOf = (code: string) => rules.rules.find((r) => r.code === code);
  const listed = new Set(rules.rules.map((r) => r.code));
  const signals = frame
    ? [...frame.signals].sort(
        (a, b) =>
          (a.category === "risk" ? 0 : 1) - (b.category === "risk" ? 0 : 1) || (b.severity ?? 0) - (a.severity ?? 0),
      )
    : [];
  const pos = frame?.position;
  const stress = frame?.stress ?? null;
  const kind = stress?.resultKind ?? null;
  return (
    <div className="flex flex-col gap-4">
      <Link to="/replay" className="text-body-sm text-ink-2 hover:text-accent">
        ← Replay
      </Link>
      <PageHeader
        title={manifest.title}
        help="replay-guide"
        answer={`What a depositor in this vault would have seen, every ${manifest.cadenceHours} hours.`}
        actions={manifest.synthetic ? <Chip tone="warn">Synthetic example</Chip> : undefined}
      />
      {manifest.vaults.length > 1 && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Vault">
          {manifest.vaults.map((v) => (
            <button
              key={v.key}
              type="button"
              role="tab"
              aria-selected={v.key === vaultKey}
              onClick={() => setParams({ vault: v.key }, { replace: true })}
              className={`h-8 rounded-sm px-3 text-body-sm font-medium ${v.key === vaultKey ? "bg-accent-soft text-accent" : "text-ink-2 hover:text-ink"}`}
            >
              {v.label} · {CHAIN_NAMES[v.chainId] ?? v.chainId}
            </button>
          ))}
        </div>
      )}
      <p className="flex items-center gap-1.5 text-body-sm text-ink-2" data-testid="rules-commit">
        Rules were fixed on {rules.frozenAt} in commit <code>{manifest.rulesCommit ?? "—"}</code>, before the data was
        collected.
        <HelpTip id="replay-rules" />
      </p>
      {vault && <p className="text-body-sm text-ink-3">{vault.case}</p>}
      {!result || frames.length === 0 ? (
        <Panel title="Timeline" help="replay-timeline">
          <p className="text-body text-ink-2">This dataset is not recorded yet.</p>
        </Panel>
      ) : (
        <>
          <Panel title="Timeline" help="replay-timeline" testId="replay-timeline">
            <Scrubber frames={frames} at={at} setAt={setAt} markers={markers} />
            <p className="mt-3 text-body-sm text-pretty text-ink-2" data-testid="first-flag-line">
              First flag (phase-1 rules): {flag1 ? longDate(ms(flag1.t)) : "none"}
              {flagAll && flagAll !== flag1 ? ` · First flag (all rules): ${longDate(ms(flagAll.t))}` : ""}
              {announce
                ? ` · ${announce.kind === "announcement" ? "Public announcement" : "Public warning"}: ${longDate(ms(announce.t))}`
                : ""}
              {outcome ? ` · Loss realised: ${longDate(ms(outcome.t))} (${formatPct(outcome.lossShare.v)})` : ""}
            </p>
          </Panel>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
            <Panel
              title="What Lookthrough showed at this moment"
              help="replay-frame"
              testId="replay-frame"
              className="lg:col-span-8"
            >
              {signals.length === 0 ? (
                <p className="text-body text-ink-2">No signals in this frame.</p>
              ) : (
                <ul>
                  {signals.map((s) => {
                    const r = ruleOf(s.code);
                    return (
                      <li
                        key={`${s.code}-${s.nodeId}`}
                        className="flex items-start gap-3 border-t border-line py-2 first:border-t-0"
                      >
                        <span className="mt-[5px] w-3 shrink-0">
                          <SeverityGlyph
                            sev={s.severity ?? 0}
                            tone={s.category === "coverage" ? "coverage" : undefined}
                          />
                        </span>
                        <span className="min-w-0 flex-1 text-body text-pretty text-ink">
                          {s.title}
                          {listed.has(s.code) && r && (
                            <span className="ml-2 text-label text-ink-3">
                              {r.origin === "phase-2" ? "rule added after this incident was known" : "phase-1 rule"}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
            <Panel
              title={`Your ${formatUsd(rules.depositor.depositUsd)}`}
              help="replay-depositor"
              testId="replay-depositor"
              className="lg:col-span-4"
            >
              <dl className="flex flex-col gap-2 text-body-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-2">Value</dt>
                  <dd className="text-ink tnum" data-testid="depositor-value">
                    {frame && frame.totals.valueUsd.v !== null ? formatUsd(frame?.totals.valueUsd.v) : "—"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-2">Share price</dt>
                  <dd className="text-ink tnum">{pos?.sharePrice?.v != null ? pos.sharePrice.v.toFixed(4) : "—"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-ink-2">Withdrawable now</dt>
                  <dd className="text-ink tnum">
                    {frame && frame.totals.withdrawableNowUsd.v !== null
                      ? formatUsd(frame?.totals.withdrawableNowUsd.v)
                      : "—"}
                  </dd>
                </div>
              </dl>
            </Panel>
          </div>
          <Panel title="Scenario run with the pre-registered rules" help="replay-scenario" testId="replay-scenario">
            <p className="text-body-sm text-ink-3">
              {rules.scenario.family} −{Math.round(rules.scenario.shock.dropPct * 100)}% (
              {rules.scenario.origin === "phase-1" ? "pre-registered" : "added after this incident was known"})
            </p>
            {stress && kind ? (
              <p className="mt-1 text-h3 font-semibold text-ink tnum" data-testid="replay-loss">
                {lossText(stress.totalLossUsd.low, stress.totalLossUsd.v, stress.totalLossUsd.high, kind)}
                <span className="ml-2 text-body font-normal text-ink-2">in this frame</span>
              </p>
            ) : (
              <p className="mt-1 text-body text-ink-2">No collateral in this frame qualifies for the scenario.</p>
            )}
          </Panel>
        </>
      )}
      <Panel title="What it would have missed" help="replay-misses" testId="replay-misses">
        {(result?.misses ?? []).length === 0 ? (
          <p className="text-body text-ink-2">Nothing listed yet: the run fills this in.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {(result?.misses ?? []).map((m) => (
              <li key={m.text} className="text-body text-pretty">
                <span className="text-ink">{m.text}</span>
                <span className="block text-body-sm text-ink-3">{m.why}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Rules" help="replay-rules" testId="replay-rules">
        <ul className="flex flex-col gap-2">
          {rules.rules.map((r) => (
            <li key={r.code} className="text-body-sm text-pretty">
              <code className="text-ink">{r.code}</code>{" "}
              <span className={r.origin === "phase-2" ? "text-warn" : "text-ink-3"}>
                {r.origin === "phase-2" ? "added after this incident was known" : "phase-1"}
              </span>
              <span className="block text-ink-2">{r.condition}</span>
            </li>
          ))}
        </ul>
      </Panel>
      <p className="text-body-sm text-ink-3" data-testid="replay-sources">
        Sources: {manifest.sources.length} recorded source{manifest.sources.length === 1 ? "" : "s"} · dataset licence
        CC BY 4.0 · Rebuild: <code>pnpm replay:check {manifest.id}</code>
      </p>
    </div>
  );
}

export function ReplayPage() {
  const { id } = useParams();
  const q = useReplayQuery(id);
  if (!id) return <ReplayList />;
  if (q.isPending) return <Skeleton className="h-64 w-full" />;
  if (q.isError)
    return (
      <Panel title="Replay" help="replay">
        <Unavailable error={q.error} />
      </Panel>
    );
  return <ReplayView data={q.data} />;
}
