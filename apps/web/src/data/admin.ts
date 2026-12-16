import {
  type AddWalletRequest,
  type AddWalletResponse,
  AddWalletResponseSchema,
  type DiscoveredPosition,
  DiscoveredPositionSchema,
  type HealthResponse,
  HealthResponseSchema,
  type RemoveWalletResponse,
  RemoveWalletResponseSchema,
  type Schedule,
  type WalletsResponse,
  WalletsResponseSchema,
} from "@lookthrough/schema";
import { ContractError, SourceError } from "./types.ts";
import { parseSchedule } from "./validate.ts";

export type StageStatus = "waiting" | "running" | "done" | "failed";
export type DiscoveryStage = {
  id: string;
  label: string;
  status: StageStatus;
  found: number | null;
  error: string | null;
};

/** R-11 job shape; the client reports it as progress while a wallet is being added. */
export type AddWalletProgress = {
  stages: DiscoveryStage[] | null;
  discovered: DiscoveredPosition[];
};

export type AddWalletResult = AddWalletResponse & {
  ignoredDust?: number;
  failedStages?: string[];
  /** the job's last stage list, kept by the client to name failed stages and their reasons */
  stages?: DiscoveryStage[];
};

export type WalletsV2 = Omit<WalletsResponse, "items" | "rpc"> & {
  items: (WalletsResponse["items"][number] & { valueUsd?: number | null })[];
  rpc: (WalletsResponse["rpc"][number] & { envVar?: string })[];
};

/** Server-side actions: health, refresh, wallets (C-21). Static builds answer `demo_mode` for all writes. */
export interface AdminClient {
  readonly live: boolean;
  health(): Promise<(HealthResponse & { wallets?: number }) | null>;
  collect(): Promise<{ snapshotId: string }>;
  wallets(): Promise<WalletsV2>;
  addWallet(
    req: AddWalletRequest,
    opts: { signal?: AbortSignal; onProgress?: (p: AddWalletProgress) => void },
  ): Promise<AddWalletResult>;
  removeWallet(id: string): Promise<RemoveWalletResponse>;
  /** Scheduled refresh (C-33); `not_available` from a server without it. */
  schedule(): Promise<Schedule>;
  setSchedule(everyMinutes: number | null): Promise<Schedule>;
}

const demo = () => new SourceError("demo_mode", "The demo cannot read a real address.");

export class StaticAdminClient implements AdminClient {
  readonly live = false;
  async health() {
    return null;
  }
  async collect(): Promise<{ snapshotId: string }> {
    throw demo();
  }
  async wallets(): Promise<WalletsV2> {
    throw demo();
  }
  async addWallet(): Promise<AddWalletResult> {
    throw demo();
  }
  async removeWallet(): Promise<RemoveWalletResponse> {
    throw demo();
  }
  async schedule(): Promise<Schedule> {
    throw demo();
  }
  async setSchedule(): Promise<Schedule> {
    throw demo();
  }
}

async function request(base: string, path: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new SourceError("network", "The local server did not answer.");
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 404 && /no such route/i.test(err?.message ?? ""))
      throw new SourceError("not_available", `${path} is not available from this server yet.`);
    throw new SourceError(err?.code ?? `http_${res.status}`, err?.message ?? `${path} answered ${res.status}`);
  }
  return { status: res.status, body };
}

function parse<T>(
  what: string,
  schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } },
  x: unknown,
): T {
  const r = schema.safeParse(x);
  if (!r.success) throw new ContractError(what, "unexpected shape");
  return r.data;
}

type Job = {
  status: "running" | "done" | "failed";
  stages?: DiscoveryStage[];
  discovered?: unknown[];
  result?: unknown;
  error?: { code: string; message: string } | null;
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new DOMException("aborted", "AbortError"));
    });
  });

export class HttpAdminClient implements AdminClient {
  readonly live = true;
  constructor(private readonly base = "") {}

  async health() {
    const { body } = await request(this.base, "/api/health");
    const h = parse("Health", HealthResponseSchema, body);
    const wallets = (body as { wallets?: unknown }).wallets;
    return { ...h, ...(typeof wallets === "number" ? { wallets } : {}) };
  }

  async collect() {
    const { body } = await request(this.base, "/api/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const id = (body as { snapshotId?: unknown } | null)?.snapshotId;
    if (typeof id !== "string") throw new ContractError("Collect", "snapshotId missing");
    return { snapshotId: id };
  }

  async wallets(): Promise<WalletsV2> {
    const { body } = await request(this.base, "/api/wallets");
    parse("Wallets", WalletsResponseSchema, body);
    return body as WalletsV2;
  }

  async addWallet(
    req: AddWalletRequest,
    opts: { signal?: AbortSignal; onProgress?: (p: AddWalletProgress) => void },
  ): Promise<AddWalletResult> {
    const { status, body } = await request(this.base, "/api/wallets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
      signal: opts.signal,
    });
    const jobId = (body as { jobId?: unknown } | null)?.jobId;
    if (status !== 202 || typeof jobId !== "string") {
      const r = parse("Add wallet", AddWalletResponseSchema, body);
      return body as AddWalletResult & typeof r;
    }
    for (;;) {
      await sleep(500, opts.signal);
      const { body: jb } = await request(this.base, `/api/wallets/jobs/${encodeURIComponent(jobId)}`, {
        signal: opts.signal,
      });
      const job = jb as Job;
      const discovered = (job.discovered ?? []).flatMap((d) => {
        const r = DiscoveredPositionSchema.safeParse(d);
        return r.success ? [r.data] : [];
      });
      opts.onProgress?.({ stages: job.stages ?? null, discovered });
      if (job.status === "done") {
        parse("Add wallet", AddWalletResponseSchema, job.result);
        return job.result as AddWalletResult;
      }
      if (job.status === "failed") {
        throw new SourceError(job.error?.code ?? "discovery_failed", job.error?.message ?? "Discovery failed.");
      }
    }
  }

  async removeWallet(id: string) {
    const { body } = await request(this.base, `/api/wallets/${encodeURIComponent(id)}`, { method: "DELETE" });
    return parse("Remove wallet", RemoveWalletResponseSchema, body);
  }

  async schedule(): Promise<Schedule> {
    const { body } = await request(this.base, "/api/schedule");
    return parseSchedule(body);
  }

  async setSchedule(everyMinutes: number | null): Promise<Schedule> {
    const { body } = await request(this.base, "/api/schedule", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ everyMinutes }),
    });
    return parseSchedule(body);
  }
}
