import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DiscoveryResult, type PositionSpec, replayFetch, replayRequest } from "@lookthrough/adapters";
import {
  AddWalletAcceptedSchema,
  ApiErrorSchema,
  HealthResponseSchema,
  RemoveWalletResponseSchema,
  WALLET_JOB_STAGES,
  type WalletJob,
  WalletJobSchema,
  WalletsResponseSchema,
} from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { collectSnapshot } from "../src/collect.ts";
import { type Config, emptyConfig, parseConfig } from "../src/config.ts";
import { loadDemoSnapshot, loadPresets } from "../src/demo.ts";
import { REPO_ROOT } from "../src/paths.ts";
import { fixedStore, openStore } from "../src/store.ts";
import { JOB_TTL_MS, WalletManager, type WalletManagerOptions } from "../src/wallets.ts";

type Recorded = { recordedAt: string; rpc: Record<string, Record<string, unknown>>; http: Record<string, unknown> };
const rec = JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", "recorded", "collect.json"), "utf8")) as Recorded;

const LOCAL = "http://127.0.0.1:8787";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const STEAKHOUSE = "0xbeef01735c132ada46aa9aa4c54623caa92a64cb";
const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

const found = (walletId: string): PositionSpec[] => [
  { protocol: "morpho-vault-v1", id: "steakhouse-usdc", wallet: walletId, chainId: 1, vault: STEAKHOUSE },
  { protocol: "erc20", id: "usdc-base", wallet: walletId, chainId: 8453, token: USDC_BASE },
];

type Discover = NonNullable<WalletManagerOptions["discover"]>;

/** Discovery double: emits the five stages like the adapters do and returns the recorded positions. */
const fakeDiscover =
  (opts: { empty?: boolean; failMorpho?: boolean } = {}): Discover =>
  async (o) => {
    const positions = opts.empty
      ? []
      : found(o.walletId).filter((p) => !(opts.failMorpho && p.protocol === "morpho-vault-v1"));
    const discovered = positions.map((p) => ({
      id: p.id,
      protocol: p.protocol,
      chainId: p.chainId,
      label: p.id,
      valueUsd: 100,
    }));
    const failedStages: DiscoveryResult["failedStages"] = [];
    for (const id of ["aave-v3:1", "aave-v3:8453", "morpho", "erc4626", "erc20"] as const) {
      o.onStage?.({ id, status: "running", found: null, error: null, discovered: [] });
      if (id === "morpho" && opts.failMorpho) {
        failedStages.push(id);
        o.onStage?.({ id, status: "failed", found: null, error: "HTTP 503", discovered: [] });
        continue;
      }
      const mine = discovered.filter((d) =>
        id === "morpho" ? d.protocol === "morpho-vault-v1" : id === "erc20" ? d.protocol === "erc20" : false,
      );
      o.onStage?.({ id, status: "done", found: mine.length, error: null, discovered: mine });
    }
    return { positions, discovered, ignoredDust: 2, failedStages, blocks: {} };
  };

function setup(opts: { config?: Config; discover?: Discover; env?: Record<string, string>; now?: () => number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "lookthrough-wallets-"));
  const configPath = join(dir, "lookthrough.config.json");
  const store = openStore(":memory:");
  const logs: string[] = [];
  const log = (l: string) => logs.push(l);
  const wallets = new WalletManager({
    configPath,
    config: opts.config ?? emptyConfig(),
    store,
    env: opts.env ?? {},
    discover: opts.discover ?? fakeDiscover(),
    collect: (cfg) =>
      collectSnapshot(cfg, store, {
        rpc: (chainId) => replayRequest(rec.rpc[String(chainId)] ?? {}),
        fetch: replayFetch(rec.http),
        now: () => new Date(rec.recordedAt),
        log,
      }),
    log,
    ...(opts.now ? { now: opts.now } : {}),
  });
  const app = createApp({
    mode: "live",
    version: "0.0.0",
    store,
    wallets,
    collect: () => wallets.collect(),
    port: 8787,
    allowedOrigins: ["http://localhost:5173"],
    log,
  });
  const req = (path: string, init: RequestInit = {}) => app.request(`${LOCAL}${path}`, init);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    req(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const poll = async (jobId: string): Promise<WalletJob> => {
    for (let i = 0; i < 200; i++) {
      const res = await req(`/api/wallets/jobs/${jobId}`);
      const job = WalletJobSchema.parse(await res.json());
      if (job.status !== "running") return job;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("job did not finish");
  };
  return { dir, configPath, store, logs, wallets, app, req, post, poll };
}

const code = async (res: Response) => ApiErrorSchema.parse(await res.json()).error.code;

describe("wallet routes in demo mode (C-21)", () => {
  const app = () =>
    createApp({
      mode: "demo",
      version: "0.0.0",
      store: fixedStore(loadDemoSnapshot()),
      presets: loadPresets(),
      log: () => {},
    });
  it("every wallet route answers 400 demo_mode; health counts no wallets", async () => {
    const a = app();
    const json = { "content-type": "application/json" };
    const responses = [
      await a.request(`${LOCAL}/api/wallets`),
      await a.request(`${LOCAL}/api/wallets`, {
        method: "POST",
        headers: json,
        body: JSON.stringify({ address: ADDRESS }),
      }),
      await a.request(`${LOCAL}/api/wallets/jobs/x`),
      await a.request(`${LOCAL}/api/wallets/main`, { method: "DELETE" }),
    ];
    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(await code(res)).toBe("demo_mode");
    }
    const health = HealthResponseSchema.parse(await (await a.request(`${LOCAL}/api/health`)).json());
    expect(health.wallets).toBe(0);
  });
});

