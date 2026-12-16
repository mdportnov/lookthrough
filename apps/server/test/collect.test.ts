import { readFileSync } from "node:fs";
import { join } from "node:path";
import { replayFetch, replayRequest } from "@lookthrough/adapters";
import { checkSnapshotInvariants } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { collectSnapshot } from "../src/collect.ts";
import { parseConfig } from "../src/config.ts";
import { REPO_ROOT } from "../src/paths.ts";
import { openStore } from "../src/store.ts";

type Recorded = { recordedAt: string; rpc: Record<string, Record<string, unknown>>; http: Record<string, unknown> };
const rec = JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", "recorded", "collect.json"), "utf8")) as Recorded;

describe("collect command", () => {
  it("collects from recorded sources, builds a snapshot and stores it; logs mask the wallet", async () => {
    const cfg = parseConfig({
      wallets: [{ id: "demo", label: "Demo", address: "0x1111111111111111111111111111111111111111" }],
      positions: [
        {
          protocol: "morpho-vault-v1",
          id: "steakhouse-usdc",
          wallet: "demo",
          chainId: 1,
          vault: "0xbeef01735c132ada46aa9aa4c54623caa92a64cb",
        },
        {
          protocol: "erc20",
          id: "usdc-base",
          wallet: "demo",
          chainId: 8453,
          token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        },
      ],
      db: ":memory:",
    });
    const store = openStore(cfg.db);
    const lines: string[] = [];
    const snapshot = await collectSnapshot(cfg, store, {
      rpc: (chainId) => replayRequest(rec.rpc[String(chainId)] ?? {}),
      fetch: replayFetch(rec.http),
      now: () => new Date(rec.recordedAt),
      log: (l) => lines.push(l),
    });
    expect(checkSnapshotInvariants(snapshot)).toEqual([]);
    expect(snapshot.synthetic).toBe(false);
    expect(snapshot.sources.every((s) => s.ok)).toBe(true);
    expect(store.latest()?.id).toBe(snapshot.id);
    expect(lines.join("\n")).toContain("0x1111…1111");
    expect(lines.join("\n")).not.toContain("0x1111111111111111111111111111111111111111");
    store.close();
  });

  it("a chain without an RPC env var and no public fallback fails only its positions", async () => {
    const cfg = parseConfig({
      wallets: [{ id: "demo", label: "Demo", address: "0x1111111111111111111111111111111111111111" }],
      positions: [
        {
          protocol: "erc20",
          id: "usdc-base",
          wallet: "demo",
          chainId: 8453,
          token: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
        },
      ],
      db: ":memory:",
    });
    const store = openStore(cfg.db);
    const snapshot = await collectSnapshot(cfg, store, {
      env: {},
      publicFallback: false,
      fetch: replayFetch({}),
      log: () => {},
    });
    expect(snapshot.sources).toEqual([
      expect.objectContaining({ ok: false, error: "no RPC configured for chain 8453" }),
    ]);
    expect(snapshot.status.signals.some((s) => s.code === "source-error")).toBe(true);
    store.close();
  });
});
