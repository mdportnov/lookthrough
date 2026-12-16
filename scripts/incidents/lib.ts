// Recording layer of the incident replay datasets (docs/phase2-spec.md §6, I2). Online it answers from the network
// and keeps every answer; offline (`--offline`, replay:check) it answers only from recorded.json and fails on
// anything not recorded. Archive RPC URLs come from LOOKTHROUGH_ARCHIVE_RPC_<chainId> only and are never stored.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { jsonRpcRequest, type RequestFn, rpcKey } from "../../packages/adapters/src/index.ts";

export type Recorded = {
  note: string;
  /** first recording run; used as fetchedAt of every http fact, so rebuilt frames do not depend on the clock */
  recordedAt: string;
  rpc: Record<string, Record<string, unknown>>;
  http: Record<string, unknown>;
};

export type HttpAnswer<T> = { body: T; url: string; fetchedAt: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Source {
  readonly offline: boolean;
  readonly rec: Recorded;
  private readonly live = new Map<number, RequestFn>();
  dirty = 0;
  /** online requests that failed: a recording with any is incomplete */
  errors = 0;

  constructor(rec: Recorded, offline: boolean) {
    this.rec = rec;
    this.offline = offline;
  }

  static load(path: string, offline: boolean, now: () => string): Source {
    let rec: Recorded;
    try {
      rec = JSON.parse(gunzipSync(readFileSync(path)).toString("utf8")) as Recorded;
    } catch {
      if (offline) throw new Error(`--offline: ${path} is missing`);
      rec = {
        note: "Public archive eth_call answers (by chain, keyed by method and params), Morpho GraphQL and DefiLlama answers, trimmed to the fields the builder reads. Recorded once by scripts/incidents/record.ts; RPC URLs are not stored.",
        recordedAt: now(),
        rpc: {},
        http: {},
      };
    }
    return new Source(rec, offline);
  }

  /** JSON-RPC request function for a chain; `trim` shrinks an answer before it is kept. */
  request(chainId: number, trim?: (method: string, result: unknown) => unknown): RequestFn {
    if (!this.rec.rpc[String(chainId)]) this.rec.rpc[String(chainId)] = {};
    const book = this.rec.rpc[String(chainId)] as Record<string, unknown>;
    return async ({ method, params }) => {
      const key = rpcKey(method, params);
      if (Object.hasOwn(book, key)) return book[key];
      if (this.offline) throw new Error(`not recorded: ${method} on chain ${chainId}`);
      let inner = this.live.get(chainId);
      if (!inner) {
        const url = process.env[`LOOKTHROUGH_ARCHIVE_RPC_${chainId}`];
        if (!url) throw new Error(`LOOKTHROUGH_ARCHIVE_RPC_${chainId} is not set`);
        inner = jsonRpcRequest(url, { retries: 5, backoffMs: 1000, timeoutMs: 60_000 });
        this.live.set(chainId, inner);
      }
      await sleep(150);
      let result: unknown;
      try {
        result = await inner({ method, params });
      } catch (e) {
        this.errors++;
        throw e;
      }
      const kept = trim ? trim(method, result) : result;
      book[key] = kept;
      this.dirty++;
      return kept;
    };
  }

  private async fetchJson(url: string, init?: { method: string; body: string }): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      await sleep(attempt === 0 ? 200 : 2000 * attempt);
      try {
        const res = await fetch(url, {
          method: init?.method ?? "GET",
          headers: { accept: "application/json", "content-type": "application/json", "user-agent": "lookthrough" },
          body: init?.body,
          signal: AbortSignal.timeout(90_000),
        });
        if (res.ok) return await res.json();
        if (attempt >= 4 || (res.status < 500 && res.status !== 429))
          throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      } catch (e) {
        if (attempt >= 4) throw e;
      }
    }
  }

  /** GET a JSON body, kept under its URL. */
  async get<T>(url: string, trim: (body: unknown) => unknown = (b) => b): Promise<HttpAnswer<T>> {
    if (!Object.hasOwn(this.rec.http, url)) {
      if (this.offline) throw new Error(`not recorded: ${url}`);
      this.rec.http[url] = trim(await this.fetchJson(url));
      this.dirty++;
    }
    return { body: this.rec.http[url] as T, url, fetchedAt: this.rec.recordedAt };
  }

  /** POST a GraphQL query; kept under `{endpoint}#{name}` (the query itself lives in the builder's code). */
  async graphql<T>(endpoint: string, name: string, query: string, trim: (body: unknown) => unknown = (b) => b) {
    const url = `${endpoint}#${name}`;
    if (!Object.hasOwn(this.rec.http, url)) {
      if (this.offline) throw new Error(`not recorded: ${url}`);
      const body = (await this.fetchJson(endpoint, { method: "POST", body: JSON.stringify({ query }) })) as {
        errors?: unknown;
      };
      if (body.errors) throw new Error(`GraphQL ${name}: ${JSON.stringify(body.errors).slice(0, 300)}`);
      this.rec.http[url] = trim(body);
      this.dirty++;
    }
    return { body: this.rec.http[url] as T, url, fetchedAt: this.rec.recordedAt } satisfies HttpAnswer<T>;
  }
}