describe("wallet routes in live mode (C-21, R-11)", () => {
  it("GET /api/wallets: empty list and RPC sources with host and env variable only", async () => {
    const t = setup({ env: { LOOKTHROUGH_RPC_1: "https://eth.example.com/v2/SECRET-KEY" } });
    const res = await t.req("/api/wallets");
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain("SECRET-KEY");
    const body = WalletsResponseSchema.parse(JSON.parse(raw));
    expect(body.items).toEqual([]);
    expect(body.rpc).toEqual([
      {
        chainId: 1,
        source: "env",
        host: "eth.example.com",
        envVar: "LOOKTHROUGH_RPC_1",
        publicHost: false,
        archive: null,
      },
      {
        chainId: 8453,
        source: "public",
        host: "base-rpc.publicnode.com",
        envVar: "LOOKTHROUGH_RPC_8453",
        publicHost: true,
        archive: null,
      },
    ]);
    const health = HealthResponseSchema.parse(await (await t.req("/api/health")).json());
    expect(health.wallets).toBe(0);
  });

  it("POST → 202 job; stages run in order and end done with an AddWalletResponse; config written at 0600", async () => {
    const t = setup();
    const res = await t.post("/api/wallets", { address: ADDRESS, label: "Main\u0007 wallet" });
    expect(res.status).toBe(202);
    const { jobId } = AddWalletAcceptedSchema.parse(await res.json());
    const job = await t.poll(jobId);
    expect(job.status).toBe("done");
    expect(job.error).toBeNull();
    expect(job.stages.map((s) => s.id)).toEqual([...WALLET_JOB_STAGES]);
    expect(job.stages.every((s) => s.status === "done")).toBe(true);
    expect(job.stages.find((s) => s.id === "snapshot")?.found).toBe(2);
    expect(job.discovered.map((d) => d.id)).toEqual(["steakhouse-usdc", "usdc-base"]);
    const result = job.result;
    expect(result?.wallet).toMatchObject({ id: "main-wallet", label: "Main wallet", address: ADDRESS, positions: 2 });
    expect(result?.wallet.valueUsd).toBeGreaterThan(0);
    expect(result?.ignoredDust).toBe(2);
    expect(result?.failedStages).toEqual([]);
    expect(t.store.latest()?.id).toBe(result?.snapshotId);

    if (process.platform !== "win32") expect(statSync(t.configPath).mode & 0o777).toBe(0o600);
    expect(readdirSync(t.dir)).toEqual(["lookthrough.config.json"]);
    const file = JSON.parse(readFileSync(t.configPath, "utf8")) as { wallets: unknown[]; positions: unknown[] };
    expect(file.wallets).toEqual([{ id: "main-wallet", label: "Main wallet", address: ADDRESS }]);
    expect(file.positions).toHaveLength(2);
    expect(file).not.toHaveProperty("db");

    const list = WalletsResponseSchema.parse(await (await t.req("/api/wallets")).json());
    expect(list.items).toEqual([result?.wallet]);
    const health = HealthResponseSchema.parse(await (await t.req("/api/health")).json());
    expect(health.wallets).toBe(1);

    const logs = t.logs.join("\n");
    expect(logs).toContain("0x1111…1111");
    expect(logs).not.toContain(ADDRESS);
  });

  it("a failed stage does not fail the flow; it is carried to the result", async () => {
    const t = setup({ discover: fakeDiscover({ failMorpho: true }) });
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    const job = await t.poll(jobId);
    expect(job.status).toBe("done");
    expect(job.stages.find((s) => s.id === "morpho")).toMatchObject({ status: "failed", error: "HTTP 503" });
    expect(job.result?.failedStages).toEqual(["morpho"]);
    expect(job.result?.wallet.positions).toBe(1);
  });

  it("nothing found ends the job with discovery_failed and leaves the config untouched", async () => {
    const t = setup({ discover: fakeDiscover({ empty: true }) });
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    const job = await t.poll(jobId);
    expect(job.status).toBe("failed");
    expect(job.error?.code).toBe("discovery_failed");
    expect(job.result).toBeNull();
    expect(existsSync(t.configPath)).toBe(false);
    expect(t.wallets.count()).toBe(0);
  });

  it("rejects a bad address (400), a duplicate (409) and unknown jobs (404)", async () => {
    const t = setup();
    const bad = await t.post("/api/wallets", { address: "0x12" });
    expect(bad.status).toBe(400);
    expect(await code(bad)).toBe("invalid_request");
    const notJson = await t.req("/api/wallets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(await code(notJson)).toBe("invalid_request");
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    await t.poll(jobId);
    const dup = await t.post("/api/wallets", { address: ADDRESS.toUpperCase().replace("0X", "0x") });
    expect(dup.status).toBe(409);
    expect(await code(dup)).toBe("duplicate_wallet");
    const missing = await t.req("/api/wallets/jobs/nope");
    expect(missing.status).toBe(404);
    expect(await code(missing)).toBe("not_found");
  });

  it("jobs expire after 10 minutes", async () => {
    let now = 1_000_000;
    const t = setup({ now: () => now });
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    await t.poll(jobId);
    now += JOB_TTL_MS + 1;
    expect((await t.req(`/api/wallets/jobs/${jobId}`)).status).toBe(404);
  });

  it("DELETE removes the wallet and its positions; the last one gives snapshotId null", async () => {
    const t = setup();
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    const job = await t.poll(jobId);
    const id = job.result?.wallet.id as string;
    const unknown = await t.req("/api/wallets/other", { method: "DELETE" });
    expect(unknown.status).toBe(404);
    expect(await code(unknown)).toBe("not_found");
    const res = await t.req(`/api/wallets/${id}`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(RemoveWalletResponseSchema.parse(await res.json())).toEqual({ snapshotId: null });
    const file = JSON.parse(readFileSync(t.configPath, "utf8")) as { wallets: unknown[]; positions: unknown[] };
    expect(file).toMatchObject({ wallets: [], positions: [] });
    const collect = await t.req("/api/collect", { method: "POST", headers: { "content-type": "application/json" } });
    expect(collect.status).toBe(400);
  });

  it("DELETE with wallets left collects again and returns the new snapshot id", async () => {
    const t = setup({
      config: parseConfig({
        wallets: [{ id: "other", label: "Other", address: "0x2222222222222222222222222222222222222222" }],
        positions: [{ protocol: "erc20", id: "other-usdc", wallet: "other", chainId: 8453, token: USDC_BASE }],
      }),
    });
    const { jobId } = AddWalletAcceptedSchema.parse(await (await t.post("/api/wallets", { address: ADDRESS })).json());
    const job = await t.poll(jobId);
    expect(job.status).toBe("done");
    const res = await t.req("/api/wallets/other", { method: "DELETE" });
    const body = RemoveWalletResponseSchema.parse(await res.json());
    expect(body.snapshotId).toBe(t.store.latest()?.id);
    const file = JSON.parse(readFileSync(t.configPath, "utf8")) as { wallets: { id: string }[] };
    expect(file.wallets.map((w) => w.id)).toEqual(["wallet"]);
  });

  it("the Host/Origin guard covers every wallet route", async () => {
    const t = setup();
    const foreignHost = await t.app.request("http://evil.example/api/wallets", { headers: { host: "evil.example" } });
    expect(foreignHost.status).toBe(421);
    const jobHost = await t.app.request("http://evil.example/api/wallets/jobs/x", {
      headers: { host: "evil.example" },
    });
    expect(jobHost.status).toBe(421);
    const foreignPost = await t.post("/api/wallets", { address: ADDRESS }, { origin: "https://evil.example" });
    expect(foreignPost.status).toBe(403);
    const crossSite = await t.req("/api/wallets/main", {
      method: "DELETE",
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(crossSite.status).toBe(403);
    const foreignDelete = await t.req("/api/wallets/main", {
      method: "DELETE",
      headers: { origin: "https://evil.example" },
    });
    expect(foreignDelete.status).toBe(403);
    const textPost = await t.req("/api/wallets", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ address: ADDRESS }),
    });
    expect(textPost.status).toBe(415);
    const big = await t.post("/api/wallets", { address: ADDRESS, label: "x".repeat(70 * 1024) });
    expect(big.status).toBe(413);
    const preflight = await t.req("/api/wallets/main", {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "DELETE" },
    });
    expect(preflight.headers.get("access-control-allow-methods")).toContain("DELETE");
    expect(t.wallets.count()).toBe(0);
  });
});
