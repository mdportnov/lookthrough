import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { loadRegistry } from "@lookthrough/adapters";
import { maskAddress } from "@lookthrough/core";
import { API_PORT } from "@lookthrough/schema";
import { createApp } from "./api.ts";
import { collectSnapshot } from "./collect.ts";
import { type Config, ConfigError, emptyConfig, loadConfig } from "./config.ts";
import { demoStoreParts, loadPresets } from "./demo.ts";
import { DEFAULT_CONFIG, REPO_ROOT } from "./paths.ts";
import { parseEvery, Scheduler } from "./schedule.ts";
import { fixedStore, openStore, type SnapshotStore } from "./store.ts";
import { WalletManager } from "./wallets.ts";

export const HOST = "127.0.0.1";

const USAGE = `usage:
  cli collect [--config <path>]
  cli serve [--demo] [--port <n>] [--config <path>] [--allow-origin <origin>]... [--collect-every <30m…24h>]
  cli wallets list [--config <path>]
  cli wallets add <address> [--label <text>] [--config <path>]
  cli wallets remove <id> [--config <path>]

Live mode reads lookthrough.config.json (git-ignored) and the RPC URL of each chain from
LOOKTHROUGH_RPC_1 / LOOKTHROUGH_RPC_8453 (or the names given in its "rpcEnv"). A chain whose variable
is not set is read through a public RPC (publicnode.com), which then sees your addresses.
A live server starts without a config too: add wallets from the app or with "cli wallets add".
--allow-origin (or LOOKTHROUGH_ALLOWED_ORIGINS, comma-separated) lets a browser app on another
origin call the API, e.g. the web dev server http://localhost:5173.
--collect-every refreshes on a schedule while serve runs (off by default: each refresh shows your
addresses to the RPC provider and to Morpho's API). It can also be switched in the app.`;

export type CliArgs = {
  command: "collect" | "serve" | "wallets" | "help";
  /** wallets: list | add | remove */
  walletsAction?: "list" | "add" | "remove";
  /** wallets add: the address; wallets remove: the wallet id */
  target?: string;
  label?: string;
  demo: boolean;
  port: number;
  config: string;
  allowedOrigins: string[];
  /** serve: scheduled refresh in minutes (spec §5.1); undefined = as in the config */
  collectEvery?: number;
};

const ORIGIN = /^https?:\/\/[a-z0-9.[\]:-]+$/i;

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    command: "help",
    demo: false,
    port: API_PORT,
    config: process.env.LOOKTHROUGH_CONFIG ?? DEFAULT_CONFIG,
    allowedOrigins: (process.env.LOOKTHROUGH_ALLOWED_ORIGINS ?? "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean),
  };
  const [command, ...rest] = argv;
  if (command === "collect" || command === "serve" || command === "wallets") args.command = command;
  else if (command && command !== "help" && command !== "--help") throw new Error(`unknown command "${command}"`);
  if (args.command === "wallets") {
    const action = rest.shift();
    if (action !== "list" && action !== "add" && action !== "remove") {
      throw new Error("wallets needs list, add <address> or remove <id>");
    }
    args.walletsAction = action;
    if (action !== "list") {
      const t = rest.shift();
      if (!t || t.startsWith("--"))
        throw new Error(`wallets ${action} needs ${action === "add" ? "an address" : "an id"}`);
      args.target = t;
    }
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--demo") args.demo = true;
    else if (a === "--label" && args.walletsAction === "add") {
      const l = rest[++i];
      if (l === undefined) throw new Error("--label needs a text");
      args.label = l;
    } else if (a === "--port") {
      const n = Number(rest[++i]);
      if (!Number.isInteger(n) || n <= 0 || n > 65535) throw new Error("--port needs a port number");
      args.port = n;
    } else if (a === "--config") {
      const p = rest[++i];
      if (!p) throw new Error("--config needs a path");
      args.config = p;
    } else if (a === "--collect-every") {
      const d = rest[++i];
      if (!d) throw new Error("--collect-every needs a duration such as 6h");
      args.collectEvery = parseEvery(d);
    } else if (a === "--allow-origin") {
      const o = rest[++i];
      if (!o || !ORIGIN.test(o)) throw new Error("--allow-origin needs an origin such as http://localhost:5173");
      args.allowedOrigins.push(o);
    } else throw new Error(`unknown option "${a}"`);
  }
  if (args.collectEvery !== undefined && (args.command !== "serve" || args.demo)) {
    throw new Error("--collect-every works only with a live serve");
  }
  if (args.demo && args.command !== "serve" && args.command !== "help") {
    throw new Error(`${args.command} has no demo mode`);
  }
  for (const o of args.allowedOrigins) if (!ORIGIN.test(o)) throw new Error(`bad origin "${o}"`);
  return args;
}

const version = (): string =>
  (JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { version: string }).version;