/** recorded.json.gz: gzip (no timestamp, so the bytes are stable) of the line-per-entry JSON below. */
export function writeRecorded(path: string, rec: Recorded): void {
  writeFileSync(path, gzipSync(serializeRecorded(rec), { level: 9 }));
}

/** recorded.json: one entry per line, keys sorted, so a re-record shows a readable diff. */
export function serializeRecorded(rec: Recorded): string {
  const lines: string[] = ["{"];
  lines.push(`  "note": ${JSON.stringify(rec.note)},`);
  lines.push(`  "recordedAt": ${JSON.stringify(rec.recordedAt)},`);
  lines.push(`  "rpc": {`);
  const chains = Object.keys(rec.rpc).sort();
  chains.forEach((c, ci) => {
    lines.push(`    ${JSON.stringify(c)}: {`);
    const book = rec.rpc[c] ?? {};
    const keys = Object.keys(book).sort();
    keys.forEach((k, i) => {
      lines.push(`      ${JSON.stringify(k)}: ${JSON.stringify(book[k])}${i < keys.length - 1 ? "," : ""}`);
    });
    lines.push(`    }${ci < chains.length - 1 ? "," : ""}`);
  });
  lines.push("  },");
  lines.push(`  "http": {`);
  const urls = Object.keys(rec.http).sort();
  urls.forEach((u, i) => {
    lines.push(`    ${JSON.stringify(u)}: ${JSON.stringify(rec.http[u])}${i < urls.length - 1 ? "," : ""}`);
  });
  lines.push("  }");
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

// ── ABIs (plain JSON so the scripts need no direct viem import) ─────────────────────────────────────────────────
type Param = { type: string; name: string };
const fn = (name: string, inputs: Param[], outputs: Param[]) =>
  ({ type: "function", name, stateMutability: "view", inputs, outputs }) as const;
const p = (type: string, name = ""): Param => ({ type, name });

export const metaMorphoAbi = [
  fn("totalAssets", [], [p("uint256")]),
  fn("totalSupply", [], [p("uint256")]),
  fn("convertToAssets", [p("uint256", "shares")], [p("uint256")]),
  fn("withdrawQueueLength", [], [p("uint256")]),
  fn("withdrawQueue", [p("uint256", "index")], [p("bytes32")]),
  fn("curator", [], [p("address")]),
  fn("lostAssets", [], [p("uint256")]),
  fn("MORPHO", [], [p("address")]),
  fn("asset", [], [p("address")]),
  fn("name", [], [p("string")]),
  fn("config", [p("bytes32", "id")], [p("uint184", "cap"), p("bool", "enabled"), p("uint64", "removableAt")]),
];

export const morphoBlueAbi = [
  fn(
    "market",
    [p("bytes32", "id")],
    [
      p("uint128", "totalSupplyAssets"),
      p("uint128", "totalSupplyShares"),
      p("uint128", "totalBorrowAssets"),
      p("uint128", "totalBorrowShares"),
      p("uint128", "lastUpdate"),
      p("uint128", "fee"),
    ],
  ),
  fn(
    "position",
    [p("bytes32", "id"), p("address", "user")],
    [p("uint256", "supplyShares"), p("uint128", "borrowShares"), p("uint128", "collateral")],
  ),
  fn(
    "idToMarketParams",
    [p("bytes32", "id")],
    [
      p("address", "loanToken"),
      p("address", "collateralToken"),
      p("address", "oracle"),
      p("address", "irm"),
      p("uint256", "lltv"),
    ],
  ),
];

export const oracleAbi = [fn("price", [], [p("uint256")])];
export const erc20MetaAbi = [fn("decimals", [], [p("uint8")]), fn("symbol", [], [p("string")])];
