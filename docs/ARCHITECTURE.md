# Lookthrough — Architecture

This document explains how Lookthrough is built: packages and their boundaries, the data model, the algorithms, the stress pipeline, the API and security model, and how everything is tested. The product rationale lives in [PRD.md](PRD.md) (Russian), decisions taken while implementing the contract in [contract-changes.md](contract-changes.md), and the visual system in [design-direction.md](design-direction.md).

## 1. Principles that shape the code

| Principle | How it shows up in code |
|---|---|
| Numbers are computed by code, deterministically | `@lookthrough/core` is pure: same `CollectInputs` + registry + `now` → same `Snapshot`. No LLM anywhere in the pipeline. |
| Every number has a receipt | Every value is a `Fact` with a typed `Source` (`rpc`, `http`, `registry`, `derived`, `assumption`, `fixture`). Derived facts list the fact ids they were computed from. |
| Honest uncertainty | Numeric results are triples `{ v, low, high }`. Each fact has a `confidence`. Stress returns `notModelled[]` and echoes its assumptions. |
| Read-only, local-first | Only addresses are configured, never keys. The server binds to `127.0.0.1`. RPC URLs come from env vars. Logs mask wallets. There is no telemetry. |
| One contract, many consumers | `@lookthrough/schema` (zod) is the single source of types for adapters, core, server and web. Every API response is validated against it on both ends. |

## 2. Package graph

```mermaid
flowchart TB
  schema["@lookthrough/schema<br/><i>zod schemas · types · invariants · JSON Schema</i>"]
  core["@lookthrough/core<br/><i>graph · exposure · exit · stress</i><br/>pure: no node:*, no viem, no network"]
  adapters["@lookthrough/adapters<br/><i>rpc (viem multicall) · http · registry loader</i><br/>aave-v3 · morpho · erc4626 · erc20 · prices"]
  server["@lookthrough/server<br/><i>cli · collect · store (node:sqlite) · api (Hono)</i>"]
  web["@lookthrough/web<br/><i>React · Vite · Tailwind 4 · d3 · motion</i>"]
  registry[("registry/*.yaml")]
  fixtures[("fixtures/demo<br/>fixtures/recorded")]

  schema --> core
  schema --> adapters
  schema --> server
  schema --> web
  core --> server
  adapters --> server
  core -. "runStress only,<br/>inside a Web Worker" .-> web
  registry --> adapters
  fixtures --> server
  fixtures --> web
```

Ownership rules (enforced by review and, for `core`, by a purity test):

- `schema` and `fixtures/demo` are **frozen**. They change only through an entry in `contract-changes.md`.
- `core` imports only `schema`. `packages/core/test/purity.test.ts` fails if it imports `node:*`, `viem` or network modules. This lets the same engine run in Node and in the browser.
- `web` imports `schema`, and `core` only inside its stress Web Worker (`src/data/stress.worker.ts`), where `runStress` produces stress results. The rest of the UI renders numbers and never computes financial figures; only formatting, display sums and display ordering are allowed.

## 3. End-to-end data flow

```mermaid
sequenceDiagram
  autonumber
  participant CLI as server CLI / POST /api/collect
  participant AD as adapters.collect()
  participant RPC as EVM RPC (per chain)
  participant HTTP as Morpho REST
  participant CORE as core.buildSnapshot()
  participant DB as SQLite (snapshots)
  participant API as Hono API
  participant WEB as Web UI

  CLI->>AD: wallets + positions (config), registry, rpc(chainId)
  AD->>RPC: getBlockNumber → pin block per chain
  par every position in parallel
    AD->>RPC: multicall at pinned block (balances, convertToAssets, reserve data…)
    AD->>HTTP: allocations, withdrawal-options, markets/state (Morpho)
  end
  Note over AD: every number → Fact{source}<br/>a failing source → SourceHealth.ok=false,<br/>flag source-error, others continue
  AD-->>CLI: CollectInputs
  CLI->>CORE: buildSnapshot(inputs, registry, now)
  CORE-->>CLI: Snapshot (graph, positions, exposure, totals, status, facts, sources)
  CLI->>DB: insert snapshots(id, as_of, value_usd, body_json)
  WEB->>API: GET /api/snapshot, GET /api/presets
  API->>DB: latest
  API-->>WEB: Snapshot (zod-validated in the client)
  WEB->>API: POST /api/stress {snapshotId, shocks, assumptions}
  API->>CORE: runStress(snapshot, request)
  CORE-->>API: StressResult (positions, totals, trace, notModelled)
  API-->>WEB: StressResult → loss wave animation
```

