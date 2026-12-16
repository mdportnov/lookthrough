import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  breakEven,
  buildFutureView,
  diffSnapshots,
  runStress,
  StressInputError,
  suggestPresets,
} from "@lookthrough/core";
import {
  type AddWalletAccepted,
  AddWalletRequestSchema,
  type ApiErrorCode,
  BreakEvenRequestSchema,
  type CollectResponse,
  type FutureView,
  type HealthResponse,
  IsoTimeSchema,
  type PresetsResponse,
  type Registry,
  type ReplayDataset,
  ReplayDatasetSchema,
  type ReplayListResponse,
  ScheduleUpdateSchema,
  type Snapshot,
  type SnapshotListResponse,
  type StressPreset,
  StressRequestSchema,
  type WalletsResponse,
} from "@lookthrough/schema";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";
import { NothingToCollectError } from "./collect.ts";
import { INCIDENTS_DIR } from "./paths.ts";
import type { Scheduler } from "./schedule.ts";
import { type SnapshotStore, SnapshotValidationError } from "./store.ts";
import { WalletError, type WalletManager } from "./wallets.ts";

export const DEFAULT_PORT = 8787;
/** L-3: POST bodies are tiny (≤ 8 shocks); anything larger is refused before it is read */
export const MAX_BODY_BYTES = 64 * 1024;

export type AppOptions = {
  mode: "demo" | "live";
  version: string;
  store: SnapshotStore;
  /** fixed presets (demo: fixtures/demo/presets.json); absent → built from the latest snapshot (C-17) */
  presets?: StressPreset[];
  /** live mode: collect, store and return the new snapshot */
  collect?: () => Promise<Snapshot>;
  /** live mode: wallet management (C-21, R-11); without it the wallet routes answer like demo mode */
  wallets?: WalletManager;
  log?: (line: string) => void;
  /** port the server listens on: only Host 127.0.0.1:<port>, localhost:<port> and [::1]:<port> are answered */
  port?: number;
  /** extra browser origins allowed to call the API (CORS), e.g. the web dev server http://localhost:5173 */
  allowedOrigins?: string[];
  /** registry the future graph is rebuilt with (A7); without it /api/future answers 404 not_enough_history */
  registry?: () => Registry;
  /** config.apyRef: reference APY override for break-even (C-30) */
  apyRef?: number;
  /** live mode: scheduled refresh (spec §5.1) */
  scheduler?: Scheduler;
  /** where replay datasets live (C-37); default fixtures/incidents */
  incidentsDir?: string;
};

/** `from=yesterday`: the newest snapshot at least this much older than `to` (C-33). */
export const YESTERDAY_MS = 20 * 3_600_000;
/** Future snapshots kept in memory so /api/stress and /api/breakeven can use their ids. */
const FUTURE_CACHE = 8;

type ErrorCode =
  | ApiErrorCode
  | "forbidden_host"
  | "forbidden_origin"
  | "unsupported_media_type"
  | "payload_too_large"
  | "invalid_snapshot";

const error = (code: ErrorCode, message: string) => ({ error: { code, message } });

export const localHosts = (port: number) => [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];

