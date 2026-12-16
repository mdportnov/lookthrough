import type { Snapshot, SourceHealth } from "@lookthrough/schema";
import { AlertTriangle, ChevronRight, CircleDot, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Popover } from "../components/Popover.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { Button } from "../components/ui.tsx";
import { useClients } from "../data/index.ts";
import { useCollect, useHealthQuery, useWalletsQuery } from "../data/queries.ts";
import { HelpTip } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatBlock, formatDateTime, formatPct, relativeTime } from "../lib/format.ts";
import { coverage } from "../lib/portfolio.ts";
import { buildIndex } from "../lib/snapshot-index.ts";
import { useMediaQuery } from "../lib/theme.ts";

export type DataState = "fresh" | "stale" | "partial" | "collecting" | "offline" | "demo" | "loading" | "empty";

type RpcRow = { chainId: number; source: "env" | "public"; host: string; envVar?: string };

function useNow(ms = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function dataState(
  snapshot: Snapshot | null,
  opts: { collecting: boolean; offline: boolean; now: Date; wallets?: number | null },
): DataState {
  if (opts.collecting) return "collecting";
  if (opts.offline) return "offline";
  if (!snapshot) return opts.wallets === 0 ? "empty" : "loading";
  if (snapshot.synthetic) return "demo";
  if (snapshot.sources.some((s) => !s.ok)) return "partial";
  const age = opts.now.getTime() - new Date(snapshot.asOf).getTime();
  return age >= 3_600_000 ? "stale" : "fresh";
}

const ADAPTERS: [RegExp, string][] = [
  [/^aave/i, "Aave v3"],
  [/morpho/i, "Morpho"],
  [/^erc-4626/i, "ERC-4626 vaults"],
  [/^erc-20/i, "Token balances"],
  [/price/i, "Prices"],
  [/fixture/i, "Demo fixtures"],
];

function adapterOf(s: SourceHealth & { adapter?: string }): string {
  if (s.adapter) {
    const map: Record<string, string> = {
      "aave-v3": "Aave v3",
      morpho: "Morpho",
      erc4626: "ERC-4626 vaults",
      erc20: "Token balances",
      prices: "Prices",
    };
    return map[s.adapter] ?? s.adapter;
  }
  return ADAPTERS.find(([re]) => re.test(s.label))?.[1] ?? "Other";
}

function sourceLabel(s: SourceHealth): string {
  return s.label.replace(/^ERC-(4626|20)\s+/i, "");
}

function Chip({
  state,
  snapshot,
  failed,
  compact,
}: {
  state: DataState;
  snapshot: Snapshot | null;
  failed: number;
  compact: boolean;
}) {
  const now = useNow();
  const age = snapshot ? relativeTime(snapshot.asOf, now) : "";
  const text = {
    fresh: `Updated ${age}`,
    stale: `Updated ${age}`,
    partial: `${failed} of ${snapshot?.sources.length ?? 0} sources failed · ${age}`,
    collecting: "Refreshing…",
    offline: "Server not reachable",
    demo: "Demo data",
    loading: "Loading…",
    empty: "No wallet yet",
  }[state];
  const color = {
    fresh: "text-ink-2",
    stale: "text-warn",
    partial: "text-warn",
    collecting: "text-accent",
    offline: "text-loss",
    demo: "text-ink-3",
    loading: "text-ink-3",
    empty: "text-ink-3",
  }[state];
  const glyph =
    state === "fresh" ? (
      <span className="h-1.5 w-1.5 rounded-full bg-ok" />
    ) : state === "stale" ? (
      <CircleDot size={12} strokeWidth={2} />
    ) : state === "partial" ? (
      <AlertTriangle size={12} strokeWidth={2} />
    ) : state === "collecting" || state === "loading" ? (
      <Loader2 size={12} strokeWidth={2} className="lt-spin" />
    ) : state === "offline" ? (
      <WifiOff size={12} strokeWidth={2} />
    ) : null;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${color}`} data-state={state}>
      {glyph && (
        <span className="flex h-3 w-3 items-center justify-center" aria-hidden="true">
          {glyph}
        </span>
      )}
      <span className={compact ? "sr-only" : ""}>{text}</span>
    </span>
  );
}

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-t border-line px-4 py-3">
      <div className="mb-2 flex items-center justify-between text-label font-medium text-ink-3">
        <span>{title}</span>
        {aside}
      </div>
      {children}
    </div>
  );
}

function SourceGroups({ snapshot }: { snapshot: Snapshot }) {
  const groups = new Map<string, SourceHealth[]>();
  for (const s of snapshot.sources) groups.set(adapterOf(s), [...(groups.get(adapterOf(s)) ?? []), s]);
  const [open, setOpen] = useState<Set<string>>(
    () => new Set([...groups].filter(([, l]) => l.some((s) => !s.ok)).map(([k]) => k)),
  );
  return (
    <ul className="flex flex-col">
      {[...groups].map(([name, list]) => {
        const bad = list.filter((s) => !s.ok);
        const isOpen = open.has(name);
        return (
          <li key={name}>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() =>
                setOpen((o) => {
                  const n = new Set(o);
                  if (n.has(name)) n.delete(name);
                  else n.add(name);
                  return n;
                })
              }
              className="flex w-full items-center gap-2 rounded-sm py-1.5 text-left text-body-sm hover:text-ink"
            >
              <ChevronRight
                size={13}
                strokeWidth={1.75}
                className={`text-ink-3 transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`}
                aria-hidden="true"
              />
              <span className="text-ink">{name}</span>
              <span className="text-ink-3 tnum">({list.length})</span>
              <span className={`ml-auto text-label ${bad.length ? "text-warn" : "text-ok"}`}>
                {bad.length ? `${bad.length} failed` : "ok"}
              </span>
            </button>
            {isOpen && (
              <ul className="mb-1 ml-5 flex flex-col gap-1 border-l border-line pl-3">
                {list.map((s) => (
                  <li key={s.id} className="text-body-sm">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.ok ? "bg-ok" : "bg-warn"}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 truncate text-ink-2" title={s.label}>
                        {sourceLabel(s)}
                      </span>
                      <span className="ml-auto shrink-0 text-label text-ink-3">
                        {s.ok ? (s.fetchedAt ? relativeTime(s.fetchedAt) : "ok") : "failed"}
                      </span>
                    </div>
                    {!s.ok && s.error && <p className="mt-0.5 ml-3.5 text-label text-warn">{s.error}</p>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function HealthBody({ snapshot, state }: { snapshot: Snapshot | null; state: DataState }) {
  const { admin } = useClients();
  const collect = useCollect();
  const wallets = useWalletsQuery();
  const rpc: RpcRow[] =
    (snapshot as (Snapshot & { rpc?: RpcRow[] }) | null)?.rpc ?? (wallets.data?.rpc as RpcRow[] | undefined) ?? [];
  const health = useHealthQuery();
  const walletCount = health.data?.wallets ?? wallets.data?.items.length ?? null;
  const cov = snapshot ? coverage(buildIndex(snapshot)) : null;
  const okCount = snapshot ? snapshot.sources.filter((s) => s.ok).length : 0;
  return (
    <div className="flex flex-col" data-testid="data-health">
      <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-3">
        <div>
          <div className="flex items-center gap-1.5">
            <h2 className="text-body font-semibold text-ink">Data health</h2>
            <HelpTip id="data-health" />
          </div>
          {snapshot && (
            <p className="mt-1 text-body-sm text-ink-2">
              Snapshot <span className="tnum">{formatDateTime(snapshot.asOf)}</span> · {relativeTime(snapshot.asOf)}
            </p>
          )}
        </div>
      </div>
      {state === "offline" && (
        <div className="border-t border-line px-4 py-3 text-body-sm text-loss">
          The local server did not answer. The last good snapshot stays on screen.
        </div>
      )}
      {snapshot && (
        <Section title="Chains" aside={<HelpTip id="privacy-rpc" />}>
          <ul className="flex flex-col gap-1.5">
            {Object.entries(snapshot.blocks).map(([chain, block]) => {
              const r = rpc.find((x) => String(x.chainId) === chain);
              return (
                <li key={chain} className="grid grid-cols-[72px_1fr] items-baseline gap-x-3 text-body-sm">
                  <span className="text-ink">{CHAIN_NAMES[Number(chain)] ?? chain}</span>
                  <span className="min-w-0 text-ink-2">
                    block <span className="mono-data text-ink">{formatBlock(block)}</span>
                    {r && (
                      <span className={r.source === "public" ? "text-warn" : "text-ink-3"}>
                        {" "}
                        · {r.source === "env" ? "your RPC" : `public RPC · ${r.host}`}
                        {r.source === "public" && (
                          <AlertTriangle size={11} className="ml-1 inline" aria-label="public provider" />
                        )}
                      </span>
                    )}
                    {r?.source === "public" && r.envVar && (
                      <span className="block text-label text-ink-3">
                        Set <code>{r.envVar}</code> to use your own.
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {rpc.some((r) => r.source === "public") && (
            <p className="mt-2 text-label text-warn">
              A public RPC sees your address.{" "}
              <Link to="/wallets" className="underline">
                How to keep it private →
              </Link>
            </p>
          )}
        </Section>
      )}
      {admin.live && !snapshot?.synthetic && walletCount !== null && (
        <Section
          title="Wallets"
          aside={
            <Link to="/wallets" className="text-accent hover:underline">
              {walletCount === 0 ? "Add one" : "Manage"}
            </Link>
          }
        >
          <p className="text-body-sm text-ink-2 tnum" data-testid="health-wallets">
            {walletCount === 0
              ? "No wallet is configured yet."
              : `${walletCount} wallet${walletCount === 1 ? "" : "s"} read on every refresh.`}
          </p>
        </Section>
      )}
      {snapshot && (
        <Section
          title="Sources"
          aside={
            <span className="inline-flex items-center gap-1.5 tnum">
              {`${okCount} of ${snapshot.sources.length} OK`}
              <HelpTip id="provenance" />
            </span>
          }
        >
          <SourceGroups snapshot={snapshot} />
        </Section>
      )}
      {cov && (
        <Section title="Look-through coverage" aside={<HelpTip id="coverage" />}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-body-sm" data-testid="coverage-detail">
            <dt className="text-ink-2">Mapped to collateral or held</dt>
            <dd className="text-ink tnum">{formatPct(cov.mappedShare)}</dd>
            <dt className="text-ink-2">In vaults not mapped</dt>
            <dd className="text-ink tnum">{formatPct(cov.unmappedShare)}</dd>
            <dt className="text-ink-2">Unknown backing</dt>
            <dd className="text-ink tnum">{formatPct(cov.unknownBackingShare)}</dd>
            <dt className="text-ink-2">Pro-rata estimate (shared pools)</dt>
            <dd className="text-ink tnum">{formatPct(cov.estimatedShare)}</dd>
          </dl>
        </Section>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
        {snapshot?.synthetic || !admin.live ? (
          <span className="text-body-sm text-ink-3">Demo data does not refresh.</span>
        ) : (
          <>
            <Button
              variant="primary"
              size="sm"
              disabled={collect.isPending || walletCount === 0}
              onClick={() => collect.mutate()}
              data-testid="refresh-now"
            >
              <RefreshCw
                size={13}
                strokeWidth={1.75}
                className={collect.isPending ? "lt-spin" : ""}
                aria-hidden="true"
              />
              {collect.isPending ? "Refreshing…" : "Refresh now"}
            </Button>
            <span className="text-label text-ink-3">Auto-refresh: off</span>
          </>
        )}
      </div>
      {collect.isError && (
        <p className="border-t border-line px-4 py-2 text-body-sm text-warn">
          Refresh failed: {collect.error instanceof Error ? collect.error.message : String(collect.error)}
        </p>
      )}
    </div>
  );
}

/** One chip, one line (§3.1); click opens the Data health popover (bottom sheet under 768). */
export function DataStatus({
  snapshot,
  offline,
  compact,
}: {
  snapshot: Snapshot | null;
  offline: boolean;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const collect = useCollect();
  const health = useHealthQuery();
  const now = useNow();
  const narrow = useMediaQuery("(max-width: 767px)");
  const state = dataState(snapshot, {
    collecting: collect.isPending,
    offline,
    now,
    wallets: health.data?.wallets ?? null,
  });
  const failed = snapshot?.sources.filter((s) => !s.ok).length ?? 0;
  const label = state === "demo" ? "Demo data" : state === "offline" ? "Server not reachable" : `Data status: ${state}`;
  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={compact ? label : undefined}
        data-testid="data-status"
        className={`flex h-8 items-center rounded-full text-body-sm transition-colors duration-75 hover:bg-surface-2 ${compact ? "w-8 justify-center" : "border border-line px-3"}`}
      >
        <Chip state={state} snapshot={snapshot} failed={failed} compact={compact} />
      </button>
      {narrow ? (
        <Sheet open={open} onClose={() => setOpen(false)} label="Data health" returnFocus={ref}>
          <HealthBody snapshot={snapshot} state={state} />
        </Sheet>
      ) : (
        <Popover
          open={open}
          anchor={ref}
          onClose={() => setOpen(false)}
          width={380}
          align="end"
          label="Data health"
          testId="data-health-popover"
        >
          <HealthBody snapshot={snapshot} state={state} />
        </Popover>
      )}
    </>
  );
}

export function RefreshButton({ iconOnly }: { iconOnly: boolean }) {
  const collect = useCollect();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => collect.mutate()}
      disabled={collect.isPending}
      aria-label="Refresh snapshot"
      className={iconOnly ? "w-8 px-0" : ""}
      data-testid="refresh"
    >
      <RefreshCw size={14} strokeWidth={1.75} className={collect.isPending ? "lt-spin" : ""} aria-hidden="true" />
      {!iconOnly && "Refresh"}
    </Button>
  );
}
