import { chmodSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApiErrorSchema } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { loadConfig } from "../src/config.ts";
import { loadDemoSnapshot, loadPresets } from "../src/demo.ts";
import { fixedStore, openStore } from "../src/store.ts";

const app = () =>
  createApp({
    mode: "demo",
    version: "0",
    store: fixedStore(loadDemoSnapshot()),
    presets: loadPresets(),
    log: () => {},
  });
const post = (body: string) =>
  app().request("http://127.0.0.1:8787/api/stress", {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) },
    body,
  });

describe("POST /api/stress limits (L-3)", () => {
  it("a body over 64 KB gets 413 payload_too_large", async () => {
    const res = await post(JSON.stringify({ snapshotId: "demo", shocks: [], pad: "x".repeat(70 * 1024) }));
    expect(res.status).toBe(413);
    expect(ApiErrorSchema.parse(await res.json()).error.code).toBe("payload_too_large");
  });

  it("an overlong snapshotId is a 400, not echoed back", async () => {
    const id = "z".repeat(5000);
    const res = await post(
      JSON.stringify({ snapshotId: id, shocks: [{ type: "oracle_failure", oracleId: "oracle:1:x" }] }),
    );
    expect(res.status).toBe(400);
    expect(await res.text()).not.toContain(id);
  });
});

describe("file permissions (L-4)", () => {
  it("the SQLite database is created 0600", () => {
    const path = join(mkdtempSync(join(tmpdir(), "lookthrough-")), "perm.db");
    openStore(path).close();
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("a config readable by others is reported", () => {
    const path = join(mkdtempSync(join(tmpdir(), "lookthrough-")), "lookthrough.config.json");
    const cfg = {
      wallets: [{ id: "main", label: "Main", address: "0x1111111111111111111111111111111111111111" }],
      positions: [{ protocol: "erc20", id: "usdc", wallet: "main", chainId: 1, token: `0x${"a".repeat(40)}` }],
    };
    writeFileSync(path, JSON.stringify(cfg), { mode: 0o644 });
    const lines: string[] = [];
    loadConfig(path, { log: (l) => lines.push(l) });
    expect(lines.join("\n")).toMatch(/readable by other users.*chmod 600/);
    chmodSync(path, 0o600);
    const quiet: string[] = [];
    loadConfig(path, { log: (l) => quiet.push(l) });
    expect(quiet).toEqual([]);
  });
});