In **demo mode** (`serve --demo`) steps 1–7 are skipped: the server serves `fixtures/demo/snapshot.json` and still runs real stress through `core`. The web app can also run with no server at all: the default `VITE_DATA_SOURCE=local` bundles the demo snapshot and runs `core.runStress` in a Web Worker.

## 4. Collection layer (`@lookthrough/adapters`)

An adapter is a single function:

```ts
type Adapter<S extends PositionSpec> = (spec: S, ctx: AdapterContext) => Promise<AdapterOutput>;
// ctx: chainId, rpc (pinned-block multicall client), http (retrying client), facts (FactBook),
//      prices (PriceBook), registry, wallet, log
```

| Adapter | Spec key | Reads | Exit data |
|---|---|---|---|
| `aave-v3` | underlying asset | aToken balance, reserve data and configuration, paused/frozen flags, reserve collateral base (pro-rata, `confidence: estimate`) | free = underlying balance held by the aToken |
| `morpho-vault-v1` / `-v2` | vault | share balance → assets, vault allocations, markets (supply, borrow, collateral, LLTV, oracle), pending cap and adapter changes | V2: `idle + liquidity adapter` from `/withdrawal-options`; V1: liquidity of the withdraw queue markets |
| `erc4626` | vault | `balanceOf`, `convertToAssets`, `totalAssets`, `maxWithdraw`; backing from the registry | `maxWithdraw` |
| `erc20` | token | `balanceOf`, price | instant |

Supporting pieces:

- **`rpc.ts`** is a viem client that pins one block per chain per snapshot and batches calls through Multicall3. It also has `recordingRequest` / `replayRequest` for offline tests. Its JSON-RPC transport retries network errors, timeouts, HTTP 429/5xx and JSON-RPC rate-limit codes (`-32005` and similar) with exponential backoff; other 4xx and JSON-RPC errors fail at once. Errors are structured (`RpcError.info = { kind: http | jsonrpc | network | timeout | decode, status?, rpcCode?, message }`) and the message comes from a fixed table keyed by kind, HTTP status or JSON-RPC code. Text sent by the provider is never kept: it can echo the RPC URL and its key in forms (query values, userinfo, case changes, zero-width characters) no redaction catches reliably, so nothing of it reaches facts, `SourceHealth`, SQLite, the API or the logs. viem's own retries are off, so attempts do not multiply.
- **Failure semantics.** A value an adapter cannot read is unknown, never a default: a failed `decimals()` fails the source instead of assuming 18; a failed Aave `getPaused` makes free liquidity unknown and adds a failed source `aave-v3-paused:{chain}:{aToken}`; an inactive Aave reserve counts as paused (exit 0), a frozen one still allows withdrawals. Morpho V1 free liquidity is unknown when any withdraw-queue part is unknown. One failing Morpho market request fails only that market: its allocation stays (counted as unallocated) and the vault gets a failed source `morpho-markets:{chain}:{vault}`. A V2 market reached through several adapters is one allocation with the summed `allocated_assets`.
- **`http.ts`** is a fetch client with retries and backoff that stamps each response into provenance (`url`, `jsonPath`, `fetchedAt`). `replayFetch` serves the same data from recordings.
- **`prices.ts`** is the `PriceBook`, giving USD prices with their own facts.
- **`registry.ts`** loads and validates `registry/*.yaml`. It checks the schema, duplicates, that the backing shares of an asset sum to at most 1, and that backing targets exist.