export function createApp(opts: AppOptions): Hono {
  const app = new Hono();
  const log = opts.log ?? ((line: string) => console.error(line));
  let running: Promise<Snapshot> | null = null;

  const fail = (status: ContentfulStatusCode, code: ErrorCode, message: string) =>
    new Response(JSON.stringify(error(code, message)), { status, headers: { "content-type": "application/json" } });

  // DNS rebinding: a page on evil.example resolving to 127.0.0.1 still sends `Host: evil.example`.
  const hosts = new Set(localHosts(opts.port ?? DEFAULT_PORT));
  const selfOrigins = [...hosts].map((h) => `http://${h}`);
  const extraOrigins = (opts.allowedOrigins ?? []).map((o) => o.replace(/\/+$/, ""));
  const origins = new Set([...selfOrigins, ...extraOrigins]);

  app.use("*", async (c, next) => {
    const host = (c.req.header("host") ?? new URL(c.req.url).host).toLowerCase();
    if (!hosts.has(host)) return fail(421, "forbidden_host", "Host is not a local address of this server.");
    await next();
  });

  if (extraOrigins.length > 0) {
    app.use(
      "*",
      cors({
        origin: (origin) => (extraOrigins.includes(origin) ? origin : null),
        allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowHeaders: ["content-type"],
        maxAge: 600,
      }),
    );
  }

  // CSRF: state-changing requests must come from an allowed origin and carry JSON.
  app.use("*", async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    const origin = c.req.header("origin");
    if (origin !== undefined && !origins.has(origin)) {
      return fail(403, "forbidden_origin", "Origin is not allowed to call this API.");
    }
    if (c.req.header("sec-fetch-site") === "cross-site" && !(origin && extraOrigins.includes(origin))) {
      return fail(403, "forbidden_origin", "Cross-site requests are not allowed.");
    }
    if (
      (method === "POST" || method === "PUT") &&
      !/^application\/json(\s*;|$)/i.test(c.req.header("content-type") ?? "")
    ) {
      return fail(415, "unsupported_media_type", `${method} requests must have Content-Type: application/json.`);
    }
    return next();
  });

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => fail(413, "payload_too_large", `Request body is larger than ${MAX_BODY_BYTES / 1024} KB.`),
    }),
  );

  app.get("/api/health", (c) => {
    const body: HealthResponse = {
      ok: true,
      version: opts.version,
      mode: opts.mode,
      lastSnapshotAt: opts.store.list(1)[0]?.asOf ?? null,
      wallets: opts.mode === "live" ? (opts.wallets?.count() ?? 0) : 0,
    };
    return c.json(body);
  });

  app.get("/api/snapshot", (c) => {
    const s = opts.store.latest();
    return s ? c.json(s) : fail(404, "no_snapshot", "No snapshot has been collected yet.");
  });

  app.get("/api/snapshots", (c) => {
    const body: SnapshotListResponse = { items: opts.store.list(500) };
    return c.json(body);
  });

  app.get("/api/snapshots/:id", (c) => {
    const s = opts.store.get(c.req.param("id"));
    return s ? c.json(s) : fail(404, "not_found", `Snapshot "${c.req.param("id")}" not found.`);
  });

  app.get("/api/presets", (c) => {
    const latest = opts.presets ? null : opts.store.latest();
    const body: PresetsResponse = { items: opts.presets ?? (latest ? suggestPresets(latest) : []) };
    return c.json(body);
  });

  const futures = new Map<string, Snapshot>();
  const resolve = (id: string): Snapshot | null =>
    id === "latest" ? opts.store.latest() : (opts.store.get(id) ?? futures.get(id) ?? null);
  const missing = (id: string) =>
    id === "latest"
      ? fail(404, "no_snapshot", "No snapshot has been collected yet.")
      : fail(404, "not_found", `Snapshot "${id}" not found.`);
  const readJson = async (c: {
    req: { json: () => Promise<unknown> };
  }): Promise<{ ok: true; raw: unknown } | { ok: false }> => {
    try {
      return { ok: true, raw: await c.req.json() };
    } catch {
      return { ok: false };
    }
  };

  app.post("/api/stress", async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return fail(400, "invalid_request", "Body is not valid JSON.");
    }
    const parsed = StressRequestSchema.safeParse(raw);
    if (!parsed.success) return fail(400, "invalid_request", z.prettifyError(parsed.error));
    const { snapshotId } = parsed.data;
    const snapshot = resolve(snapshotId);
    if (!snapshot) return missing(snapshotId);
    try {
      return c.json(runStress(snapshot, parsed.data));
    } catch (e) {
      if (e instanceof StressInputError) return fail(400, "invalid_request", e.message);
      throw e;
    }
  });

  app.post("/api/breakeven", async (c) => {
    const body = await readJson(c);
    if (!body.ok) return fail(400, "invalid_request", "Body is not valid JSON.");
    const parsed = BreakEvenRequestSchema.safeParse(body.raw);
    if (!parsed.success) return fail(400, "invalid_request", z.prettifyError(parsed.error));
    const snapshot = resolve(parsed.data.snapshotId);
    if (!snapshot) return missing(parsed.data.snapshotId);
    try {
      return c.json(breakEven(snapshot, parsed.data, opts.apyRef !== undefined ? { apyRef: opts.apyRef } : {}));
    } catch (e) {
      if (e instanceof StressInputError) return fail(400, "invalid_request", e.message);
      throw e;
    }
  });

  app.get("/api/timeline", (c) => {
    const days = Number(c.req.query("days") ?? 90);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      return fail(400, "invalid_request", "days must be an integer from 1 to 3650.");
    }
    return c.json(opts.store.timeline(days, c.req.query("positions") === "1"));
  });

  app.get("/api/diff", (c) => {
    const toId = c.req.query("to") ?? "latest";
    const fromId = c.req.query("from") ?? "yesterday";
    const to = resolve(toId);
    if (!to) return missing(toId);
    const from =
      fromId === "yesterday"
        ? opts.store.atOrBefore(`${new Date(Date.parse(to.asOf) - YESTERDAY_MS).toISOString().slice(0, 19)}Z`)
        : resolve(fromId);
    if (!from) {
      return fromId === "yesterday"
        ? fail(404, "not_enough_history", "No snapshot is at least 20 hours older than this one yet.")
        : missing(fromId);
    }
    if (from.id === to.id) return fail(404, "not_enough_history", "The diff needs two different snapshots.");
    return c.json(diffSnapshots(from, to));
  });

  app.get("/api/future", (c) => {
    const until = IsoTimeSchema.safeParse(c.req.query("until") ?? "");
    if (!until.success) return fail(400, "invalid_request", "until must be a UTC time such as 2026-12-31T00:00:00Z.");
    const now = opts.store.latest();
    if (!now) return missing("latest");
    const inputs = opts.store.inputs(now.id);
    if (!inputs || !opts.registry) {
      return fail(404, "not_enough_history", "The latest snapshot was stored without its inputs; refresh once.");
    }
    const view: FutureView = buildFutureView(now, until.data, { inputs, registry: opts.registry() });
    for (const s of [view.future.v, view.future.high]) {
      futures.delete(s.id);
      futures.set(s.id, s);
    }
    while (futures.size > FUTURE_CACHE) futures.delete(futures.keys().next().value as string);
    return c.json(view);
  });

  app.get("/api/schedule", (c) => {
    if (!opts.scheduler) return c.json({ everyMinutes: null, nextRunAt: null, lastRunAt: null });
    return c.json(opts.scheduler.get());
  });

  app.put("/api/schedule", async (c) => {
    if (opts.mode === "demo" || !opts.scheduler) {
      return fail(400, "demo_mode", "Scheduled refresh is available only in live mode.");
    }
    const body = await readJson(c);
    if (!body.ok) return fail(400, "invalid_request", "Body is not valid JSON.");
    const parsed = ScheduleUpdateSchema.safeParse(body.raw);
    if (!parsed.success) return fail(400, "invalid_request", z.prettifyError(parsed.error));
    return c.json(opts.scheduler.set(parsed.data.everyMinutes));
  });

  const incidents = opts.incidentsDir ?? INCIDENTS_DIR;
  /** C-37a: expected.json carries the checked outputs, view.json the per-frame data; the page gets both */
  const replayResultOf = (expected: unknown, view: unknown): unknown => {
    if (!expected || typeof expected !== "object" || !view || typeof view !== "object") return null;
    const { frames: _count, resultSha256: _hash, ...outputs } = expected as Record<string, unknown>;
    return { ...outputs, frames: (view as { frames?: unknown }).frames };
  };
  const loadReplay = (id: string): ReplayDataset | null => {
    if (!/^_?[a-z0-9][a-z0-9-]*$/.test(id)) return null;
    const read = (file: string): unknown => {
      try {
        return JSON.parse(readFileSync(join(incidents, id, file), "utf8"));
      } catch {
        return undefined;
      }
    };
    const manifest = read("manifest.json");
    const rules = read("rules.json");
    if (manifest === undefined || rules === undefined) return null;
    const parsed = ReplayDatasetSchema.safeParse({
      manifest,
      rules,
      events: read("events.json") ?? [],
      result: replayResultOf(read("expected.json"), read("view.json")),
    });
    if (!parsed.success) {
      log(
        `replays: ${id} skipped: ${parsed.error.issues[0]?.path.join(".") ?? ""} ${parsed.error.issues[0]?.message ?? ""}`,
      );
      return null;
    }
    return parsed.data;
  };

  app.get("/api/replays", (c) => {
    let ids: string[] = [];
    try {
      ids = readdirSync(incidents, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();
    } catch {
      ids = [];
    }
    const items: ReplayListResponse["items"] = [];
    for (const id of ids) {
      const d = loadReplay(id);
      if (!d) continue;
      items.push({
        id: d.manifest.id,
        title: d.manifest.title,
        chains: d.manifest.chains,
        vaults: d.manifest.vaults.map((v) => ({ key: v.key, label: v.label })),
        window: d.manifest.window,
        ready: d.result !== null,
        synthetic: d.manifest.synthetic ?? false,
      });
    }
    return c.json({ items } satisfies ReplayListResponse);
  });

  app.get("/api/replays/:id", (c) => {
    const d = loadReplay(c.req.param("id"));
    return d ? c.json(d) : fail(404, "not_found", `Replay "${c.req.param("id")}" not found.`);
  });

  app.post("/api/collect", async (c) => {
    if (opts.mode === "demo" || !opts.collect) {
      return fail(400, "demo_mode", "Collecting is disabled in demo mode.");
    }
    running ??= opts.collect().finally(() => {
      running = null;
    });
    let s: Snapshot;
    try {
      s = await running;
    } catch (e) {
      if (e instanceof SnapshotValidationError) {
        return fail(500, "invalid_snapshot", `Collected snapshot was not stored: ${e.message}`);
      }
      if (e instanceof NothingToCollectError) return fail(400, "invalid_request", e.message);
      throw e;
    }
    const body: CollectResponse = { snapshotId: s.id };
    return c.json(body);
  });

  const walletsOrDemo = () =>
    opts.mode === "demo" || !opts.wallets
      ? { demo: fail(400, "demo_mode", "Wallets are managed only in live mode; the demo is read-only.") }
      : { wallets: opts.wallets };

  app.get("/api/wallets", (c) => {
    const w = walletsOrDemo();
    if (!w.wallets) return w.demo;
    const body: WalletsResponse = { items: w.wallets.list(), rpc: w.wallets.rpc() };
    return c.json(body);
  });

  app.post("/api/wallets", async (c) => {
    const w = walletsOrDemo();
    if (!w.wallets) return w.demo;
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return fail(400, "invalid_request", "Body is not valid JSON.");
    }
    const parsed = AddWalletRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const badAddress = parsed.error.issues.some((i) => i.path[0] === "address");
      return fail(
        400,
        "invalid_request",
        badAddress ? "That is not an EVM address: 0x followed by 40 hex characters." : z.prettifyError(parsed.error),
      );
    }
    try {
      const body: AddWalletAccepted = { jobId: w.wallets.startAdd(parsed.data.address, parsed.data.label) };
      return c.json(body, 202);
    } catch (e) {
      if (e instanceof WalletError) return fail(e.status, e.code, e.message);
      throw e;
    }
  });

  app.get("/api/wallets/jobs/:jobId", (c) => {
    const w = walletsOrDemo();
    if (!w.wallets) return w.demo;
    const job = w.wallets.getJob(c.req.param("jobId"));
    return job ? c.json(job) : fail(404, "not_found", "No such job (jobs expire after 10 minutes).");
  });

  app.delete("/api/wallets/:id", async (c) => {
    const w = walletsOrDemo();
    if (!w.wallets) return w.demo;
    try {
      return c.json(await w.wallets.remove(c.req.param("id")));
    } catch (e) {
      if (e instanceof WalletError) return fail(e.status, e.code, e.message);
      if (e instanceof SnapshotValidationError) {
        return fail(500, "invalid_snapshot", `Collected snapshot was not stored: ${e.message}`);
      }
      throw e;
    }
  });

  app.notFound(() => fail(404, "not_found", "No such route."));
  app.onError((e) => {
    log(`api: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    return fail(500, "internal", "Internal error.");
  });
  return app;
}
