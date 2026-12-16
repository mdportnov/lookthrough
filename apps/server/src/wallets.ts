import { randomUUID } from "node:crypto";
import {
  type DiscoverOptions,
  type DiscoveryResult,
  discoverPositions,
  loadRegistry,
  type PositionSpec,
  type StageEvent,
} from "@lookthrough/adapters";
import { maskAddress, sanitizeText } from "@lookthrough/core";
import type {
  Address,
  AddWalletResponse,
  ApiErrorCode,
  DiscoveredPosition,
  RpcSource,
  Snapshot,
  WalletJob,
  WalletJobStage,
  WalletJobStageId,
  WalletSummary,
} from "@lookthrough/schema";
import { WALLET_JOB_STAGES } from "@lookthrough/schema";
import { type Config, parseConfig, saveConfig } from "./config.ts";
import { archiveResults, rpcRequest, rpcSources } from "./rpc.ts";
import type { SnapshotStore } from "./store.ts";

export const JOB_TTL_MS = 10 * 60 * 1000;

const STAGE_LABELS: Record<WalletJobStageId, string> = {
  "aave-v3:1": "Aave v3 · Ethereum",
  "aave-v3:8453": "Aave v3 · Base",
  morpho: "Morpho vaults",
  erc4626: "ERC-4626 vaults",
  erc20: "Token balances",
  snapshot: "Building snapshot",
};

export class WalletError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

export type WalletManagerOptions = {
  /** lookthrough.config.json; written atomically at 0600 on every change */
  configPath: string;
  config: Config;
  store: SnapshotStore;
  env?: Record<string, string | undefined>;
  /** collect with the given config and store the snapshot */
  collect: (cfg: Config) => Promise<Snapshot>;
  /** discovery; defaults to the adapters' discoverPositions over env or public RPC */
  discover?: (opts: Omit<DiscoverOptions, "registry" | "rpc">) => Promise<DiscoveryResult>;
  log?: (line: string) => void;
  now?: () => number;
};

type Job = WalletJob & { createdAt: number };

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

/**
 * Wallets of a live server (C-21, R-11): list, add as a background job with stages, remove. One change runs at a
 * time; collects go through the same queue, so the config and the store never see two writers.
 */
export class WalletManager {
  private cfg: Config;
  private readonly jobs = new Map<string, Job>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly log: (line: string) => void;
  private readonly now: () => number;
  private readonly env: Record<string, string | undefined>;

  constructor(private readonly opts: WalletManagerOptions) {
    this.cfg = opts.config;
    this.log = opts.log ?? ((l) => console.error(l));
    this.now = opts.now ?? Date.now;
    this.env = opts.env ?? process.env;
  }

  get config(): Config {
    return this.cfg;
  }

  count(): number {
    return this.cfg.wallets.length;
  }

  rpc(): RpcSource[] {
    return rpcSources(this.cfg, this.env, archiveResults(this.opts.store.latest()?.sources));
  }

  list(): WalletSummary[] {
    const latest = this.opts.store.latest();
    return this.cfg.wallets.map((w) => {
      const positions = this.cfg.positions.filter((p) => p.wallet === w.id).length;
      return {
        id: w.id,
        label: w.label,
        address: w.address as Address,
        positions,
        valueUsd: walletValue(latest, w.id),
      };
    });
  }

