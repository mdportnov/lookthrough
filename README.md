<p align="center">
  <img src="docs/assets/logo.svg" width="96" alt="Lookthrough logo" />
</p>

<h1 align="center">Lookthrough</h1>

<p align="center">
  <b>See what your stablecoin yield actually stands on.</b><br/>
  A self-hosted, read-only risk dashboard for people who lend stablecoins in DeFi.<br/>
  It follows every dollar through vaults, markets, collateral and oracles, and tells you what could break.
</p>

<p align="center">
  <a href="https://github.com/mdportnov/lookthrough/actions/workflows/ci.yml"><img src="https://github.com/mdportnov/lookthrough/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/data-CC%20BY%204.0-lightgrey.svg" alt="Data: CC BY 4.0" />
  <img src="https://img.shields.io/badge/read--only-no%20keys%2C%20no%20signing-0d9488" alt="Read-only" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Node-22-339933?logo=node.js&logoColor=white" alt="Node 22" />
  <img src="https://img.shields.io/badge/viem-2-1E1E20" alt="viem" />
  <img src="https://img.shields.io/badge/SQLite-node%3Asqlite-044a64?logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/chains-Ethereum%20%7C%20Base-627EEA?logo=ethereum&logoColor=white" alt="Chains" />
</p>

<p align="center">
  <img src="docs/assets/overview.png" alt="Overview screen on the demo portfolio" width="100%" />
</p>

---

## Why Lookthrough

A "USDC vault at 7%" is rarely just USDC. Your deposit is lent to markets, the markets take collateral,
the collateral is often another yield token backed by something else, and every hop has an oracle and
a curator who can change the rules. Portfolio trackers show balances; protocol dashboards show one protocol.
None of them shows the whole chain for **your** money.

Lookthrough builds that chain as a graph,

```
wallet → position → vault / pool → market → collateral → backing → oracle · curator · chain
```

and answers the questions a lender actually has:

- **What does my money depend on?** Look-through exposure on 8 axes (venue, collateral, issuer, oracle, curator, chain, …), with concentration measured rather than eyeballed.
- **Can I get out?** An exit ladder per position: now, 24 h, 7 d, 30 d, including withdrawal queues and vault liquidity.
- **What would it cost me if X breaks?** Stress scenarios computed through the graph, with honest results: an exact number, a range, an upper bound, or "not modelled". Never a fake point.
- **Is the extra yield worth it?** Break-even: how many months of yield a scenario eats, and how rare it must be to pay off. It is not a probability, and the app says so.
- **What is about to change?** Pending curator actions applied to your exposure ("in 3 days this cap can rise to $N"), plus "what changed since yesterday".
- **Would it have warned me?** A replay of the Stream xUSD collapse (November 2025) on recorded on-chain data, with the rules frozen in git before the data was collected, and an explicit list of what it would have missed.

Every number has a receipt: click it and see the contract call, API response or registry entry it came from.

## Screens

<table>
  <tr>
    <td width="50%"><img src="docs/assets/exposure.png" alt="Exposure map" /><br/><b>Exposure</b>: every dollar followed to what it stands on.</td>
    <td width="50%"><img src="docs/assets/stress.png" alt="Stress" /><br/><b>Stress</b>: pick something that could break, see how the loss travels.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/assets/replay.png" alt="Incident replay" /><br/><b>Replay</b>: what Lookthrough would have shown during Stream xUSD.</td>
    <td width="50%"><img src="docs/assets/changes.png" alt="Changes" /><br/><b>Changes</b>: value over time, what moved, what is scheduled.</td>
  </tr>
</table>

Every metric and control has a **?** that explains what it is, how it is computed and how to read it.
The Guide page collects them into a glossary.

## Quick start

