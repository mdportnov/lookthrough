import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ApiErrorSchema, type Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { loadDemoSnapshot } from "../src/demo.ts";
import { openStore, SnapshotValidationError } from "../src/store.ts";

const at = (iso: string): Snapshot => ({
  ...loadDemoSnapshot(),
  id: iso.replace(/:/g, ""),
  asOf: iso,
  synthetic: false,
});
const dbPath = () => join(mkdtempSync(join(tmpdir(), "lookthrough-")), "v.db");

describe("snapshots are validated before they are stored (M-2)", () => {
  it("a snapshot that breaks the schema is refused and not stored", () => {
    const store = openStore(":memory:");
    const bad = at("2026-12-02T12:00:00Z");
    bad.graph = {
      ...bad.graph,
      nodes: [
        { ...(bad.graph.nodes[0] as Snapshot["graph"]["nodes"][number]), id: "venue:1:has space" },
        ...bad.graph.nodes.slice(1),
      ],
    };
    expect(() => store.save(bad)).toThrow(SnapshotValidationError);
    expect(store.latest()).toBeNull();
    store.close();
  });

  it("a snapshot that breaks an invariant is refused", () => {
    const store = openStore(":memory:");
    const bad = at("2026-12-02T12:00:00Z");
    bad.totals = { ...bad.totals, valueUsd: { ...bad.totals.valueUsd, v: 1 } };
    expect(() => store.save(bad)).toThrow(/inv4|v=1/);
    expect(store.list()).toEqual([]);
    store.close();
  });
});

describe("the store validates on read and serves the previous good snapshot", () => {
  it("skips a corrupt newer row", () => {
    const path = dbPath();
    const store = openStore(path);
    store.save(at("2026-12-01T12:00:00Z"));
    store.close();
    const raw = new DatabaseSync(path);
    raw
      .prepare("INSERT INTO snapshots (id, as_of, value_usd, body_json) VALUES (?, ?, ?, ?)")
      .run("2026-12-02T120000Z", "2026-12-02T12:00:00Z", 1, '{"schemaVersion":"1.0","id":"broken"');
    raw
      .prepare("INSERT INTO snapshots (id, as_of, value_usd, body_json) VALUES (?, ?, ?, ?)")
      .run(
        "2026-12-03T120000Z",
        "2026-12-03T12:00:00Z",
        1,
        JSON.stringify({ ...at("2026-12-03T12:00:00Z"), wallets: 7 }),
      );
    raw.close();
    const logs: string[] = [];
    const again = openStore(path, { log: (l) => logs.push(l) });
    expect(again.latest()?.id).toBe("2026-12-01T120000Z");
    expect(again.get("2026-12-02T120000Z")).toBeNull();
    expect(again.get("2026-12-03T120000Z")).toBeNull();
    expect(logs.some((l) => l.includes("2026-12-03T120000Z") && l.includes("skipped"))).toBe(true);
    again.close();
  });
});

describe("POST /api/collect reports a refused snapshot clearly", () => {
  it("answers 500 with the validation message and keeps the store unchanged", async () => {
    const store = openStore(":memory:");
    const app = createApp({
      mode: "live",
      version: "0",
      store,
      log: () => {},
      collect: async () => {
        throw new SnapshotValidationError(["inv4: positions sum 1 != totals.valueUsd 2"]);
      },
    });
    const res = await app.request("http://127.0.0.1:8787/api/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(500);
    const body = ApiErrorSchema.parse(await res.json());
    expect(body.error.code).toBe("invalid_snapshot");
    expect(body.error.message).toContain("not stored");
    expect(body.error.message).toContain("inv4");
    expect(store.latest()).toBeNull();
  });
});
