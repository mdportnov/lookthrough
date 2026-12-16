# Lookthrough

**See what your DeFi deposits actually depend on, and what you'd lose if one piece broke.**

Lookthrough is an open-source, self-hosted, read-only risk dashboard for people who **lend** stablecoins in DeFi (Aave, Morpho vaults, ERC-4626 vaults). It turns a wallet into one dependency graph:

```
wallet → position → vault / pool → market → collateral → what backs the collateral → oracle · curator · chain
```

On top of that graph it computes:

- **Look-through exposure.** Exposure across the whole portfolio, broken down by protocol, venue, chain, collateral, issuer, oracle and curator. One dependency reached through five positions shows up once, with its real total.
- **Exit ladder.** How much of _your_ position you can withdraw now, in 24h, in 7d and in 30d, given the free liquidity of the pool.
- **Stress.** Shock any node (a collateral drops 80%, USDC depegs, an oracle fails, a vault is exploited) and watch the loss travel hop by hop to your money. Results come as a range (low · value · high) with an explicit "not modelled" list.
- **Provenance.** Every number opens to its receipt: chain, block, contract and function, or the API URL, or the registry entry, or the formula and its inputs.

Why it exists: in November 2025 Stream Finance's xUSD collapsed and left about $285M of linked debt across lending markets, plus indirect exposure through other synthetic dollars. Depositors of ordinary "USDC vaults" could not see that their money ended up backed by xUSD. Pool pages, including DefiLlama's Risk pages, look at one pool at a time. Lookthrough looks at **your whole portfolio**, locally and reproducibly.

> Status: **phase 1, integrated.** The engine, local API and web UI work end to end. The static demo runs the stress engine in your browser, and the same UI runs against the local API. Still open: a live run on a real wallet. Not financial advice. Lookthrough shows facts and mechanics, never recommendations.

## How it works

```mermaid
flowchart LR
  subgraph sources["Sources (read-only)"]
    RPC["EVM RPC<br/>Ethereum · Base<br/>multicall, one block per chain"]
    MORPHO["Morpho REST API"]
    REG["registry/*.yaml<br/>asset backing · oracles · curators"]
  end

  subgraph engine["Engine (TypeScript)"]
    AD["@lookthrough/adapters<br/>aave-v3 · morpho v1/v2 · erc4626 · erc20"]
    CORE["@lookthrough/core<br/>graph · exposure · exit · stress<br/>pure, no I/O"]
  end

  subgraph app["Apps"]
    SRV["@lookthrough/server<br/>CLI + local API on 127.0.0.1<br/>SQLite snapshots"]
    WEB["@lookthrough/web<br/>Overview · Exposure Map<br/>Stress Lab · Position"]
  end

  SCHEMA[["@lookthrough/schema<br/>zod contract shared by all"]]

  RPC --> AD
  MORPHO --> AD
  REG --> AD
  AD -- CollectInputs --> CORE
  CORE -- Snapshot / StressResult --> SRV
  SRV -- "/api/*" --> WEB
  SCHEMA -.-> AD & CORE & SRV & WEB
```

1. **Collect.** Adapters read every configured position at a single pinned block per chain and record a `Fact` with its source for each number. A failing source marks only its own position; the rest still collect.
2. **Build.** The core turns those inputs plus the registry into a `Snapshot`: the risk graph, positions with exit ladders, exposure on 8 axes, totals and signals.
3. **Store and serve.** The server keeps snapshots in SQLite and serves them, plus stress runs, on a local-only API.
4. **Explore.** The web app renders the graph as a sankey, animates stress waves along it and lets you click any number down to its source.

A more detailed walkthrough (package graph, data model, algorithms, stress pipeline, security model, tests) is in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Repository layout