Adding a protocol means one new adapter file plus a recorded fixture and a contract test. Nothing else changes.

## 5. Data model

### 5.1 Snapshot

```mermaid
classDiagram
  class Snapshot {
    schemaVersion "1.0"
    id
    asOf
    synthetic: bool
    wallets[]
    blocks: chainId → block
    totals: valueUsd · withdrawableNowUsd · statedApy
    status: level ok|attention|alarm · signals[]
  }
  class Graph {
    nodes[]
    edges[]
  }
  class GraphNode {
    id · type · label
    chainId · address · symbol
    usd (look-through $)
    depth (sankey column, -1 = side)
    flags[]
    attrs: protocol · assetKind · oracleKind · tvl · supply · borrow · collateral · utilization · lltv · urls
  }
  class GraphEdge {
    id = kind:from>to
    kind · mode allocation|dependency
    share (allocation only)
    usd
    backEdge: bool
  }
  class Position {
    id · protocol · chainId · valueUsd
    exit: ladder now/24h/7d/30d · positionToFree
    composition[] · pending[]
  }
  class ExposureAxis {
    axis (8)
    rows[]: nodeId · usd · share · paths[top 3]
    HHI · N_eff (partition axes only)
  }
  class Fact {
    id · value · unit · asOf · confidence
    source: rpc|http|registry|derived|assumption|fixture
  }
  class SourceHealth {
    id · ok · error
  }

  Snapshot *-- Graph
  Graph *-- GraphNode
  Graph *-- GraphEdge
  Snapshot *-- Position
  Snapshot *-- ExposureAxis
  Snapshot *-- Fact : facts by id
  Snapshot *-- SourceHealth
```

### 5.2 The risk graph

Node types and their sankey columns (`depth`):

```
wallet(0) → position(1) → venue(2) → market(3) → asset(4) → backing(5+)
side nodes (depth −1): oracle · curator · issuer · chain · protocol · opaque
```

Edges come in two kinds, and the difference matters for the math:

| Mode | Kinds | Carries | Meaning |
|---|---|---|---|
| **allocation** | `holds`, `deposits_into`, `allocates_to`, `backed_by` | `usd(parent) × share` | money flows down and splits |
| **dependency** | `denominated_in`, `collateralized_by`, `priced_by`, `issued_by`, `curated_by`, `runs_on`, `lives_on` | `usd(parent)` in full | money depends on something; no split |

```mermaid
flowchart LR
  W((wallet)) -- holds --> P1[position:<br/>hightide-usdc]
  P1 -- deposits_into --> V[venue:<br/>Hightide vault]
  V -- "allocates_to 40%" --> M1[market:<br/>yUSD / USDC]
  V -- "allocates_to 30%" --> M2[market:<br/>sUSDS / USDC]
  V -- "allocates_to 10%" --> IDLE[idle]
  M1 -- collateralized_by --> A1[asset: yUSD]
  A1 -- "backed_by 60%" --> OP[opaque:<br/>offchain fund]
  A1 -- "backed_by 40%" --> A2[asset: rUSD]
  A2 -. "backed_by 50%<br/>backEdge → loop flag" .-> A1
  M1 -- priced_by --> O1{{oracle: fixed}}
  V -- curated_by --> C{{curator}}
```