  /** Run `fn` after every queued change; the queue never rejects. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  collect(): Promise<Snapshot> {
    return this.serial(() => this.opts.collect(this.cfg));
  }

  getJob(id: string): WalletJob | null {
    this.prune();
    const job = this.jobs.get(id);
    if (!job) return null;
    const { createdAt: _, ...body } = job;
    return structuredClone(body);
  }

  private prune(): void {
    const cutoff = this.now() - JOB_TTL_MS;
    for (const [id, job] of this.jobs) if (job.createdAt < cutoff) this.jobs.delete(id);
  }

  /** Validate synchronously, then discover → save → collect as a job. Returns the job id. */
  startAdd(address: string, label?: string): string {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw new WalletError("invalid_request", "That is not an EVM address: 0x followed by 40 hex characters.");
    }
    const addr = address.toLowerCase() as Address;
    if (this.cfg.wallets.some((w) => w.address.toLowerCase() === addr)) {
      throw new WalletError("duplicate_wallet", "This address is already added.", 409);
    }
    this.prune();
    const id = randomUUID();
    const job: Job = {
      createdAt: this.now(),
      status: "running",
      stages: WALLET_JOB_STAGES.map(
        (s): WalletJobStage => ({ id: s, label: STAGE_LABELS[s], status: "waiting", found: null, error: null }),
      ),
      discovered: [],
      result: null,
      error: null,
    };
    this.jobs.set(id, job);
    void this.serial(() => this.runAdd(job, addr, label));
    return id;
  }

  /** Same as startAdd, awaited (CLI). */
  async add(address: string, label?: string, onStage?: (s: WalletJobStage) => void): Promise<WalletJob> {
    const id = this.startAdd(address, label);
    const job = this.jobs.get(id) as Job;
    const seen = new Map<string, string>();
    while (job.status === "running") {
      await new Promise((r) => setTimeout(r, 100));
      for (const s of job.stages) {
        if (seen.get(s.id) !== s.status) {
          seen.set(s.id, s.status);
          onStage?.(s);
        }
      }
    }
    for (const s of job.stages) if (seen.get(s.id) !== s.status) onStage?.(s);
    return this.getJob(id) as WalletJob;
  }

  private async runAdd(job: Job, address: Address, label: string | undefined): Promise<void> {
    const stage = (id: WalletJobStageId) => job.stages.find((s) => s.id === id) as WalletJobStage;
    const fail = (code: ApiErrorCode, message: string) => {
      job.status = "failed";
      job.error = { code, message };
    };
    try {
      if (this.cfg.wallets.some((w) => w.address.toLowerCase() === address)) {
        return fail("duplicate_wallet", "This address is already added.");
      }
      const walletId = this.claimWalletId(label);
      this.log(`wallets: discovering positions of ${maskAddress(address)}`);
      const discover =
        this.opts.discover ??
        ((o: Omit<DiscoverOptions, "registry" | "rpc">) =>
          discoverPositions({
            ...o,
            registry: loadRegistry(this.cfg.registryDir),
            rpc: rpcRequest(this.cfg, this.env, true),
          }));
      const result = await discover({
        address,
        walletId,
        takenIds: new Set(this.cfg.positions.map((p) => p.id)),
        log: this.log,
        onStage: (e: StageEvent) => {
          const s = stage(e.id);
          s.status = e.status;
          s.found = e.found;
          s.error = e.error;
          if (e.status === "done") job.discovered.push(...e.discovered);
        },
      });
      if (result.positions.length === 0) {
        const failed = result.failedStages.map((id) => STAGE_LABELS[id]).join(", ");
        return fail(
          "discovery_failed",
          failed
            ? `No positions found, and some sources could not be checked: ${failed}.`
            : `No positions worth $1 or more were found for this address${result.ignoredDust ? ` (${result.ignoredDust} smaller ignored)` : ""}.`,
        );
      }
      const wallet = { id: walletId, label: sanitizeText(label?.trim(), 40) || "Wallet", address };
      const next = parseConfig({
        ...this.cfg.file,
        wallets: [...this.cfg.wallets, wallet],
        positions: [...this.cfg.positions, ...result.positions],
      });
      saveConfig(this.opts.configPath, next.file);
      this.cfg = next;
      this.log(`wallets: added ${maskAddress(address)} with ${result.positions.length} position(s)`);

      const snap = stage("snapshot");
      snap.status = "running";
      let snapshot: Snapshot;
      try {
        snapshot = await this.opts.collect(this.cfg);
      } catch (e) {
        snap.status = "failed";
        snap.error = e instanceof Error ? e.message : String(e);
        return fail("internal", `The wallet was saved, but the snapshot failed: ${snap.error}`);
      }
      snap.status = "done";
      snap.found = snapshot.positions.filter((p) => p.walletId === `wallet:${walletId}`).length;
      const body: AddWalletResponse = {
        wallet: {
          id: walletId,
          label: wallet.label,
          address,
          positions: result.positions.length,
          valueUsd: walletValue(snapshot, walletId),
        },
        discovered: result.discovered as DiscoveredPosition[],
        snapshotId: snapshot.id,
        ignoredDust: result.ignoredDust,
        failedStages: result.failedStages,
      };
      job.result = body;
      job.status = "done";
    } catch (e) {
      this.log(`wallets: add failed: ${e instanceof Error ? e.message : String(e)}`);
      fail("internal", "Adding the wallet failed.");
    }
  }

  private claimWalletId(label: string | undefined): string {
    const base = slug(label ?? "") || "wallet";
    const taken = new Set(this.cfg.wallets.map((w) => w.id));
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`;
    return id;
  }

  /** Persist the scheduled-refresh setting in the config (spec §5.1). */
  setSchedule(everyMinutes: number | null): Promise<void> {
    return this.serial(async () => {
      const next = parseConfig({ ...this.cfg.file, schedule: { everyMinutes } });
      saveConfig(this.opts.configPath, next.file);
      this.cfg = next;
    });
  }

  /** Remove a wallet and its positions; collect again unless none remain. */
  remove(id: string): Promise<{ snapshotId: string | null }> {
    return this.serial(async () => {
      const wallet = this.cfg.wallets.find((w) => w.id === id);
      if (!wallet) throw new WalletError("not_found", `Wallet "${id}" not found.`, 404);
      const next = parseConfig({
        ...this.cfg.file,
        wallets: this.cfg.wallets.filter((w) => w.id !== id),
        positions: this.cfg.positions.filter((p: PositionSpec) => p.wallet !== id),
      });
      saveConfig(this.opts.configPath, next.file);
      this.cfg = next;
      this.log(`wallets: removed ${maskAddress(wallet.address)}`);
      if (next.positions.length === 0) return { snapshotId: null };
      const s = await this.opts.collect(this.cfg);
      return { snapshotId: s.id };
    });
  }
}

/** Sum of the wallet's known position values; null without a snapshot or when none is known. */
function walletValue(snapshot: Snapshot | null, walletId: string): number | null {
  if (!snapshot) return null;
  const mine = snapshot.positions.filter((p) => p.walletId === `wallet:${walletId}`);
  const known = mine.map((p) => p.valueUsd.v).filter((v): v is number => v !== null);
  if (known.length === 0) return null;
  return known.reduce((a, b) => a + b, 0);
}