Requires **Node 22** and **pnpm**. With [mise](https://mise.jdx.dev) both come from `.mise.toml`.

```sh
git clone https://github.com/mdportnov/lookthrough.git
cd lookthrough
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://localhost:5173**. This is the demo: a fictional $100,000 portfolio with made-up vaults
(`Hightide`, `yUSD-demo`), no keys and no network. Everything works, including stress and replay.

## Run it on your own wallet

Lookthrough never asks for a private key and never signs anything. It only reads public chain state.

**1. Describe your positions**, or skip this and let the app discover them (step 3).

```sh
cp lookthrough.config.example.json lookthrough.config.json
chmod 600 lookthrough.config.json
```

Supported position types: `aave-v3` (by underlying asset), `morpho-vault-v1`, `morpho-vault-v2`,
`erc4626` and `erc20`, on Ethereum (1) and Base (8453). Fluid, Maple, Sky and Lido positions are read
through `erc4626` / `erc20` plus registry metadata.

**2. Add your RPC endpoints** (optional, recommended).

```sh
cp .env.example .env.local     # git-ignored, loaded automatically by the server
```

Without your own endpoints Lookthrough falls back to public RPC (publicnode). That works, but the
provider sees which address you query; the data-health panel in the app says so.

**3. Start.**

```sh
pnpm --filter @lookthrough/server collect   # first snapshot → lookthrough.db
pnpm live                                   # API on 127.0.0.1:8787 + UI on http://localhost:5173
```

In the UI, **Wallets → Add wallet** discovers positions for any address (Aave reserves, Morpho vaults,
registry ERC-4626 / ERC-20 tokens) and shows progress stage by stage. From the terminal:
`pnpm --filter @lookthrough/server exec tsx src/cli.ts wallets add <address>`.

For fresh data without pressing Refresh, `serve --collect-every 6h` takes snapshots on a schedule.
It is off by default, because each refresh is a set of RPC calls about your address.

## What stays on your machine

| Data                                    | Where it lives                                                          | In git  |
| --------------------------------------- | ----------------------------------------------------------------------- | ------- |
| Wallets and positions                   | `lookthrough.config.json` (mode 0600)                                   | ignored |
| RPC URLs and keys                       | `.env.local`                                                            | ignored |
| Snapshots and history                   | `lookthrough.db` (SQLite, mode 0600)                                    | ignored |
| Replay frames                           | `fixtures/incidents/*/frames/`, rebuilt offline from `recorded.json.gz` | ignored |
| Your own denylist for the privacy check | `.private-denylist`                                                     | ignored |

- The API binds to `127.0.0.1` only and rejects DNS rebinding and cross-site requests (non-local `Host` → 421, foreign `Origin` → 403, non-JSON body → 415, body over 64 KB → 413).
- Logs mask addresses as `0x1234…abcd`. Provider error text is never stored, since it can contain RPC keys.
- On-chain token symbols are treated as untrusted input and sanitized before they reach the UI.
- No telemetry, no accounts, no backend of ours.

`pnpm check:privacy` fails on any line of your local `.private-denylist` and on any 40-hex address that
is not listed in `fixtures/allowlist-addresses.txt` with a public source. CI runs it on every push;
`node scripts/install-git-hooks.mjs` runs it before every commit.

## How it works

```mermaid
flowchart LR
  subgraph sources["Sources (read-only)"]
    RPC["EVM RPC<br/>multicall, one block per chain"]
    API["Protocol APIs<br/>Morpho · Fluid · Maple · DefiLlama"]
    REG["registry/*.yaml<br/>backing · oracles · curators"]
  end
  subgraph engine["Engine"]
    AD["adapters<br/>aave-v3 · morpho v1/v2 · erc4626 · erc20"]
    CORE["core (pure)<br/>graph · exposure · exit · stress<br/>yield · break-even · future · diff · replay"]
  end
  subgraph app["Apps"]
    SRV["server<br/>CLI + local API · SQLite"]
    WEB["web<br/>React UI · engine in a Web Worker"]
  end
  RPC --> AD
  API --> AD
  REG --> AD
  AD -- CollectInputs --> CORE
  CORE -- Snapshot --> SRV
  SRV -- /api --> WEB
```

1. **Collect.** Adapters read every position at one pinned block per chain; each number becomes a `Fact` with its source. A failing source affects only its own position.
2. **Build.** The pure core turns the inputs plus the registry into a `Snapshot`: risk graph, exit ladders, exposure, yield, signals.
3. **Serve.** The server stores snapshots in SQLite and serves them, along with stress runs, history, future projections and replays, on a local API.
4. **Explore.** The web app renders it. In the static demo build the same engine runs in a Web Worker, so no server is needed.

The full picture (package graph, data model, algorithms with formulas, stress pipeline, security model)
is in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**. Product decisions are in [docs/PRD.md](docs/PRD.md) (RU),
the UI spec in [docs/redesign.md](docs/redesign.md), phase 2 in [docs/phase2-spec.md](docs/phase2-spec.md),
and every contract change in [docs/contract-changes.md](docs/contract-changes.md).

## Repository layout

```
packages/
  schema/      zod contract shared by everything (+ JSON Schema export)
  core/        pure engine: graph, exposure, exit, stress, yield, break-even, future, diff, replay
  adapters/    on-chain and HTTP readers (viem multicall, Morpho, Aave v3, ERC-4626, Fluid, Maple, DefiLlama)
apps/
  server/      CLI (collect, serve, wallets) and the local HTTP API (Hono, node:sqlite)
  web/         React 19 + Vite + Tailwind 4 UI
registry/      what backs each asset, oracles, curators (CC BY 4.0, PR-editable)
fixtures/
  demo/        synthetic $100k portfolio, presets, history, expected results
  recorded/    recorded public responses for offline adapter tests
  incidents/   replay datasets: Stream xUSD, Nov 2025 (CC BY 4.0)
scripts/       privacy check, fixtures check, incident recorder and replay check
docs/          architecture, PRD, design specs, contract changes
```

## Local API

| Method and path                                                                          | Returns                                                           |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `GET /api/health`                                                                        | mode, version, last snapshot, wallet count                        |
| `GET /api/snapshot` · `/api/snapshots` · `/api/snapshots/:id`                            | latest snapshot, list, one snapshot                               |
| `GET /api/presets` · `POST /api/stress`                                                  | suggested scenarios; result of a scenario                         |
| `POST /api/breakeven`                                                                    | months of yield a scenario costs, break-even frequency, threshold |
| `GET /api/timeline` · `GET /api/diff`                                                    | value over time; what changed between two snapshots               |
| `GET /api/future`                                                                        | exposure after pending curator actions                            |
| `GET` / `PUT /api/schedule`                                                              | scheduled collection                                              |
| `GET` / `POST /api/wallets` · `DELETE /api/wallets/:id` · `GET /api/wallets/jobs/:jobId` | wallets and discovery jobs                                        |
| `POST /api/collect`                                                                      | take a snapshot now (live mode)                                   |
| `GET /api/replays` · `/api/replays/:id`                                                  | incident replays                                                  |

## Development

```sh
pnpm typecheck && pnpm lint && pnpm test   # test also rebuilds replay frames offline
pnpm fixtures:check                        # engine output vs. frozen demo fixtures
pnpm replay:check stream-xusd-2025-11      # replay is deterministic and its rules predate the data
pnpm check:privacy
pnpm --filter @lookthrough/web exec playwright install chromium
pnpm --filter @lookthrough/web e2e         # static build, engine in a Web Worker
pnpm --filter @lookthrough/web e2e:http    # same scenarios against serve --demo
```

The contract in `packages/schema` is frozen per phase; changes go through `docs/contract-changes.md`.

Contributions that help most:

- **Registry entries**: what backs an asset, with a source link.
- **Adapters**: one file implementing the `Adapter` interface, plus recorded fixtures.
- **Incident datasets**: a recorded, sourced replay of a real event.

## Roadmap

- [x] **Phase 1**: risk graph, look-through exposure, exit ladder, stress with honest ranges, demo and self-host.
- [x] **Phase 2**: realised vs. stated yield, break-even, future graph from pending curator actions, history and diffs, Stream xUSD replay.
- [ ] **Phase 3**: run-on-the-vault simulation, whale outflow radar, change-point detection, alerts.

## License

Code: [Apache-2.0](LICENSE). Registry entries and incident datasets: CC BY 4.0.

Lookthrough is a research tool, not financial advice. It reads public data and can be wrong;
every number links to its source so you can check it.