```
packages/
  schema/      zod schemas + inferred types + JSON Schema export (the frozen contract)
  core/        pure engine: graph, look-through exposure, exit ladder, stress (no I/O, no node:*)
  adapters/    on-chain and HTTP readers: viem multicall, Morpho REST, Aave v3, ERC-4626, ERC-20
apps/
  server/      CLI (collect, serve) and local HTTP API (Hono, node:sqlite)
  web/         React + Vite + Tailwind 4 UI ("Lens" design direction)
registry/      assets.yaml · oracles.yaml · curators.yaml (CC BY 4.0, PR-editable)
fixtures/
  demo/        synthetic $100,000 portfolio, stress presets and expected results
  recorded/    recorded public RPC/HTTP responses for offline contract tests
scripts/       check-privacy.mjs, fixtures-check.mjs
docs/          PRD.md (RU), ARCHITECTURE.md, design-direction.md, contract-changes.md
```

## Quick start (demo, no keys, no network)

Requires Node 22 and pnpm (via [mise](https://mise.jdx.dev)).

```bash
pnpm install --frozen-lockfile
pnpm --filter @lookthrough/server exec tsx src/cli.ts serve --demo --port 8787   # stays in the foreground
```

`serve` keeps running until Ctrl+C, so send requests from a second terminal (in the repo root):

```bash
curl http://127.0.0.1:8787/api/health
curl http://127.0.0.1:8787/api/snapshot
curl -X POST http://127.0.0.1:8787/api/stress -H 'content-type: application/json' \
  -d @fixtures/demo/presets.yusd-collapse.request.json
sed 's/"demo"/"latest"/' fixtures/demo/presets.yusd-collapse.request.json |
  curl -X POST http://127.0.0.1:8787/api/stress -H 'content-type: application/json' -d @-
```

`snapshotId` is a snapshot id or `latest` (the newest stored snapshot).

Web UI, same demo with no server: the stress engine runs in a Web Worker, so every slider position gives an exact result.

```bash
pnpm --filter @lookthrough/web build     # static site in apps/web/dist
pnpm --filter @lookthrough/web preview   # http://localhost:4317, or serve apps/web/dist with any static server
```

The static build uses hash URLs (`/#/position/aave-usdc`) and relative asset paths, so it opens from any plain file server (`npx serve`, `python3 -m http.server`, GitHub Pages under a sub-path) with no SPA fallback, and every deep link survives a reload. Old clean links to `/map`, `/stress` and `/position` forward to their hash routes. `vite dev` keeps clean URLs; set `VITE_ROUTER=browser` at build time only for a host that rewrites unknown paths to `index.html`.

Web UI against the local API:

```bash
VITE_DATA_SOURCE=http pnpm dev    # serve --demo on :8787 + Vite on :5173, /api proxied to the server
```

`VITE_DATA_SOURCE` selects the source. `local` is the default: bundled demo plus the engine in a worker. `http` uses the API, at `VITE_API_URL` or the dev proxy. `fixture` uses frozen preset results only.

The demo portfolio is synthetic. The "Hightide" vault, `yUSD-demo` and `rUSD-demo` are fictional, and every number is made up. Placeholder addresses such as `0x2222…2222` are labelled "(demo address)" or "(fictional)".

## Running on your own wallet

1. Copy `lookthrough.config.example.json` to `lookthrough.config.json` (git-ignored) and list your wallets and positions. Supported: `aave-v3` (by underlying asset), `morpho-vault-v1`, `morpho-vault-v2`, `erc4626` (by vault) and `erc20` (by token), on Ethereum (1) and Base (8453).
2. Put RPC URLs in the environment, never in the config: `LOOKTHROUGH_RPC_1`, `LOOKTHROUGH_RPC_8453` (or the names you set in `rpcEnv`). A chain without a URL is reported as a failed source.
3. Collect and serve:

```bash
pnpm --filter @lookthrough/server collect   # one pinned block per chain → snapshot in lookthrough.db
pnpm --filter @lookthrough/server start     # live API in the foreground; POST /api/collect takes a new snapshot
```

The database runs in WAL mode with a 5 s busy timeout, so `collect` can write while `start` serves. Every snapshot is validated before it is stored and again when it is read.

Your addresses never leave your machine except as calls to your own RPC and the public Morpho API. `lookthrough.db` is created with mode 0600; keep `lookthrough.config.json` at 0600 too (`chmod 600 lookthrough.config.json`), the CLI warns otherwise. Logs mask wallets as `0x1234…abcd`. There is no telemetry.

## Local API

| Method and path          | Returns                                                                   |
| ------------------------ | ------------------------------------------------------------------------- |
| `GET /api/health`        | `{ ok, version, mode: "demo" \| "live", lastSnapshotAt }`                 |
| `GET /api/snapshot`      | latest `Snapshot`                                                         |
| `GET /api/snapshots`     | `{ items: { id, asOf, valueUsd }[] }`                                     |
| `GET /api/snapshots/:id` | `Snapshot`                                                                |
| `GET /api/presets`       | `{ items: StressPreset[] }`, built from the latest snapshot in live mode  |
| `POST /api/stress`       | `StressResult` for a `StressRequest` body; `snapshotId` may be `"latest"` |
| `POST /api/collect`      | `{ snapshotId }` (live mode only)                                         |

The server binds to `127.0.0.1` (port 8787) and is hardened against DNS rebinding and CSRF:

- a non-local `Host` gets 421;
- a POST from a foreign `Origin` or a cross-site fetch gets 403;
- a non-JSON POST gets 415, and a body over 64 KB gets 413;
- CORS headers go only to origins you allow with `--allow-origin` or `LOOKTHROUGH_ALLOWED_ORIGINS`.

`pnpm --filter @lookthrough/server dev` allows the Vite dev server on port 5173.

## Development

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm lint && pnpm test
pnpm fixtures:check     # rebuilds the demo snapshot and all stress presets with the engine, compares to fixtures
pnpm check:privacy      # fails on any line from your local .private-denylist or an unlisted 40-hex address
node scripts/install-git-hooks.mjs   # opt-in: run check:privacy as a git pre-commit hook
pnpm --filter @lookthrough/web exec playwright install chromium
pnpm --filter @lookthrough/web e2e        # static build on a plain file server, engine in a Web Worker
pnpm --filter @lookthrough/web e2e:http   # same scenarios against serve --demo (started and stopped for you)
pnpm --filter @lookthrough/adapters record   # re-record fixtures/recorded from public endpoints
```

`check:privacy` scans every tracked or staged file, including files with NUL bytes (scanned as latin1), for 40-hex addresses with or without `0x`, in any case, and inside ABI calldata words. Addresses must be in `fixtures/allowlist-addresses.txt` with a documented source; public contracts that only appear inside the recorded chain data are listed in the generated `fixtures/allowlist-recorded.txt` (`node scripts/allowlist-recorded.mjs`, refuses an unlisted account argument of a user-scoped call) and are accepted only in `fixtures/recorded/**`. The pre-commit hook is never installed for you.

The contract in `packages/schema` and `fixtures/demo` is frozen. Changes go through `docs/contract-changes.md`.

Contributions that help most:

- **Registry entries.** What backs an asset, with a source link.
- **Adapters for new protocols.** One file implementing the `Adapter` interface, plus recorded fixtures.

## Roadmap

- **Phase 1:** graph, exposure, exit ladder, aggregate stress, 4 screens, demo and self-host.
- **Phase 2:**
  - a replay of the xUSD incident on archive data;
  - a break-even threshold instead of invented probabilities;
  - a future graph from pending curator actions;
  - realized vs. advertised yield.
- **Phase 3:** run-on-the-vault simulation, whale outflow radar, change-point detection.

## License

Code: Apache-2.0 (see `LICENSE`). Registry entries and incident datasets: CC BY 4.0.
