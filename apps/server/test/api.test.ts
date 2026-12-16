import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ApiErrorSchema,
  CollectResponseSchema,
  HealthResponseSchema,
  PresetsResponseSchema,
  type Snapshot,
  SnapshotListResponseSchema,
  type StressResult,
} from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { loadDemoSnapshot, loadPresets } from "../src/demo.ts";
import { DEMO_DIR } from "../src/paths.ts";
import { fixedStore, openStore } from "../src/store.ts";

const demoApp = () =>
  createApp({
    mode: "demo",
    version: "0.0.0",
    store: fixedStore(loadDemoSnapshot()),
    presets: loadPresets(),
    log: () => {},
  });

const post = (path: string, body: unknown) =>
  demoApp().request(`http://127.0.0.1:8787${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const JSON_POST = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
const readDemo = (file: string) => JSON.parse(readFileSync(join(DEMO_DIR, file), "utf8")) as unknown;

describe("snapshotId latest and live presets (C-17)", () => {
  const liveSnapshot = (): Snapshot => ({ ...loadDemoSnapshot(), id: "2026-12-01T120000Z", synthetic: false });
  const liveApp = () => {
    const store = openStore(":memory:");
    store.save(liveSnapshot());
    return createApp({ mode: "live", version: "0.0.0", store, log: () => {} });
  };
  const postTo = (app: ReturnType<typeof createApp>, body: unknown) =>
    app.request("http://127.0.0.1:8787/api/stress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const yusd = () => readDemo("presets.yusd-collapse.request.json") as { shocks: unknown[] };

  it("demo: snapshotId latest and demo both give 5536 / 8000", async () => {
    for (const snapshotId of ["latest", "demo"]) {
      const res = await post("/api/stress", { ...yusd(), snapshotId });
      expect(res.status).toBe(200);
      const r = (await res.json()) as StressResult;
      expect([r.snapshotId, r.totalLossUsd.v, r.totalLossUsd.high]).toEqual(["demo", 5536, 8000]);
    }
  });

  it("live: snapshotId latest resolves to the latest stored snapshot", async () => {
    const res = await postTo(liveApp(), { ...yusd(), snapshotId: "latest" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as StressResult).snapshotId).toBe("2026-12-01T120000Z");
  });

  it("live: latest without any snapshot is 404 no_snapshot", async () => {
    const app = createApp({ mode: "live", version: "0", store: openStore(":memory:"), log: () => {} });
    const res = await postTo(app, { ...yusd(), snapshotId: "latest" });
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("no_snapshot");
    const presets = PresetsResponseSchema.parse(await (await app.request("http://127.0.0.1:8787/api/presets")).json());
    expect(presets.items).toEqual([]);
  });

  it("live: GET /api/presets builds presets from the latest snapshot and every one of them runs", async () => {
    const app = liveApp();
    const body = PresetsResponseSchema.parse(await (await app.request("http://127.0.0.1:8787/api/presets")).json());
    expect(body.items.length).toBeGreaterThan(0);
    for (const p of body.items) {
      expect(p.request.snapshotId).toBe("2026-12-01T120000Z");
      expect((await postTo(app, p.request)).status).toBe(200);
    }
  });

  it("demo: GET /api/presets keeps fixtures/demo/presets.json", async () => {
    const body = PresetsResponseSchema.parse(
      await (await demoApp().request("http://127.0.0.1:8787/api/presets")).json(),
    );
    expect(body.items).toEqual(readDemo("presets.json"));
  });
});

describe("API in demo mode", () => {
  it("GET /api/health", async () => {
    const res = await demoApp().request("http://127.0.0.1:8787/api/health");
    expect(res.status).toBe(200);
    const body = HealthResponseSchema.parse(await res.json());
    expect(body).toEqual({
      ok: true,
      version: "0.0.0",
      mode: "demo",
      lastSnapshotAt: "2026-12-01T12:00:00Z",
      wallets: 0,
    });
  });

  it("GET /api/snapshot, /api/snapshots and /api/snapshots/:id", async () => {
    const app = demoApp();
    const latest = (await (await app.request("http://127.0.0.1:8787/api/snapshot")).json()) as Snapshot;
    expect(latest).toEqual(readDemo("snapshot.json"));
    const list = SnapshotListResponseSchema.parse(
      await (await app.request("http://127.0.0.1:8787/api/snapshots")).json(),
    );
    expect(list.items).toEqual([{ id: "demo", asOf: "2026-12-01T12:00:00Z", valueUsd: latest.totals.valueUsd.v }]);
    expect((await app.request("http://127.0.0.1:8787/api/snapshots/demo")).status).toBe(200);
    const missing = await app.request("http://127.0.0.1:8787/api/snapshots/nope");
    expect(missing.status).toBe(404);
    expect(ApiErrorSchema.parse(await missing.json()).error.code).toBe("not_found");
  });

  it("GET /api/presets", async () => {
    const body = PresetsResponseSchema.parse(
      await (await demoApp().request("http://127.0.0.1:8787/api/presets")).json(),
    );
    expect(body.items.map((p) => p.id)).toContain("yusd-collapse");
  });

  it("POST /api/stress reproduces yusd-collapse (5536 / 8000)", async () => {
    const res = await post("/api/stress", readDemo("presets.yusd-collapse.request.json"));
    expect(res.status).toBe(200);
    const result = (await res.json()) as StressResult;
    expect(result.totalLossUsd.v).toBe(5536);
    expect(result.totalLossUsd.high).toBe(8000);
  });

  it("POST /api/stress rejects bad input with 400 invalid_request", async () => {
    const bad = await post("/api/stress", { snapshotId: "demo", shocks: [] });
    expect(bad.status).toBe(400);
    const body = ApiErrorSchema.parse(await bad.json());
    expect(body.error.code).toBe("invalid_request");
    expect(body.error.message).toContain("shocks");

    const notJson = await post("/api/stress", "{nope");
    expect(notJson.status).toBe(400);

    const unknownNode = await post("/api/stress", {
      snapshotId: "demo",
      shocks: [
        {
          type: "asset_price",
          assetId: "asset:1:0x0000000000000000000000000000000000000000",
          dropPct: 0.5,
          oracleFollows: "auto",
        },
      ],
    });
    expect(unknownNode.status).toBe(400);
    expect(ApiErrorSchema.parse(await unknownNode.json()).error.code).toBe("invalid_request");

    const otherSnapshot = await post("/api/stress", {
      ...(readDemo("presets.yusd-collapse.request.json") as object),
      snapshotId: "x",
    });
    expect(otherSnapshot.status).toBe(404);
  });

  it("POST /api/collect is refused in demo mode", async () => {
    const res = await post("/api/collect", {});
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("demo_mode");
  });

  it("unknown routes and internal errors use the error body", async () => {
    const res = await demoApp().request("http://127.0.0.1:8787/api/nope");
    expect(res.status).toBe(404);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("not_found");
    const broken = createApp({
      mode: "demo",
      version: "0",
      presets: [],
      log: () => {},
      store: {
        ...fixedStore(loadDemoSnapshot()),
        list: () => {
          throw new Error("disk on fire");
        },
      },
    });
    const err = await broken.request("http://127.0.0.1:8787/api/health");
    expect(err.status).toBe(500);
    expect(await err.json()).toEqual({ error: { code: "internal", message: "Internal error." } });
  });
});

describe("API in live mode", () => {
  it("answers no_snapshot before the first collect, then serves what collect stored", async () => {
    const store = openStore(":memory:");
    const demo = loadDemoSnapshot();
    let calls = 0;
    const app = createApp({
      mode: "live",
      version: "0.0.0",
      store,
      presets: [],
      log: () => {},
      collect: async () => {
        calls++;
        const s = { ...demo, id: "2026-12-02T120000Z", asOf: "2026-12-02T12:00:00Z", synthetic: false } as Snapshot;
        store.save(s);
        return s;
      },
    });
    const empty = await app.request("http://127.0.0.1:8787/api/snapshot");
    expect(empty.status).toBe(404);
    expect(ApiErrorSchema.parse(await empty.json()).error.code).toBe("no_snapshot");
    expect(
      HealthResponseSchema.parse(await (await app.request("http://127.0.0.1:8787/api/health")).json()).lastSnapshotAt,
    ).toBeNull();

    const [a, b] = await Promise.all([
      app.request("http://127.0.0.1:8787/api/collect", JSON_POST),
      app.request("http://127.0.0.1:8787/api/collect", JSON_POST),
    ]);
    expect(CollectResponseSchema.parse(await a.json()).snapshotId).toBe("2026-12-02T120000Z");
    expect((await b.json()) as unknown).toEqual({ snapshotId: "2026-12-02T120000Z" });
    expect(calls).toBe(1);

    const latest = (await (await app.request("http://127.0.0.1:8787/api/snapshot")).json()) as Snapshot;
    expect(latest.id).toBe("2026-12-02T120000Z");
    expect(HealthResponseSchema.parse(await (await app.request("http://127.0.0.1:8787/api/health")).json()).mode).toBe(
      "live",
    );
    store.close();
  });
});

describe("local-only guard (DNS rebinding, CSRF)", () => {
  const LOCAL = "http://127.0.0.1:8787";
  const app = () =>
    createApp({
      mode: "demo",
      version: "0.0.0",
      store: fixedStore(loadDemoSnapshot()),
      presets: loadPresets(),
      port: 8787,
      allowedOrigins: ["http://localhost:5173"],
      log: () => {},
    });
  const stress = (headers: Record<string, string>) =>
    app().request(`${LOCAL}/api/stress`, {
      method: "POST",
      headers,
      body: JSON.stringify(readDemo("presets.yusd-collapse.request.json")),
    });
  const code = async (res: Response) => ApiErrorSchema.parse(await res.json()).error.code;

  it("answers only local Host headers on its own port", async () => {
    for (const host of ["127.0.0.1:8787", "localhost:8787", "[::1]:8787"]) {
      expect((await app().request(`http://${host}/api/health`)).status, host).toBe(200);
    }
    for (const host of ["evil.example", "evil.example:8787", "127.0.0.1:9999", "localhost", "127.0.0.1"]) {
      const res = await app().request(`${LOCAL}/api/snapshot`, { headers: { host } });
      expect(res.status, host).toBe(421);
      expect(await code(res)).toBe("forbidden_host");
    }
  });

  it("rejects POST from a foreign Origin or a cross-site fetch", async () => {
    const foreign = await stress({ "content-type": "application/json", origin: "https://evil.example" });
    expect(foreign.status).toBe(403);
    expect(await code(foreign)).toBe("forbidden_origin");
    const crossSite = await stress({ "content-type": "application/json", "sec-fetch-site": "cross-site" });
    expect(crossSite.status).toBe(403);
    expect(await code(crossSite)).toBe("forbidden_origin");
    const collect = await app().request(`${LOCAL}/api/collect`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "null" },
      body: "{}",
    });
    expect(collect.status).toBe(403);
  });

  it("requires Content-Type: application/json on POST", async () => {
    for (const ct of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      const res = await stress({ "content-type": ct });
      expect(res.status, ct).toBe(415);
      expect(await code(res)).toBe("unsupported_media_type");
    }
    const none = await app().request(`${LOCAL}/api/collect`, { method: "POST" });
    expect(none.status).toBe(415);
  });

  it("accepts same-origin and configured origins, and sets CORS only for configured ones", async () => {
    const same = await stress({ "content-type": "application/json", origin: LOCAL, "sec-fetch-site": "same-origin" });
    expect(same.status).toBe(200);
    expect(same.headers.get("access-control-allow-origin")).toBeNull();
    const dev = await stress({
      "content-type": "application/json; charset=utf-8",
      origin: "http://localhost:5173",
      "sec-fetch-site": "cross-site",
    });
    expect(dev.status).toBe(200);
    expect(dev.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const preflight = await app().request(`${LOCAL}/api/stress`, {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173", "access-control-request-method": "POST" },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const evilGet = await app().request(`${LOCAL}/api/snapshot`, { headers: { origin: "https://evil.example" } });
    expect(evilGet.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("sets no CORS headers when no extra origin is configured", async () => {
    const res = await demoApp().request(`${LOCAL}/api/health`, { headers: { origin: "http://localhost:5173" } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});