- **Loops** such as yUSD ↔ rUSD are detected. The closing edge is marked `backEdge: true` and excluded from the sankey layout (drawn as an arc), and both nodes get the `loop` flag. Traversal always terminates, and `backed_by` expands to at most 4 levels.
- **Idle and unallocated** dollars of a venue get an explicit `allocates_to` edge into its denomination asset with `attrs.role: "idle"` and `share = 1 − Σ market shares` (P-W1). The map draws it as a ribbon; the look-through walk ignores it (tree edges into non-tree nodes), so exposure and stress are unaffected.
- **Unknown assets** get a single `backed_by → opaque` edge with share 1 and the `unknown-backing` flag. If the collector read the token's `symbol()` (`CollectInputs.tokens`, C-16), the label reads `SYM? (unregistered 0x1234…abcd)`. The symbol is treated as untrusted: printable ASCII only, at most 16 chars, dropped on a case-insensitive clash with a registry symbol, and never copied into `GraphNode.symbol`, so it can never pick up a branded icon. Every untrusted label (on-chain `symbol()` and `name()`, Morpho REST vault names) goes through the same `sanitizeLabel` in `core/labels.ts` at the adapter boundary: control and bidi characters are stripped, homoglyphs reject the label, length is capped, and market labels are built only from sanitized parts (C-19).
- **Flags:** `loop`, `unknown-backing`, `stale-registry` (review older than 90 days), `fixed-oracle`, `nav-oracle`, `paused`, `frozen`, `pending-change`, `source-error`, `pooled-estimate`.

### 5.3 Provenance

```mermaid
flowchart LR
  F1["Fact position.hightide.valueUsd<br/>= 20,000 · exact"]
  F2["Fact vault.shares<br/>source: rpc · chain 1 · block N<br/>to 0x… · balanceOf(0x…)"]
  F3["Fact vault.sharePrice<br/>source: rpc · convertToAssets"]
  F4["Fact price.USDC<br/>source: rpc · Chainlink latestRoundData"]
  F1 -- "derived: shares × sharePrice × price" --> F2 & F3 & F4
```

The UI resolves any displayed number to its `Fact` and walks `derived.inputs` down to raw sources. Confidence combines as "worst of inputs" (`exact` > `estimate` > `bound`).

### 5.4 Registry

`registry/assets.yaml` describes, per `(chainId, address)`:
- `kind` (`fiat-stable`, `crypto-stable`, `synthetic`, `lst`, `wrapped`, `vault-share`, `rwa`, `other`);
- `issuer`;
- `backing[]` with shares;
- the source URL and `reviewedAt`.

`oracles.yaml` maps an oracle to its type (`market`, `nav`, `fixed`, `composite`) and provider; `curators.yaml` maps an address to a name. The registry is the main community contribution point and is licensed CC BY 4.0. Without it a case like xUSD cannot be caught: the chain sees "USDC vault → market with collateral X", and only the registry knows what X is backed by.

## 6. Algorithms (`@lookthrough/core`)

### 6.1 Build (`buildSnapshot`)

```mermaid
flowchart LR
  IN[CollectInputs] --> G[graph.ts<br/>nodes + edges from positions,<br/>venues, markets, registry]
  REG[(registry)] --> G
  G --> LT[exposure.ts lookThrough<br/>propagate $ top-down]
  LT --> AX[buildExposure<br/>8 axes, HHI, N_eff, top paths]
  G --> EX[exit.ts buildExit<br/>ladder per position]
  AX & EX --> SIG[status + signals]
  SIG --> SNAP[Snapshot]
```

### 6.2 Look-through exposure (A1)

Dollars propagate from `wallet` downward in topological order of the allocation subgraph, skipping back-edges:

```
usd(child) += usd(parent) × share      allocation edge
usd(dep)   += usd(parent)              dependency edge (no split)
```

A dollar that reaches the same node by two paths is counted once. There are 8 axes of two kinds:

| Kind | Axes | Rows sum to | Concentration |
|---|---|---|---|
| **partition** | `protocol`, `venue`, `denomination`, `chain` | 100% of the portfolio | `HHI = Σ sᵢ²`, `N_eff = 1 / HHI` |
| **overlapping** | `collateral`, `issuer`, `oracle`, `curator` | can exceed 100% | `top1Share` and node count only; `N_eff` is undefined and never shown |