async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  if (args.command === "help") {
    console.log(USAGE);
    return;
  }
  if (args.command === "collect") {
    const cfg = loadConfig(args.config);
    const store = openStore(cfg.db);
    try {
      const s = await collectSnapshot(cfg, store);
      console.log(s.id);
    } finally {
      store.close();
    }
    return;
  }
  if (args.command === "wallets") {
    await walletsCommand(args);
    return;
  }
  const common = { version: version(), port: args.port, allowedOrigins: args.allowedOrigins };
  let app: ReturnType<typeof createApp>;
  if (args.demo) {
    const demo = demoStoreParts();
    const registry = demo.inputs.registry ?? { assets: [], oracles: [], curators: [] };
    app = createApp({
      ...common,
      mode: "demo",
      store: fixedStore(demo.snapshot, { history: demo.history, inputs: demo.inputs }),
      presets: loadPresets(),
      registry: () => registry,
    });
  } else {
    const cfg = liveConfig(args.config);
    const store = openStore(cfg.db);
    const wallets = walletManager(args.config, cfg, store);
    const scheduler = new Scheduler({
      everyMinutes: args.collectEvery ?? cfg.schedule?.everyMinutes ?? null,
      run: () => wallets.collect(),
      onChange: (everyMinutes) => void wallets.setSchedule(everyMinutes),
    });
    scheduler.start();
    app = createApp({
      ...common,
      mode: "live",
      store,
      wallets,
      collect: () => wallets.collect(),
      registry: () => loadRegistry(wallets.config.registryDir),
      scheduler,
      ...(cfg.apyRef !== undefined ? { apyRef: cfg.apyRef } : {}),
    });
    if (scheduler.get().everyMinutes !== null) {
      console.log(`serve: refreshing every ${scheduler.get().everyMinutes} minutes`);
    }
    console.log(
      cfg.wallets.length > 0
        ? `serve: ${cfg.wallets.length} wallet(s): ${cfg.wallets.map((w) => maskAddress(w.address)).join(", ")}`
        : `serve: no wallets yet; add one in the app or with "cli wallets add <address>"`,
    );
    for (const r of wallets.rpc()) {
      if (r.source === "public")
        console.log(`serve: chain ${r.chainId} reads through ${r.host}; set ${r.envVar} to use your own RPC`);
    }
  }
  serve({ fetch: app.fetch, port: args.port, hostname: HOST }, (info) => {
    console.log(`serve: ${args.demo ? "demo" : "live"} mode on http://${HOST}:${info.port}/api`);
  });
}

/** Live mode without a config file starts empty; the file is created on the first added wallet. */
function liveConfig(path: string): Config {
  return existsSync(path) ? loadConfig(path) : emptyConfig();
}

const walletManager = (path: string, cfg: Config, store: SnapshotStore) =>
  new WalletManager({ configPath: path, config: cfg, store, collect: (c) => collectSnapshot(c, store) });

async function walletsCommand(args: CliArgs): Promise<void> {
  const cfg = liveConfig(args.config);
  const store = openStore(cfg.db);
  try {
    const wallets = walletManager(args.config, cfg, store);
    if (args.walletsAction === "list") {
      for (const w of wallets.list()) {
        const value = w.valueUsd == null ? "—" : `$${Math.round(w.valueUsd).toLocaleString("en-US")}`;
        console.log(`${w.id}\t${w.label}\t${maskAddress(w.address)}\t${w.positions} position(s)\t${value}`);
      }
      for (const r of wallets.rpc()) console.log(`rpc: chain ${r.chainId} ${r.source} ${r.host} (${r.envVar})`);
      return;
    }
    if (args.walletsAction === "remove") {
      const r = await wallets.remove(args.target as string);
      console.log(r.snapshotId ?? "no wallets left");
      return;
    }
    for (const r of wallets.rpc()) {
      if (r.source === "public")
        console.log(`note: chain ${r.chainId} is read through the public RPC ${r.host}; it sees this address`);
    }
    const job = await wallets.add(args.target as string, args.label, (s) =>
      console.log(`${s.label}: ${s.status}${s.found != null ? ` (${s.found})` : ""}${s.error ? ` — ${s.error}` : ""}`),
    );
    if (job.status !== "done" || !job.result) throw new ConfigError(job.error?.message ?? "adding the wallet failed");
    for (const d of job.result.discovered) {
      console.log(
        `  ${d.label}\t${d.valueUsd == null ? "unpriced" : `$${Math.round(d.valueUsd).toLocaleString("en-US")}`}`,
      );
    }
    console.log(`added ${job.result.wallet.id}; snapshot ${job.result.snapshotId}`);
  } finally {
    store.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const envFile = join(REPO_ROOT, ".env.local");
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof ConfigError || e instanceof Error ? `error: ${e.message}` : String(e));
    if (!(e instanceof ConfigError)) console.error(USAGE);
    process.exit(1);
  });
}
