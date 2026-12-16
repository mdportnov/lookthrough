import { jsonRpcRequest } from "@lookthrough/adapters";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/api.ts";
import { collectSnapshot } from "../src/collect.ts";
import { parseConfig } from "../src/config.ts";
import { openStore } from "../src/store.ts";

const URL_WITH_SECRETS = "https://alice:Pa55Word@rpc.example.org/v2/SeCrEtKeY123?apikey=QueryKey789&x=1";
const SECRETS = ["secretkey123", "querykey789", "pa55word", "alice", "rpc.example.org"];
const ZW = "​";

/** Providers that echo the URL and its parts back in every shape we could think of. */
const echoes = [
  `invalid key ${URL_WITH_SECRETS}`,
  "HTTPS://ALICE:PA55WORD@RPC.EXAMPLE.ORG/V2/SECRETKEY123?APIKEY=QUERYKEY789",
  `key S${ZW}e${ZW}C${ZW}r${ZW}E${ZW}tKeY123 rejected`,
  `apikey=querykey789 is over quota`,
  `user alice / password pa55word`,
  `rpc.example.org%2Fv2%2FSeCrEtKeY123`,
];

const normalise = (s: string) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").toLowerCase();

describe("RPC provider text never reaches a snapshot or the API (structured errors)", () => {
  for (const [i, message] of echoes.entries()) {
    for (const shape of ["jsonrpc", "network"] as const) {
      it(`${shape} echo #${i + 1}`, async () => {
        const f = (async () => {
          if (shape === "network") throw new TypeError(message);
          return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message } }));
        }) as unknown as typeof fetch;
        const cfg = parseConfig({
          wallets: [{ id: "demo", label: "Demo", address: "0x1111111111111111111111111111111111111111" }],
          positions: [
            {
              protocol: "erc20",
              id: "usdc",
              wallet: "demo",
              chainId: 1,
              token: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
            },
          ],
          db: ":memory:",
        });
        const store = openStore(cfg.db);
        const lines: string[] = [];
        const snapshot = await collectSnapshot(cfg, store, {
          rpc: () => jsonRpcRequest(URL_WITH_SECRETS, { fetch: f, retries: 0, backoffMs: 0 }),
          fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
          log: (l) => lines.push(l),
        });
        expect(snapshot.sources.some((s) => !s.ok)).toBe(true);
        const app = createApp({ mode: "live", version: "0", store, log: (l) => lines.push(l) });
        const api = await (await app.request("http://127.0.0.1:8787/api/snapshot")).text();
        for (const out of [JSON.stringify(snapshot), api, lines.join("\n")]) {
          for (const secret of SECRETS) expect(normalise(out)).not.toContain(secret);
        }
        store.close();
      });
    }
  }
});