Each row keeps its 3 largest paths, which drive the hover highlight on the map. For Aave (shared pool), collateral exposure is the reserve's collateral mix, pro-rata, with `confidence: estimate` and the `pooled-estimate` flag.

### 6.3 Exit ladder (A4)

For each position and horizon `now / 24h / 7d / 30d` the ladder gives the withdrawable amount and its `mechanism` (`instant`, `queue`, `dex`, `limit-expansion`, `unknown`). The key derived number is `positionToFree = valueUsd / poolFreeUsd`: 0.01 means you are small relative to free liquidity, and above 1 means you cannot fully exit right now. Missing data gives `mechanism: "unknown"` and `usd.v = null`, never a guess.

### 6.4 Stress (A2)

Request: up to 8 shocks plus optional assumptions (`liquidationEfficiency η = 0.9`, `ltvProfile = market-average | at-lltv`).

| Shock | Parameters |
|---|---|
| `asset_price` | `assetId`, `dropPct`, `oracleFollows: true \| false \| "auto"` (auto: `market` oracle follows; `fixed` and `nav` don't) |
| `asset_default` | `assetId`, `recovery` |
| `oracle_failure` | `oracleId` (estimate: the free liquidity `(S − B) / S` is drained; bound: the whole supply) |
| `venue_failure` | `nodeId` (venue / market / protocol / curator), `lossPct` |

Propagation runs as fixed rule passes (`RULE_ORDER`), each emitting trace steps:

```mermaid
flowchart TB
  S0["shock_origin<br/>shocked node"] --> VF["venue_failure<br/>loss = usd × lossPct"]
  S0 --> BP["backing_passthrough<br/>drop(B) = min(1, Σ paths Π share × drop(A))<br/>simple paths, ≤ 4 hops, back-edges included"]
  BP --> MBD["market_bad_debt<br/>live oracle: badDebt = max(0, B − V·(1−x)·η)<br/>fixed oracle: badDebt = max(0, B − V·(1−x))<br/>lossShare = min(1, badDebt / S)"]
  S0 --> MDB["market_drain_bound<br/>oracle failure: v = (S − B) / S, high = whole supply<br/>frozen oracle with 1−x &lt; LLTV: high = whole supply"]
  S0 --> DR["direct_revaluation<br/>positions denominated in a defaulted asset:<br/>loss = value × (1 − recovery)"]
  MBD & MDB --> VS["vault_socialization<br/>vaultLoss = Σ allocation_m × lossShare_m<br/>pro-rata to depositors"]
  VF & VS & DR --> PL["position_loss<br/>loss = valueUsd × lossShare<br/>≤ valueUsd"]
```

**Composition (C-18).** Independent losses on one node compose as `1 − Π(1 − dᵢ)`, for every shock kind: several shocks of one asset, market losses from different sources, and a venue's socialized, direct and failure losses (venue, protocol, curator). Socialization itself is an allocation-weighted sum over the vault's markets. Within one shock, backing pass-through sums every simple path, like the exposure look-through, so the result does not depend on edge order. Each market's composed loss share is at most 1 before it is scaled by the vault's allocation, so a position never loses more than its value. Trace steps show the composed values that were applied.

Here `B` is borrow, `S` is supply, `V` is collateral value (market average, or `B / LLTV` for the at-LLTV profile) and `x` is the price drop. The range is:

- **v** uses the requested profile and `η`;
- **low** uses market-average collateral with `η = 1`;
- **high** uses at-LLTV, or the whole supply for a frozen oracle that can be drained.

Reference case `yusd-collapse` (yUSD −80%, fixed oracle):

```
market yUSD:  V' = 52 × 0.2 = 10.4   badDebt = 45 − 10.4 = 34.6   lossShare = 34.6 / 50 = 0.692
vault:        32 × 0.692 = 22.144    / TVL 80 = 0.2768
position:     20,000 × 0.2768 = $5,536      high: 32 / 80 × 20,000 = $8,000
```

The response contains per-position and total losses as triples, and the ordered `trace[]`, where each step is `{ step, nodeId, viaEdgeId, rule, lossShare, lossUsd }`. The web app animates the loss wave from this trace. It also returns `notModelled[]` and the echoed assumptions.

Explicitly **not modelled** in phase 1, and always returned in `notModelled`:
- collateral and oracle shocks for the shared Aave pool (that needs an index of pool users);
- DEX depth and liquidation cascades (proceeds use `η` instead);
- exit order, i.e. who withdraws before the bad debt is realised;
- markets with missing data.

Property tests guarantee that loss is monotonic in `dropPct`, that `low ≤ v ≤ high`, that position losses sum to the total, and that a position never loses more than its value.

## 7. Server (`@lookthrough/server`)

```mermaid
flowchart LR
  subgraph cli["cli.ts"]
    C1["collect"] --> COL["collect.ts<br/>config → adapters.collect → core.buildSnapshot"]
    C2["serve [--demo] [--port] [--allow-origin]"] --> APP
  end
  COL --> ST[("store.ts<br/>node:sqlite<br/>snapshots(id, as_of, value_usd, body_json)")]
  APP["api.ts (Hono)"] --> ST
  APP --> STRESS["core.runStress"]
  DEMO["demo.ts<br/>fixtures/demo"] --> APP
```

- **Config:** `lookthrough.config.json` (git-ignored; example in `lookthrough.config.example.json`) lists wallets and positions. RPC URLs come only from env vars (`LOOKTHROUGH_RPC_<chainId>` or the names in `rpcEnv`).
- **Modes:** `live` reads the latest stored snapshot and allows `POST /api/collect`. `demo` uses fixtures and answers `POST /api/collect` with 400 `demo_mode`.
- **Presets and `latest` (C-17):** `POST /api/stress` resolves `snapshotId: "latest"` to the latest stored snapshot. In live mode `GET /api/presets` is built by `core.suggestPresets(latest)` from the snapshot's own node ids (largest collateral −30%, base-asset depeg on every chain, largest venue failure, failure of a fixed/NAV oracle if one prices an isolated market); demo mode keeps `fixtures/demo/presets.json`.
- **Errors:** responses are `{ error: { code, message } }`.
- **SQLite:** `node:sqlite` is loaded lazily on the first `openStore` (demo mode never loads it) and its one-off ExperimentalWarning is filtered; other warnings pass. The database runs with `journal_mode=WAL` and `busy_timeout=5000`, so `collect` and `serve` can share the file.
- **Hardening:** request bodies over 64 KB get 413 `payload_too_large`, and `snapshotId` is at most 64 characters. The SQLite file (and its WAL/SHM files) is created and kept at mode 0600; a config readable by other users is reported at load. Every URL in the schema (`attrs.url`, `llamaRiskUrl`, http provenance, registry `source`) must be `https://`.
- **Validation (M-2):** `collect` validates the collector output with `CollectInputsSchema`, and `store.save` runs `validateSnapshot` (zod schema, invariants 1–7, consistency) before anything is written. A refused snapshot is not stored: the CLI logs the problems and `POST /api/collect` answers 500 `invalid_snapshot` with them. Reads re-validate too: a corrupt or invalid row is logged and skipped, so `latest()` serves the previous good snapshot. Invariant 5 is skipped for an empty (zero-value) portfolio. The Morpho adapter checks REST market ids (`0x` + 64 hex) and addresses before they become URLs, node ids or facts.

### Security model

```mermaid
flowchart LR
  REQ[request] --> H{Host is 127.0.0.1 / localhost / ::1<br/>on own port?}
  H -- no --> R421[421]
  H -- yes --> M{non-GET?}
  M -- no --> ROUTE[route]
  M -- yes --> O{Origin foreign or<br/>Sec-Fetch-Site cross-site?}
  O -- yes --> R403[403]
  O -- no --> CT{Content-Type<br/>application/json?}
  CT -- no --> R415[415]
  CT -- yes --> ROUTE
  ROUTE --> CORS[CORS headers only for<br/>--allow-origin / LOOKTHROUGH_ALLOWED_ORIGINS]
```

Without these checks, a malicious website could use DNS rebinding to read your portfolio snapshot from the local API, or trigger collection with a cross-site POST. Each rejection path has a test in `apps/server/test/api.test.ts`.

## 8. Web (`@lookthrough/web`)

```mermaid
flowchart TB
  subgraph data["data/ — chosen by VITE_DATA_SOURCE"]
    LS["local (default)<br/>FixtureSnapshotClient + LocalStressClient<br/>core.runStress in a Web Worker"]
    FX["fixture<br/>frozen fixture results; nearest preset<br/>for custom requests → approximate: true"]
    HT["http<br/>/api/* of serve or serve --demo<br/>(VITE_API_URL, CORS via --allow-origin)"]
  end
  Z["zod validation<br/>invalid → error screen"]
  LS & FX & HT --> Z --> Q["TanStack Query"]
  Q --> OV["Overview<br/>totals · withdrawable now · status · top overlaps · source health"]
  Q --> MAP["Exposure Map<br/>d3-sankey by depth · explicit idle ribbons · back-edges as arcs<br/>opaque hatched · 8-axis switch regroups columns · path highlight"]
  Q --> SL["Stress Lab<br/>presets · sliders (exact, live) · oracleFollows<br/>loss wave along trace · animated counter v / low–high"]
  Q --> POS["Position<br/>exit ladder · composition · share price · pending"]
  FIG["Figure + Provenance popover<br/>every number on every screen"] --- OV & MAP & SL & POS
```

Two interfaces keep the data source swappable:

```ts
interface SnapshotClient { latest(): Promise<Snapshot>; presets(): Promise<StressPreset[]> }
interface StressClient   { run(req: StressRequest): Promise<StressResult> }
```

| `VITE_DATA_SOURCE` | Snapshot and presets | Stress | Use |
|---|---|---|---|
| `local` (default, also when unset) | bundled `fixtures/demo` | `LocalStressClient`: `runStress` from `@lookthrough/core` in a module Web Worker, exact for any slider position | the static demo build, no server |
| `fixture` | bundled `fixtures/demo` | `FixtureStressClient`: the frozen preset result; a custom request gets the nearest preset with `approximate: true` and a visible badge | a build with no engine at all |
| `http` | `GET /api/snapshot`, `/api/presets` | `POST /api/stress` | self-hosting against `serve` or `serve --demo` |

How the local stress client works:

- `src/data/local.ts` starts the worker lazily on the first stress request and posts it the parsed snapshot once (`init`), then one `run` message per request.
- `src/data/stress-protocol.ts` is the worker's handler. It validates the request with `StressRequestSchema`, checks `snapshotId` (`latest` or the loaded id), calls `runStress` and maps `StressInputError` to `invalid_request`.
- Results are validated with `StressResultSchema` on the main thread, like every other source.
- Slider moves are debounced by 120 ms. TanStack Query keeps the previous result on screen while the next one computes. The counter springs between values, and a preset change or "Replay wave" restarts it from zero along the trace.

Static hosting: the static build uses hash routing (`/#/map`, `/#/position/:id`) and relative asset paths, so it opens from any plain file server or a sub-path with no SPA fallback and every deep link survives a reload; old clean links (`/map`, `/stress`, `/position/...`) forward to their hash routes. `vite dev` keeps clean URLs, and `VITE_ROUTER=browser` at build time switches to clean URLs for hosts that rewrite unknown paths to `index.html`. Routes are lazy-loaded and the demo fixtures and worker are separate chunks (entry ≈100 kB). The default e2e run serves `dist/` with `scripts/static-serve.mjs`. In development the Vite proxy forwards `/api` and rewrites `Host` (`changeOrigin`), because the API's DNS-rebinding guard rejects a foreign `Host`.

Map details:

- Ribbon widths come straight from edge `usd`: allocation edges, `collateralized_by`, the explicit idle edges (venue → denomination asset), and `denominated_in` of positions without a venue (ERC-20). Nothing is derived by subtraction.
- Switching the exposure axis colours ribbons by the axis rows whose top paths cross them. It also re-sorts every column by the row of each node's widest coloured ribbon (the row node itself keeps its own index), so dollars that share a row sit together. Node bars, ribbons and labels glide to their new place in 480 ms; there is no motion under `prefers-reduced-motion`.
- Labels wrap to two lines where the column has room. Closed market labels drop parenthesised details such as the LLTV. Hover, focus or selection shows the full name above its neighbours, and every node has a native tooltip with the full name.
- An asset with `unknown-backing` always gets a neutral "?" icon. Branded icons come only from registry symbols.

Stress Lab lists "Not modelled" items in order of relevance:

1. position, market and venue items, by loss along the trace, then by look-through dollars;
2. assets and oracles;
3. the generic wallet-level exit-order note, always last.

UI rules:
- every number goes through `<Figure>`, which opens its provenance;
- `null` renders as "—" with a reason;
- `estimate` and `bound` look visibly different from `exact`;
- a synthetic snapshot shows a banner;
- `prefers-reduced-motion` disables the wave animation and the map re-layout;
- fonts are self-hosted and there are no CDN calls. The e2e suite fails on any request that leaves the app origin or the configured API.

The visual system ("Lens": dense hairline chrome, an iris accent for interaction and coral for loss, glow only on the hovered path and the stress wave front) is specified in [design-direction.md](design-direction.md).

## 9. Testing and gates

| Layer | What is tested | Command |
|---|---|---|
| schema | every demo fixture validates; graph invariants 1–7, including negative cases | `pnpm --filter @lookthrough/schema test` |
| core | demo snapshot rebuilt exactly; 4 stress presets to $0.01; property tests; purity (no I/O imports) | `pnpm --filter @lookthrough/core test` |
| adapters | contract tests replay `fixtures/recorded` with no network; source failure is isolated; registry validation | `pnpm --filter @lookthrough/adapters test` |
| server | all routes, error codes, stress body validation, every security rejection path | `pnpm --filter @lookthrough/server test` |
| fixtures | engine output equals frozen fixtures | `pnpm fixtures:check` |
| privacy | no line from local `.private-denylist`; no 40-hex address outside `fixtures/allowlist-addresses.txt` | `pnpm check:privacy` |
| web | unit tests (incl. the worker handler and `LocalStressClient` against the frozen presets) | `pnpm --filter @lookthrough/web test` |
| web e2e, local | 7 scenarios on the static build served by a plain file server, core in a Web Worker, no backend | `pnpm --filter @lookthrough/web e2e` |
| web e2e, http | the same scenarios against `serve --demo` on port 8788, called cross-origin with `--allow-origin`; Playwright starts and stops both servers | `pnpm --filter @lookthrough/web e2e:http` |
| web e2e, fixture | the same scenarios with frozen results (the exact-slider scenario is skipped) | `pnpm --filter @lookthrough/web e2e:fixture` |

## 10. Extending

| You want to… | Touch |
|---|---|
| Support a new protocol | `packages/adapters/src/<protocol>.ts` + entry in `ADAPTERS` + recorded fixture + contract test; extend `PositionProtocolSchema` via `contract-changes.md` |
| Describe what backs an asset | `registry/assets.yaml` (with source URL and `reviewedAt`) |
| Add a stress rule | `packages/core/src/stress.ts` (new `TraceRule` → schema change via `contract-changes.md`) + property tests |
| Add a screen | `apps/web/src/routes/`, data only via the two client interfaces, numbers only via `<Figure>` |
| Add a chain | `ChainIdSchema`, RPC env var, registry entries for its assets |
