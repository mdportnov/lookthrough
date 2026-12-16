import type { AddWalletRequest, DiscoveredPosition } from "@lookthrough/schema";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ClipboardPaste, Loader2, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Command, CopyButton } from "../components/States.tsx";
import { Button, Notice, PageHeader, Panel, Skeleton } from "../components/ui.tsx";
import type { AddWalletProgress, AddWalletResult, DiscoveryStage, WalletsV2 } from "../data/admin.ts";
import { useClients } from "../data/index.ts";
import { useSnapshotQuery, useWalletsQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { HelpTip } from "../help/HelpTip.tsx";
import { CHAIN_NAMES, formatUsd, relativeTime, shortAddress } from "../lib/format.ts";
import { PROTOCOL_LABELS } from "../lib/snapshot-index.ts";

const REPO_URL: string | undefined = import.meta.env.VITE_REPO_URL || undefined;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const RPC_VAR: Record<number, string> = { 1: "LOOKTHROUGH_RPC_1", 8453: "LOOKTHROUGH_RPC_8453" };

export function mask(address: string): string {
  return shortAddress(address);
}

export function validateAddress(raw: string): { value: string; error: string | null } {
  const value = raw.trim();
  if (!value) return { value, error: null };
  if (/\.eth$|^[a-z0-9-]+\.[a-z]+$/i.test(value))
    return { value, error: "ENS names are not supported yet. Paste the 0x address." };
  if (!ADDRESS_RE.test(value))
    return { value, error: "That is not an EVM address. It should be 0x followed by 40 hex characters." };
  return { value, error: null };
}

/* ------------------------------------------------------------------ demo */

function DemoExplainer() {
  return (
    <div className="mx-auto flex w-full max-w-[560px] flex-col gap-5 py-4" data-testid="demo-explainer">
      <div>
        <h1 className="text-h1 font-semibold text-ink">This is the demo</h1>
        <p className="mt-3 text-body text-pretty text-ink-2">
          You are looking at a fictional $100,000 portfolio. The demo runs entirely in your browser and cannot read a
          real address, by design: Lookthrough has no hosted service, so your address never reaches us.
        </p>
      </div>
      <div className="panel flex flex-col gap-3 p-5">
        <p className="text-body font-medium text-ink">
          To look through your own wallet, run it locally (about 5 minutes):
        </p>
        {REPO_URL ? (
          <Command>{`git clone ${REPO_URL} && cd lookthrough`}</Command>
        ) : (
          <p className="text-body-sm text-ink-2">Get the repository first; the README explains where it lives.</p>
        )}
        <Command>pnpm install</Command>
        <Command>pnpm dev</Command>
        <p className="text-body-sm text-ink-2">
          Then open <code>http://localhost:5173</code> and paste your address.
        </p>
        <p className="text-body-sm text-ink-3">
          Optional: set <code>LOOKTHROUGH_RPC_1</code> and <code>LOOKTHROUGH_RPC_8453</code> to your own RPC URLs so
          that no public provider sees the address.
        </p>
      </div>
      <p className="text-body-sm text-ink-3">Requirements: Node 22, pnpm. No keys, no accounts, no telemetry.</p>
      <div>
        <Link to="/" className="text-body-sm font-medium text-accent hover:underline">
          Back to the demo →
        </Link>
      </div>
    </div>
  );
}

/* --------------------------------------------------------- who sees it */

export function WhoSees({ rpc, heading = "Who will see this address" }: { rpc: WalletsV2["rpc"]; heading?: string }) {
  const pub = rpc.filter((r) => r.source === "public");
  return (
    <div className="flex flex-col gap-2" data-testid="who-sees">
      <div className="flex items-center gap-1.5 text-body-sm font-medium text-ink">
        {heading}
        <HelpTip id="privacy-rpc" />
      </div>
      <ul className="flex flex-col rounded-sm border border-line">
        {rpc.map((r) => (
          <li
            key={r.chainId}
            className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-line px-3 py-2 text-body-sm last:border-b-0 sm:grid-cols-[88px_minmax(0,1fr)_auto] ${r.source === "public" ? "bg-warn/6" : ""}`}
          >
            <span className="text-ink">{CHAIN_NAMES[r.chainId] ?? r.chainId}</span>
            <span
              className="col-span-2 row-start-2 min-w-0 truncate text-ink-2 sm:col-span-1 sm:row-start-auto"
              title={r.host}
            >
              {r.source === "env" ? "your RPC" : "public RPC"} · <span className="mono-data">{r.host}</span>
            </span>
            {r.source === "env" && r.publicHost ? (
              <span className="flex items-center gap-1 whitespace-nowrap text-warn" data-testid="rpc-public-host">
                <AlertTriangle size={13} aria-hidden="true" /> public endpoint (set by you)
              </span>
            ) : r.source === "env" ? (
              <span className="flex items-center gap-1 whitespace-nowrap text-ok">
                <Check size={13} aria-hidden="true" /> private to your provider
              </span>
            ) : (
              <span className="flex items-center gap-1 whitespace-nowrap text-warn">
                <AlertTriangle size={13} aria-hidden="true" /> public provider
              </span>
            )}
          </li>
        ))}
        <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 text-body-sm sm:grid-cols-[88px_minmax(0,1fr)_auto]">
          <span className="text-ink">Morpho API</span>
          <span className="col-span-2 row-start-2 mono-data min-w-0 truncate text-ink-2 sm:col-span-1 sm:row-start-auto">
            api.morpho.org
          </span>
          <span className="text-ink-3">always</span>
        </li>
      </ul>
      {pub.length > 0 ? (
        <Notice tone="warn">
          <strong className="font-semibold">A public RPC will see this address.</strong>{" "}
          {pub.map((r) => CHAIN_NAMES[r.chainId] ?? r.chainId).join(" and ")} {pub.length === 1 ? "is" : "are"} read
          through{" "}
          {pub.map((r, i) => (
            <span key={r.chainId}>
              {i > 0 && ", "}
              <code className="whitespace-nowrap">{r.host}</code>
            </span>
          ))}{" "}
          because{" "}
          {pub.map((r, i) => (
            <span key={r.chainId}>
              {i > 0 && " and "}
              <code className="whitespace-nowrap">
                {r.envVar ?? RPC_VAR[r.chainId] ?? `LOOKTHROUGH_RPC_${r.chainId}`}
              </code>
            </span>
          ))}{" "}
          {pub.length === 1 ? "is" : "are"} not set. The provider can log the address together with your IP. To keep it
          private, set your own RPC URL in the environment and restart the server.
        </Notice>
      ) : rpc.length > 0 ? (
        <p className="text-body-sm text-ink-3">
          All reads go through RPC endpoints you configured. Vault positions are looked up through Morpho's public API,
          which receives the address.
        </p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------- RPC setup */

export function RpcSetup({ rpc }: { rpc: WalletsV2["rpc"] }) {
  if (rpc.length === 0) return null;
  return (
    <Panel title="RPC endpoints" help="rpc-setup" testId="rpc-setup">
      <p className="text-body-sm text-pretty text-ink-2">
        Set the variable in the environment of the server, then restart it. Keys are never entered in the app and never
        stored by it.
      </p>
      <ul className="mt-3 flex flex-col gap-4">
        {rpc.map((r) => {
          const v = r.envVar ?? RPC_VAR[r.chainId] ?? `LOOKTHROUGH_RPC_${r.chainId}`;
          return (
            <li key={r.chainId} className="flex flex-col gap-1.5" data-testid="rpc-row">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-body-sm">
                <span className="font-medium text-ink">
                  {CHAIN_NAMES[r.chainId] ?? r.chainId} · <code>{v}</code>
                </span>
                <span className="text-ink-3">
                  {r.source === "env" ? (r.publicHost ? "set, public endpoint" : "set") : "not set, public fallback"}
                  {" · "}
                  {r.archive === true
                    ? "archive: yes, realised yield works before you have history"
                    : r.archive === false
                      ? "archive: no"
                      : "archive: not checked yet"}
                </span>
              </div>
              <Command>{`export ${v}="https://…"`}</Command>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

/* ------------------------------------------------------------- wallets */

export function WalletsPage() {
  const { admin } = useClients();
  if (!admin.live) return <DemoExplainer />;
  return <WalletsLive />;
}

function WalletsLive() {
  const wallets = useWalletsQuery();
  const snap = useSnapshotQuery();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { admin } = useClients();
  const [confirm, setConfirm] = useState<WalletsV2["items"][number] | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => admin.removeWallet(id),
    onSuccess: (r) => {
      setConfirm(null);
      void qc.invalidateQueries();
      if (r.snapshotId === null) navigate("/wallets/add");
    },
  });
  const notSupported =
    wallets.error instanceof SourceError && (wallets.error.code === "not_found" || wallets.error.code === "http_404");
  const snapshotWallets = snap.data?.wallets ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Wallets"
        help="wallets-guide"
        answer="The addresses Lookthrough reads. It never asks for keys and cannot move funds."
        actions={
          <Link
            to="/wallets/add"
            className="inline-flex h-9 items-center rounded-sm bg-accent px-3.5 text-body-sm font-medium text-on-accent hover:opacity-90"
          >
            Add a wallet
          </Link>
        }
      />
      {wallets.isLoading ? (
        <div className="panel flex flex-col gap-3 p-5">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-5 w-56" />
        </div>
      ) : notSupported || wallets.isError || !wallets.data ? (
        <Panel title="Configured wallets" help="wallet-scope" testId="wallets-fallback">
          <Notice tone="info" className="mb-4">
            {snap.data?.synthetic
              ? "This server runs the demo: its one wallet is fictional and cannot be changed."
              : notSupported || !wallets.isError
                ? "This server does not manage wallets from the app yet. They are read from lookthrough.config.json."
                : `Wallets could not be loaded: ${wallets.error instanceof Error ? wallets.error.message : "unknown error"}`}
          </Notice>
          <ul className="flex flex-col">
            {snapshotWallets.map((w) => (
              <li key={w.address} className="flex items-center gap-3 border-t border-line py-3 first:border-t-0">
                <span className="text-body font-medium text-ink">{w.label}</span>
                <span className="mono-data text-body-sm text-ink-2">{mask(w.address)}</span>
                <CopyButton text={w.address} label="Copy address" />
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <>
          <Panel title="Wallets" help="wallet-scope" flush testId="wallets-table">
            <table className="hidden w-full text-body-sm md:table">
              <thead>
                <tr className="border-y border-line text-left text-label text-ink-3">
                  <th className="h-9 pl-5 font-medium xl:pl-6">Label</th>
                  <th className="font-medium">Address</th>
                  <th className="pr-4 text-right font-medium">Positions</th>
                  <th className="pr-4 text-right font-medium">Value</th>
                  <th className="pr-4 font-medium">Last refreshed</th>
                  <th className="pr-5 xl:pr-6">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {wallets.data.items.map((w) => (
                  <tr key={w.id} className="h-12 border-b border-line last:border-b-0">
                    <td className="pl-5 font-medium text-ink xl:pl-6">{w.label}</td>
                    <td>
                      <span className="inline-flex items-center gap-1">
                        <span className="mono-data text-ink-2">{mask(w.address)}</span>
                        <CopyButton text={w.address} label="Copy address" />
                      </span>
                    </td>
                    <td className="pr-4 text-right text-ink tnum">{w.positions}</td>
                    <td className="pr-4 text-right text-ink tnum">
                      {w.valueUsd != null ? formatUsd(w.valueUsd) : "—"}
                    </td>
                    <td className="pr-4 text-ink-2">{snap.data ? relativeTime(snap.data.asOf) : "—"}</td>
                    <td className="pr-5 text-right xl:pr-6">
                      <Button variant="ghost" size="sm" onClick={() => setConfirm(w)} aria-label={`Remove ${w.label}`}>
                        <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" /> Remove
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="md:hidden">
              {wallets.data.items.map((w) => (
                <li key={w.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-ink">{w.label}</div>
                    <div className="mono-data text-body-sm text-ink-3">
                      {mask(w.address)} · {w.positions} positions
                    </div>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(w)} aria-label={`Remove ${w.label}`}>
                    <Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Who sees your addresses" help="privacy-rpc">
            <WhoSees rpc={wallets.data.rpc} heading="Reads go through" />
          </Panel>
          <RpcSetup rpc={wallets.data.rpc} />
        </>
      )}
      {confirm && (
        <ConfirmRemove
          label={confirm.label}
          pending={remove.isPending}
          error={remove.error}
          onCancel={() => setConfirm(null)}
          onConfirm={() => remove.mutate(confirm.id)}
        />
      )}
    </div>
  );
}

function ConfirmRemove({
  label,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  label: string;
  pending: boolean;
  error: unknown;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onCancel}
      aria-labelledby="remove-title"
      className="m-auto w-[min(440px,calc(100vw-32px))] rounded-md border border-line-strong bg-surface-3 p-0 text-ink shadow-pop backdrop:bg-black/40"
    >
      <div className="p-5">
        <h2 id="remove-title" className="text-h3 font-semibold">
          Remove {label}?
        </h2>
        <p className="mt-2 text-body text-ink-2">
          Its positions leave the next snapshot. Past snapshots keep their data. Nothing happens on-chain.
        </p>
        {error instanceof Error && <p className="mt-2 text-body-sm text-warn">{error.message}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={onConfirm} disabled={pending} className="bg-loss">
            {pending ? "Removing…" : "Remove"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

/* ----------------------------------------------------------- add wallet */

type Phase =
  | { kind: "form" }
  | { kind: "running"; address: string; started: number }
  | { kind: "done"; address: string; result: AddWalletResult }
  | { kind: "error"; address: string; code: string; message: string; stages: DiscoveryStage[] | null };

const DEFAULT_STAGES: DiscoveryStage[] = [
  { id: "aave-v3:1", label: "Aave v3 · Ethereum", status: "waiting", found: null, error: null },
  { id: "aave-v3:8453", label: "Aave v3 · Base", status: "waiting", found: null, error: null },
  { id: "morpho", label: "Morpho vaults", status: "waiting", found: null, error: null },
  { id: "erc4626", label: "ERC-4626 vaults", status: "waiting", found: null, error: null },
  { id: "erc20", label: "Token balances", status: "waiting", found: null, error: null },
  { id: "snapshot", label: "Building snapshot", status: "waiting", found: null, error: null },
];

export function AddWalletPage() {
  const { admin } = useClients();
  if (!admin.live) return <DemoExplainer />;
  return <AddWalletFlow />;
}

function Column({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-[560px] flex-col gap-6 py-2 md:py-6">{children}</div>;
}

function AddWalletFlow() {
  const { admin } = useClients();
  const wallets = useWalletsQuery();
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>({ kind: "form" });
  const [progress, setProgress] = useState<AddWalletProgress | null>(null);
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [touched, setTouched] = useState(false);
  const [fieldError, setFieldError] = useState<ReactNode>(null);
  const [stopped, setStopped] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const v = validateAddress(address);
  const rpc = wallets.data?.rpc ?? [];
  const anyPublic = rpc.some((r) => r.source === "public");
  const valid = v.value !== "" && v.error === null;

  const start = async (req: AddWalletRequest) => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setProgress(null);
    setStopped(false);
    setPhase({ kind: "running", address: req.address, started: Date.now() });
    const seen: { last: AddWalletProgress | null } = { last: null };
    try {
      const result = await admin.addWallet(req, {
        signal: ctrl.signal,
        onProgress: (p) => {
          seen.last = p;
          setProgress(p);
        },
      });
      await qc.invalidateQueries();
      setPhase({ kind: "done", address: req.address, result: { ...result, stages: seen.last?.stages ?? undefined } });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") {
        // the server keeps going: a found wallet is saved when its job ends; Stop only stops watching
        setStopped(true);
        setPhase({ kind: "form" });
        void qc.invalidateQueries({ queryKey: ["wallets"] });
        return;
      }
      const code = e instanceof SourceError ? e.code : "unknown";
      const message = e instanceof Error ? e.message : String(e);
      if (code === "duplicate_wallet") {
        setFieldError(duplicateNote(req.address));
        setPhase({ kind: "form" });
        return;
      }
      if (code === "invalid_request") {
        setFieldError("That is not an EVM address. It should be 0x followed by 40 hex characters.");
        setPhase({ kind: "form" });
        return;
      }
      if (code === "internal") void qc.invalidateQueries();
      setPhase({ kind: "error", address: req.address, code, message, stages: seen.last?.stages ?? null });
    }
  };

  const duplicateNote = (addr: string): ReactNode => {
    const existing = wallets.data?.items.find((w) => w.address.toLowerCase() === addr.toLowerCase());
    return (
      <>
        This address is already added{existing ? ` as "${existing.label}"` : ""}.{" "}
        <Link to="/wallets" className="underline">
          Open wallets
        </Link>
      </>
    );
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!valid) return;
    // known duplicates are caught here; the server's 409 stays the authority for anything the list has not seen yet
    if (wallets.data?.items.some((w) => w.address.toLowerCase() === v.value.toLowerCase())) {
      setFieldError(duplicateNote(v.value));
      return;
    }
    setFieldError(null);
    void start({
      address: v.value.toLowerCase() as AddWalletRequest["address"],
      ...(label.trim() ? { label: label.trim() } : {}),
    });
  };

  if (phase.kind === "running") {
    return (
      <Column>
        <Discovery
          address={phase.address}
          started={phase.started}
          progress={progress}
          onStop={() => abort.current?.abort()}
        />
      </Column>
    );
  }
  if (phase.kind === "done") {
    return (
      <Column>
        <Result
          address={phase.address}
          result={phase.result}
          onAnother={() => {
            setAddress("");
            setLabel("");
            setTouched(false);
            setPhase({ kind: "form" });
          }}
        />
      </Column>
    );
  }
  if (phase.kind === "error") {
    const network = phase.code === "network" || phase.code.startsWith("http_5");
    // C-26: `internal` = discovery worked and the wallet is saved, only the snapshot failed
    const saved = phase.code === "internal";
    const failedStages = (phase.stages ?? []).filter((st) => st.status === "failed");
    return (
      <Column>
        <div
          className="panel flex flex-col gap-3 p-5"
          role="alert"
          data-testid="discovery-error"
          data-code={phase.code}
        >
          <h1 className="text-h3 font-semibold text-ink">
            {network
              ? "The local server did not answer."
              : saved
                ? "The wallet was added, but the snapshot failed."
                : phase.code === "discovery_failed"
                  ? `Nothing found for ${mask(phase.address)}.`
                  : "Could not read the chains."}
          </h1>
          <p className="text-body text-pretty text-ink-2">
            {network ? (
              <>
                Is <code>lookthrough serve</code> running?
              </>
            ) : saved ? (
              <>{phase.message} It will be collected again on the next refresh.</>
            ) : (
              <>{phase.message} Nothing was saved.</>
            )}
          </p>
          {failedStages.map((st) => (
            <p key={st.id} className="text-body-sm text-warn">
              {st.label} could not be checked{st.error ? ` (${st.error})` : ""}.
            </p>
          ))}
          {phase.code === "discovery_failed" && (
            <div className="border-t border-line pt-3">
              <Checked />
            </div>
          )}
          <div className="flex gap-2">
            {saved ? (
              <Link
                to="/wallets"
                className="inline-flex h-9 items-center rounded-sm bg-accent px-3.5 text-body-sm font-medium text-on-accent hover:opacity-90"
              >
                Open wallets
              </Link>
            ) : (
              <Button
                variant="primary"
                onClick={() => void start({ address: phase.address as AddWalletRequest["address"] })}
              >
                Retry
              </Button>
            )}
            <Button onClick={() => setPhase({ kind: "form" })}>
              {phase.code === "discovery_failed" ? "Try another address" : "Back"}
            </Button>
          </div>
        </div>
      </Column>
    );
  }

  const shownError = fieldError ?? (touched || address.length >= 42 ? v.error : null);
  return (
    <Column>
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-h1 font-semibold text-ink">Add a wallet</h1>
          <HelpTip id="wallet-add" />
        </div>
        <p className="mt-2 text-body text-ink-2">
          Lookthrough reads positions for an address. It never asks for keys and cannot move funds.
        </p>
      </div>
      {stopped && (
        <Notice tone="info" testId="stopped-note">
          Stopped watching. The server finishes the search in the background: if it finds positions, the wallet appears
          under <Link to="/wallets">Wallets</Link> in a minute.
        </Notice>
      )}
      <form onSubmit={submit} className="flex flex-col gap-5" data-testid="add-wallet-form" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="wallet-address" className="text-body-sm font-medium text-ink">
            Address
          </label>
          <div
            className={`flex h-11 items-center rounded-sm border bg-surface-1 pr-1 pl-3 focus-within:ring-2 focus-within:ring-accent/40 ${shownError ? "border-warn" : "border-line-strong"}`}
          >
            <input
              id="wallet-address"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                setFieldError(null);
              }}
              onBlur={() => {
                setTouched(true);
                setAddress((a) => a.trim().toLowerCase());
              }}
              placeholder="0x…"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
              aria-invalid={!!shownError}
              aria-describedby={shownError ? "wallet-address-error" : undefined}
              className="mono-data min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-3"
              data-testid="wallet-address"
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void navigator.clipboard
                  ?.readText()
                  .then((t) => setAddress(t.trim()))
                  .catch(() => undefined);
              }}
            >
              <ClipboardPaste size={14} strokeWidth={1.5} aria-hidden="true" /> Paste
            </Button>
          </div>
          {shownError && (
            <p id="wallet-address-error" className="text-body-sm text-warn" data-testid="wallet-address-error">
              {shownError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="wallet-label" className="text-body-sm font-medium text-ink">
            Label <span className="font-normal text-ink-3">(optional)</span>
          </label>
          <input
            id="wallet-label"
            value={label}
            maxLength={40}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Main wallet"
            className="h-11 rounded-sm border border-line-strong bg-surface-1 px-3 text-body text-ink outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-accent/40"
          />
        </div>
        {wallets.isLoading ? <Skeleton className="h-24 w-full" /> : rpc.length > 0 && <WhoSees rpc={rpc} />}
        <div>
          <Button type="submit" variant="primary" size="lg" disabled={!valid} data-testid="find-positions">
            {anyPublic ? "Find positions using public RPC" : "Find positions"}
          </Button>
        </div>
      </form>
    </Column>
  );
}

function useElapsed(started: number): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - started) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function StageRow({ s }: { s: DiscoveryStage }) {
  return (
    <li
      className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3 py-1.5 text-body"
      data-stage={s.id}
      data-status={s.status}
    >
      <span className="flex h-5 w-5 items-center justify-center" aria-hidden="true">
        {s.status === "done" ? (
          <Check size={15} className="text-ok" />
        ) : s.status === "running" ? (
          <Loader2 size={13} className="lt-spin text-accent" />
        ) : s.status === "failed" ? (
          <AlertTriangle size={14} className="text-warn" />
        ) : (
          <span className="h-1 w-1 rounded-full bg-ink-3" />
        )}
      </span>
      <span className={s.status === "waiting" ? "text-ink-3" : "text-ink"}>{s.label}</span>
      <span className="text-body-sm text-ink-3 tnum">
        {s.status === "done" ? (
          s.found ? (
            `${s.found} position${s.found === 1 ? "" : "s"}`
          ) : (
            "none"
          )
        ) : s.status === "running" ? (
          "checking…"
        ) : s.status === "failed" ? (
          <span className="text-warn">could not check{s.error ? ` — ${s.error}` : ""}</span>
        ) : (
          "waiting"
        )}
      </span>
    </li>
  );
}

function FoundList({ items }: { items: DiscoveredPosition[] }) {
  const total = items.reduce((a, d) => a + (d.valueUsd ?? 0), 0);
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="text-label font-medium text-ink-3">Found so far</div>
      <ul>
        {items.map((d) => (
          <li key={d.id} className="lt-fade-in grid grid-cols-[minmax(0,1fr)_auto_auto] gap-4 py-1 text-body-sm">
            <span className="truncate text-ink">{d.label}</span>
            <span className="text-ink-3">{CHAIN_NAMES[d.chainId]}</span>
            <span className="w-20 text-right text-ink tnum">{d.valueUsd != null ? formatUsd(d.valueUsd) : "—"}</span>
          </li>
        ))}
      </ul>
      <div className="flex justify-between border-t border-line pt-2 text-body-sm">
        <span className="text-ink-2">Total</span>
        <span className="font-medium text-ink tnum" data-moving="">
          {formatUsd(total)}
        </span>
      </div>
    </div>
  );
}

function Discovery({
  address,
  started,
  progress,
  onStop,
}: {
  address: string;
  started: number;
  progress: AddWalletProgress | null;
  onStop: () => void;
}) {
  const elapsed = useElapsed(started);
  const stages = progress?.stages ?? null;
  return (
    <div className="flex flex-col gap-5" data-testid="discovery" aria-live="polite">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-h2 font-semibold text-ink">
          Looking through <span className="mono-data">{mask(address)}</span>
        </h1>
        <span className="text-body-sm text-ink-3 tnum">{elapsed}</span>
      </div>
      <div className="panel p-5">
        {stages ? (
          <ul>
            {stages.map((s) => (
              <StageRow key={s.id} s={s} />
            ))}
          </ul>
        ) : (
          <>
            <ul className="opacity-80">
              {DEFAULT_STAGES.map((s) => (
                <StageRow key={s.id} s={{ ...s, status: "running" }} />
              ))}
            </ul>
            <p className="mt-3 text-body-sm text-ink-2">Reading both chains. This usually takes 10–40 seconds.</p>
          </>
        )}
        {progress && progress.discovered.length > 0 && (
          <div className="mt-4 border-t border-line pt-4">
            <FoundList items={progress.discovered} />
          </div>
        )}
      </div>
      <div>
        <Button onClick={onStop}>
          <X size={14} aria-hidden="true" /> Stop
        </Button>
      </div>
    </div>
  );
}

function Checked() {
  return (
    <div className="flex flex-col gap-3 text-body-sm">
      <div>
        <div className="font-medium text-ink">What was checked</div>
        <p className="mt-0.5 text-ink-2">
          Aave v3 (all reserves, 2 chains) · Morpho vaults V1/V2 · ERC-4626 vaults and tokens listed in the registry.
        </p>
      </div>
      <div>
        <div className="font-medium text-ink">What was not</div>
        <p className="mt-0.5 text-ink-2">
          Positions in protocols Lookthrough has no adapter for are not found. You can add a position by hand in{" "}
          <code>lookthrough.config.json</code>.
        </p>
      </div>
    </div>
  );
}

function Result({ address, result, onAnother }: { address: string; result: AddWalletResult; onAnother: () => void }) {
  const navigate = useNavigate();
  const [showDust, setShowDust] = useState(false);
  const rows = useMemo(
    () => [...result.discovered].sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0)),
    [result.discovered],
  );
  const priced = rows.filter((d) => (d.valueUsd ?? 0) >= 1 || d.valueUsd === null);
  const dust = rows.filter((d) => d.valueUsd !== null && d.valueUsd < 1);
  // C-26: dust under $1 is counted by the server (`ignoredDust`) and not listed
  const ignored = Math.max(result.ignoredDust ?? 0, dust.length);
  const total = result.wallet.valueUsd ?? rows.reduce((a, d) => a + (d.valueUsd ?? 0), 0);
  const stageOf = (id: string) => result.stages?.find((st) => st.id === id);
  if (rows.length === 0) {
    return (
      <div className="flex flex-col gap-5" data-testid="discovery-result">
        <h1 className="text-h2 font-semibold text-ink">
          Nothing found for <span className="mono-data">{mask(address)}</span>.
        </h1>
        <p className="text-body text-ink-2">The wallet was added. It will be re-checked on every refresh.</p>
        <div className="panel p-5">
          <Checked />
        </div>
        <div>
          <Button variant="primary" onClick={onAnother}>
            Try another address
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-5" data-testid="discovery-result">
      <h1 className="text-h2 font-semibold text-balance text-ink">
        Found {priced.length} position{priced.length === 1 ? "" : "s"} worth{" "}
        <span className="tnum">{formatUsd(total)}</span>
      </h1>
      <div className="panel p-5">
        <ul>
          {(showDust ? [...priced, ...dust] : priced).map((d) => (
            <li
              key={d.id}
              className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-4 border-b border-line py-2 text-body-sm last:border-b-0"
            >
              <span className="truncate font-medium text-ink">{d.label}</span>
              <span className="text-ink-3">
                {PROTOCOL_LABELS[d.protocol]} · {CHAIN_NAMES[d.chainId]}
              </span>
              <span className="w-20 text-right text-ink tnum">
                {d.valueUsd != null ? formatUsd(d.valueUsd) : "no price"}
              </span>
            </li>
          ))}
        </ul>
        {ignored > 0 && (
          <p className="mt-2 text-body-sm text-ink-3" data-testid="ignored-dust">
            {ignored} balance{ignored === 1 ? "" : "s"} under $1 {ignored === 1 ? "was" : "were"} ignored.
            {dust.length > 0 && (
              <>
                {" "}
                <button type="button" onClick={() => setShowDust((s) => !s)} className="text-accent hover:underline">
                  {showDust ? "hide" : "show"}
                </button>
              </>
            )}
          </p>
        )}
        {(result.failedStages ?? []).map((id) => {
          const st = stageOf(id);
          return (
            <Notice key={id} className="mt-3" testId="failed-stage">
              {st?.label ?? id} could not be checked{st?.error ? ` (${st.error})` : ""}. Refresh later to retry.
            </Notice>
          );
        })}
        <div className="mt-4 border-t border-line pt-4">
          <Checked />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button variant="primary" size="lg" onClick={() => navigate("/")} data-testid="open-overview">
          Open overview
        </Button>
        <button type="button" className="text-body-sm font-medium text-accent hover:underline" onClick={onAnother}>
          Add another wallet
        </button>
      </div>
    </div>
  );
}
