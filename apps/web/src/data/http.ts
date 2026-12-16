import {
  API_ROUTES,
  type BreakEvenRequest,
  type BreakEvenResult,
  type Snapshot,
  type StressPreset,
  type StressRequest,
} from "@lookthrough/schema";
import { type ClientStressResult, type SnapshotClient, SourceError, type StressClient } from "./types.ts";
import { parseBreakEven, parsePresets, parseSnapshot, parseStressResult } from "./validate.ts";

async function call(base: string, path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch (e) {
    throw new SourceError("network", `Cannot reach the Lookthrough API at ${base || "this origin"}: ${String(e)}`);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    if (res.status === 404 && /no such route/i.test(err?.message ?? ""))
      throw new SourceError("not_available", `${path} is not available from this server yet.`);
    throw new SourceError(err?.code ?? `http_${res.status}`, err?.message ?? `${path} answered ${res.status}`);
  }
  return body;
}

export class HttpSnapshotClient implements SnapshotClient {
  constructor(private readonly base = "") {}

  async latest(): Promise<Snapshot> {
    // A live server without a snapshot yet (first run) answers /api/snapshot with 404; ask health first so a
    // fresh install does not log a failed request on every screen.
    const health = (await call(this.base, "/api/health").catch(() => null)) as {
      mode?: string;
      lastSnapshotAt?: string | null;
    } | null;
    if (health?.mode === "live" && health.lastSnapshotAt === null)
      throw new SourceError("no_snapshot", "No snapshot has been collected yet.");
    return parseSnapshot(await call(this.base, API_ROUTES.snapshot.path));
  }

  async presets(): Promise<StressPreset[]> {
    const body = (await call(this.base, API_ROUTES.presets.path)) as { items?: unknown } | null;
    return parsePresets(body?.items);
  }
}

export class HttpStressClient implements StressClient {
  constructor(private readonly base = "") {}

  async run(req: StressRequest): Promise<ClientStressResult> {
    const body = await call(this.base, API_ROUTES.stress.path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    return parseStressResult(body);
  }

  async breakEven(req: BreakEvenRequest): Promise<BreakEvenResult> {
    const body = await call(this.base, API_ROUTES.breakeven.path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(req),
    });
    return parseBreakEven(body);
  }
}
