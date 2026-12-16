# Lookthrough — redesign spec (v2)

Status: proposal, 2026-12-10. Audience: the web agent and the engine agent.
Scope: information architecture, every screen, the help system with its full copy, visual-system changes against [design-direction.md](design-direction.md) ("Lens"), the data the UI needs from the engine, and a prioritised plan.

Where this document and `design-direction.md` disagree, this document wins. Everything it does not mention (palette structure, motion tokens, anti-patterns, icon sourcing, no CDN calls, AA contrast, `prefers-reduced-motion`) still holds. Schema changes listed in §6 go through `contract-changes.md` as usual.

Figures inside the layout sketches are taken from that portfolio where they exist today (total, shares, APY) and are illustrative where they depend on engine work that is not built yet (for example the `$0 – $1,860` pooled bound).

How it was produced: the running app was inspected with Playwright on 2026-12-10 against a live portfolio (about $48k, 10 configured positions, Aave-heavy) and the synthetic $100k demo, on every route, in both themes, at 1440, 1024 and 390 px. Findings below are observed, not assumed. No wallet address appears in this document.

Contents

1. Verdict and principles
2. Information architecture and navigation
3. Screens
4. Help system and help copy
5. Visual system deltas
6. Engine and data requirements
7. Implementation plan

---

## 1. Verdict

### 1.1 What is fundamentally wrong

The current UI is a faithful rendering of the data model. That is the problem. A lender arrives with three questions (what does my money depend on, can I leave, what would hurt me) and gets graph columns, eight axes, fact lists and source ids. Polish will not fix this; the structure has to change.

| # | Problem | Evidence in the running app | Class |
|---|---|---|---|
| F1 | **Coverage gaps are reported as danger.** The portfolio status is "Alarm" because five collateral tokens of the shared Aave pool have no registry record. They carry 0.4–4.4% of the portfolio each, as a pro-rata estimate. Nothing is wrong with the money. | Overview: "Alarm · 5 signals", five identical red rows. | model |
| F2 | **Real blind spots are silent.** Fluid USDC (32% of the portfolio) and Maple syrupUSDT (13%) are ERC-4626 vaults whose internals are not read. On the map they are calm grey ribbons into "USD Coin", which looks like the safest thing on the screen. The largest unknown in the portfolio has no signal at all. | Map: grey ribbon Fluid → USD Coin, no flag. | model |
| F3 | **Plumbing is in the chrome.** Ten source-health pills sit in the top bar, wrap to four lines, and push the bar over the page title. The breadcrumb is squeezed to "Mai… / Ov…". The block chip wraps. | Every screen, every width ≥ 768. The page title "Exposure Map" is clipped by the header. | layout |
| F4 | **One diagram is asked to show everything.** The sankey draws one node per Aave pseudo-market (20 of them for two reserves), every asset and every backing hop. Ribbons go below 1 px and cross. Labels are cut ("Aave v3 USDC pool · …", "Unknown backi…"). | Map at 1440: 13 market rows unreadable; at 1024: worse. | viz |
| F5 | **Stress Lab does not speak the lender's language.** The first preset is "USD Coin falls 30%", described as "the collateral asset your portfolio depends on most". USDC is the user's own deposit denomination; the preset picked it because it is also collateral somewhere in the Aave pool, then repriced the deposits directly. The scenario is nonsense and its result ($7,989) is not what the title says. | Stress Lab, live mode, preset 1. | model |
| F6 | **The stress result is not honest about what it is.** "range $7,989 – $7,989" prints a range that is a point. The Aave collateral part of the same scenario is "not modelled", so the number is partly a non-answer. The table lists seven "$0 – $0 untouched" rows before the reader finds the two affected ones. | Stress Lab result column and table. | model + viz |
| F7 | **The stress diagram is the exposure diagram at half width.** It keeps all unaffected flows, so the two red ribbons are lost in a cobweb. Columns "BACKING" and "BACKING, LEVEL 2" are almost empty. The wave travels right to left through that clutter. | Stress Lab at 1440 and 1024. | viz |
| F8 | **Numbers are set in a monospace face at display sizes.** Every glyph, including the comma, the period, `$` and `~`, takes a full cell, so "$41,894" reads "$41 ,894" and "0.96%" reads "0 .96%". | Overview stat row. | type |
| F9 | **Uncertainty marks are scattered and unexplained.** `~`, `≈`, dotted underlines and "pooled estimate" badges repeat on every row. The headline total carries `~` because one position (stETH) has no price, which makes the whole number look vague. | Overview total "~$48,020"; ten identical badges on the Aave position page. | model + type |
| F10 | **Addresses instead of names.** "Curator 0x3f32…1bba", "Oracle 0x1c7d…2f9c", "weETH? (unregistered 0xcd5f…b7ee)", "Aave v3 price oracle (Ethereu…". The same vault is "Fluid USDC" as a position and "Fluid USD Coin" as a venue. | Overview, Map, Stress presets. | data |
| F11 | **Lists are in config order.** `$0` positions come first; an unpriced position sits in the middle with "—"; the position page opens on "USDC idle · $0" with a hatched empty chart. | Overview table, `/position` default. | model |
| F12 | **Weighted APY is wrong by construction.** Positions with unknown APY count as zero, so a portfolio that earns 3–4% where it is known shows "0.96%". | Overview "Weighted stated APY". | data |
| F13 | **The exit ladder is a chart of a constant.** In phase 1 all four horizons carry the same value, so the chart is a flat green rectangle. "68.5k×" needs a paragraph to decode. | Position page. | viz |
| F14 | **Receipts are shown as content.** The right column of a position is a list of "Exit share, 24h · derived · exact" rows. That is an index of facts, not information. | Position page, "Sources". | IA |
| F15 | **The light theme is the dark layout with swapped tokens.** A grey canvas, grey hairlines, no surface hierarchy, washed-out ribbons. | All light screenshots. | visual |
| F16 | **Mid widths collapse to an icon rail.** At 1024 the nav is four unlabeled glyphs. At 390 tables are cut at the right edge with no scroll cue. | 1024 and 390 screenshots. | layout |
| F17 | **Nothing explains itself.** "N_eff", "LLTV", "η", "pooled estimate", "at-lltv", "overlapping" appear with no definition. There is no way to add a wallet from the UI. | Everywhere. | IA |

### 1.2 Principles for v2

1. **Answer, then evidence, then receipt.** Every screen opens with a sentence-level answer in plain words. Under it is the evidence (a chart or a table). The receipt (fact, block, contract) is one click away and never occupies layout by default.
2. **Risk and coverage are different channels.** "This can lose money" and "we could not see inside this" get separate lists, separate colours and separate counts. Only risk drives the portfolio status. Coverage is weighted by dollars.
3. **Names, not addresses.** An address is shown only when no name exists, and then as a neutral chip next to a generic name ("Unknown curator `0x3f32…1bba`"), never inside the name.
4. **Aggregate by default, expand on demand.** No diagram draws a mark thinner than 2 px or a label that does not fit. What does not fit is grouped into a named bucket with a drill-down.
5. **The lender's frame.** Stress scenarios are things that happen to a lender: collateral falls, a stablecoin they hold depegs, a venue fails, an oracle freezes. The UI never shocks the user's own deposit asset "as collateral".
6. **Uncertainty is stated once, where it applies.** No prefix glyphs on headline numbers. A number that excludes something says what it excludes in words on the next line. A range that is a point is shown as a point, with the reason.
7. **Everything explains itself.** Every metric, axis, flag, chart and control has a "?" with what it is, how it is computed, how to use it and its caveats.
8. **Each width is designed.** 1440, 1024 and 390 are three layouts, not one layout that degrades. There is no icon-only navigation at any width.

---

## 2. Information architecture and navigation

### 2.1 Routes

| Route | Screen | Notes |
|---|---|---|
| `/` | Overview | If live mode and no wallet is configured: redirects to `/wallets/add`. |
| `/exposure` | Exposure Map | `/map` stays as an alias (existing deep links and e2e). Query: `?by=collateral&focus=<nodeId>`. |
| `/stress` | Stress Lab | Query: `?scenario=<presetId>` or `?s=<encoded custom request>` so a scenario is linkable. |
| `/positions` | Positions list | New. Today `/position` jumps to the first configured position, which is a `$0` one. |
| `/positions/:id` | Position | `/position/:id` stays as an alias. |
| `/wallets` | Wallets | New. List, add, remove. |
| `/wallets/add` | Onboarding flow | New. Three steps. |
| `/help` | Guide and glossary | New. Every help topic on one searchable page; `/help#<topicId>` deep links. |

Data health is not a route. It is a popover from the header (§3.1).

### 2.2 Navigation model

Primary nav has five items in two groups:

```
Overview
Exposure
Stress
Positions
────────
Wallets
```

Help ("?") and theme live in the header, not in the nav.

| Width | Navigation | Why |
|---|---|---|
| ≥ 1280 | Left rail, 216 px, always labelled. Wordmark on top; snapshot block at the bottom is removed (it moves into the Data health popover). | Room for it. |
| 768–1279 | **No rail.** One 56 px top bar: wordmark · the five nav items as text tabs · right cluster. Content gets the full width. | The icon rail was unreadable and cost 56 px for nothing. At 1024 the map needs every pixel. |
| < 768 | 48 px top bar (wordmark, scope, status dot, "?") plus a bottom tab bar with five labelled items (icon + 10 px label, 56 px high, safe-area padding). | Thumb reach; the current second row of tabs scrolls out of view. |

### 2.3 Scope

The header carries a **wallet scope** control. With one wallet it is a static label ("Main wallet"). With several it is a menu: "All wallets" (default) or one wallet. Per-wallet totals and exposure need engine support (§6 R-12); until then the control lists the wallets and links to `/wallets`, and every screen shows all wallets.

### 2.4 Wallet onboarding and management (C-21)

API used: `GET /api/wallets` (wallets and `rpc[]` with `source: env | public` and `host`), `POST /api/wallets` (`{ address, label? }` → discovery, config save, snapshot), `DELETE /api/wallets/:id`. Errors: `invalid_request`, `duplicate_wallet`, `discovery_failed`, `demo_mode`.

Note for the engine agent: on 2026-12-10 the schema for these routes exists but the dev server answers `GET /api/wallets` with 404 `not_found`. The routes are a prerequisite (§6 R-11).

#### Step 1 — Paste an address (`/wallets/add`)

Layout: a single centred column, 560 px wide, on every breakpoint (full width with 16 px gutters at 390).

```
Add a wallet                                                    [?]
Lookthrough reads positions for an address. It never asks for
keys and cannot move funds.

Address
┌──────────────────────────────────────────────────────────┐
│ 0x…                                                 Paste │
└──────────────────────────────────────────────────────────┘
Label (optional)
┌──────────────────────────────────────────────────────────┐
│ Main wallet                                               │
└──────────────────────────────────────────────────────────┘

Who will see this address
  Ethereum   your RPC (env) · eth-mainnet.example.com      ✓ private to your provider
  Base       public RPC · base-rpc.publicnode.com          ! public provider
  Morpho API api.morpho.org                                 always

[ Find positions ]
```

Rules:

- Address field: monospace, lowercases on blur, trims whitespace, accepts exactly `0x` + 40 hex. Inline error under the field: "That is not an EVM address. It should be 0x followed by 40 hex characters." ENS names are not resolved: "ENS names are not supported yet. Paste the 0x address."
- The "Who will see this address" block is built from `rpc[]`. It is always visible before submission; it is not a tooltip. For each chain with `source: "public"` the row is amber and the block ends with this note:

  > **A public RPC will see this address.** Base is read through `base-rpc.publicnode.com` because `LOOKTHROUGH_RPC_8453` is not set. The provider can log the address together with your IP. To keep it private, set your own RPC URL in the environment and restart the server. [How →]

  If every chain is `env`: "All reads go through RPC endpoints you configured." The Morpho row is always present: vault positions are looked up through Morpho's public REST API, which receives the address.
- The primary button is disabled until the address validates. Enter submits.
- If the public-RPC note is shown, the button label is "Find positions using public RPC". No extra confirmation dialog; the label is the consent.

#### Step 2 — Discovery progress

`POST /api/wallets` is one long request today (discovery + save + collect; 10–40 s on public RPC). The UI needs stages (§6 R-11). Layout: same column; the form is replaced in place.

```
Looking through 0x12ab…89ef                         00:12

 ✓  Aave v3 · Ethereum            2 positions
 ✓  Aave v3 · Base                none
 ◌  Morpho vaults                 checking…
 ·  ERC-4626 vaults               waiting
 ·  Token balances                waiting
 ·  Building snapshot             waiting

Found so far
  Aave v3 USDC        Ethereum        $11,292
  Aave v3 USDT        Ethereum        $2,746
```

- One row per discovery stage, four states: waiting (dot), running (12 px spinner), done (check + result count), failed (amber triangle + "could not check — [reason]"). A failed stage does not fail the flow; it is carried to the result.
- Found positions appear as they are reported, each row fading in (140 ms) with its value; the running total under the list counts up. This is one of the five signature moments (§5.6).
- The address is always shown masked (4+4).
- Fallback when the server offers no progress (older server): the same checklist rendered as a single indeterminate state, "Reading both chains. This usually takes 10–40 seconds.", with the elapsed timer. No fake per-stage progress.
- Cancel is offered ("Stop"); it aborts the request. If the server already saved the wallet, the result step shows it.

#### Step 3 — Result

```
Found 7 positions worth $48,020

  Fluid USDC              ERC-4626 · Ethereum       $15,340
  Aave v3 USDC            Aave v3 · Ethereum         $11,292
  …
  3 balances under $1 were ignored.          [show]

What was checked
  Aave v3 (all reserves, 2 chains) · Morpho vaults V1/V2 · ERC-4626 vaults
  and tokens listed in the registry.
What was not
  Positions in protocols Lookthrough has no adapter for are not found.
  You can add a position by hand in lookthrough.config.json. [How →]

[ Open overview ]     Add another wallet
```

- Zero positions: "Nothing found for 0x12ab…89ef." + the same "What was checked / What was not" block + "Try another address". The wallet is still saved; say so: "The wallet was added. It will be re-checked on every refresh."
- Stages that failed are listed in amber: "Morpho vaults could not be checked (api.morpho.org timed out). Refresh later to retry."

#### Errors

| Code | Where | Copy |
|---|---|---|
| `duplicate_wallet` | under the address field | "This address is already added as "Main wallet"." + link to it |
| `discovery_failed` | replaces step 2 | "Could not read the chains. [structured reason]. Nothing was saved." + Retry |
| `invalid_request` | under the address field | the validation line above |
| network / 5xx | replaces step 2 | "The local server did not answer. Is `lookthrough serve` running?" + Retry |
| `demo_mode` | see below | — |

#### Wallets page (`/wallets`)

A table: label, masked address with copy, positions, value, last refreshed, actions (Rename is not in C-21: omit; Remove). Under it the same "Who sees your addresses" block from `rpc[]`, with the env variable names to set. Remove opens a confirm dialog: "Remove Main wallet? Its positions leave the next snapshot. Past snapshots keep their data. Nothing happens on-chain." → `DELETE /api/wallets/:id`, then refetch the snapshot. If the response has `snapshotId: null`, go to `/wallets/add`.

#### Demo and static mode

The demo cannot add wallets (static build: no server; `serve --demo`: `demo_mode`). `/wallets` and `/wallets/add` render this instead of the form, and "Wallets" in the nav carries a small "demo" tag:

```
This is the demo

You are looking at a fictional $100,000 portfolio. The demo runs
entirely in your browser and cannot read a real address, by design:
Lookthrough has no hosted service, so your address never reaches us.

To look through your own wallet, run it locally (about 5 minutes):

  git clone https://github.com/<org>/lookthrough && cd lookthrough     [copy]
  pnpm install                                                         [copy]
  pnpm dev                                                             [copy]

Then open http://localhost:5173 and paste your address.
Optional: set LOOKTHROUGH_RPC_1 and LOOKTHROUGH_RPC_8453 to your own
RPC URLs so that no public provider sees the address.

Requirements: Node 22, pnpm. No keys, no accounts, no telemetry.
```

The repository URL comes from a build-time constant; if it is unset the first command is omitted and the block links to the README.

---

## 3. Screens

Shared layout rules:

- Content max width 1360 px, centred, with 32 px gutters at ≥ 1280, 24 px at 768–1279, 16 px below.
- Sections are **panels** (surface-1, 12 px radius, 1 px line) with 16 px gaps between them, not edge-to-edge hairline tiles (§5.4).
- Every panel title has a "?" (§4). Every number is a `Figure` and opens its receipt on click.
- Page title: `h1`, with a one-line answer sentence under it in `body` / text-2. The serif lede is kept only on Overview and empty states.

### 3.1 Global header, status and data health

**One row, 56 px, never wraps.** `white-space: nowrap` on every child; the content area starts below it (`padding-top` equal to the header height; the current overlap of header and page title is a bug to fix first).

| Slot | ≥ 1280 | 768–1279 | < 768 |
|---|---|---|---|
| Left | wallet scope | wordmark · nav tabs | wordmark glyph · wallet scope |
| Right | data status chip · Refresh · "?" · theme | data status chip · Refresh (icon) · "?" · theme | status dot · "?" (theme moves to Wallets page footer) |

The breadcrumb is removed. The page title in the content is enough, and the position page has its own back link ("← Positions").

**Data status chip** replaces the ten pills and the block chip. One chip, one line:

| State | Chip | Colour | Condition |
|---|---|---|---|
| Fresh | `● Updated 4m ago` | ok dot, text-2 | all sources ok, age < 1 h |
| Stale | `◐ Updated 3h ago` | warn | age ≥ 1 h (live mode) |
| Partial | `▲ 2 of 10 sources failed · 4m ago` | warn (sev-3 if a failed source covers > 20% of value) | any `sources[].ok === false` |
| Collecting | `◌ Refreshing…` | accent | collect in flight |
| Offline | `✕ Server not reachable` | loss | fetch failed; last good snapshot stays on screen |
| Demo | `Demo data` | text-3, no dot | `snapshot.synthetic` |

Under 768 px only the dot/glyph is shown; the text is in its `aria-label` and in the popover.

**Data health popover** (click the chip; 380 px; bottom sheet under 768):

```
Data health                                              [?]
Snapshot 2026-12-10 06:47 UTC · 4 minutes ago

Chains
  Ethereum   block 26,598,099   your RPC
  Base       block 68,474,492   public RPC · base-rpc.publicnode.com  !

Sources                                         10 of 10 OK
  ▸ Aave v3 (2)            ok
  ▸ Morpho (1)             ok
  ▸ ERC-4626 vaults (3)    ok
  ▸ Token balances (4)     ok

[ Refresh now ]          Auto-refresh: off
```

- Sources are grouped by adapter; a group with a failure is expanded and the failed row shows the structured error ("HTTP 429 from the RPC provider") and which positions it affects, each linking to the position.
- Block numbers and the UTC timestamp live here and nowhere else in the chrome.
- "Refresh now" → `POST /api/collect`, chip goes to Collecting, then the snapshot query is invalidated. In demo mode the button is replaced by "Demo data does not refresh."
- A public-RPC chain shows the amber "!" and the same privacy note as onboarding.

**Demo banner.** Kept: a 32 px strip above the header, warn tint, cannot be dismissed. Copy shortened to: "Demo — a fictional $100,000 portfolio. [Use your own wallet →]" (links to `/wallets`).

**Partial failure, page level.** When a failed source covers a position shown on the current screen, the affected panel gets a one-line amber notice at its top ("Aave v3 USDT could not be read in this snapshot. Its numbers are missing from the totals below."). No global red banner.

**Global states**

| State | Behaviour |
|---|---|
| Loading (first load) | Header renders at once. Each panel shows a skeleton of its final shape (same heights). No spinner, no layout shift. |
| No wallet (live) | Redirect to `/wallets/add`. |
| No snapshot yet (`no_snapshot`) | Centred: serif lede "Nothing to look through yet." + "Collect the first snapshot" button (`POST /api/collect`) + the CLI command with copy. |
| Server unreachable | If a snapshot is cached, keep it and set the chip to Offline. Otherwise a full-page message: "Cannot reach the local server at 127.0.0.1:8787." + the command to start it + Retry. |
| Invalid data (zod) | Existing error panel (2 px loss rule, message in mono, "Copy details"). Add: "This usually means the web app and the server are different versions." |
| Empty portfolio (wallets, zero positions) | Overview shows total `$0` and a single panel: "No positions found in 1 wallet." + "What was checked" + link to `/wallets`. |

### 3.2 Overview

Job: in ten seconds, tell the lender how much there is, whether anything needs attention, what the money stands on, and what the worst standard scenario costs.

#### Layout at 1440 (content 1160–1360 px, 12-column grid, 16 px gaps)

```
┌ Hero (12) ───────────────────────────────────────────────────────────────┐
│ TOTAL VALUE [?]                         Withdrawable now [?]  Stated APY [?]│
│ $48,020                                 $41,894               3.3%          │
│ 6 positions · 1 wallet                  ▓▓▓▓▓▓▓▓▓░ 87%        on 29% of value│
│ Excludes Lido stETH (no price). [why]                                       │
└──────────────────────────────────────────────────────────────────────────┘
┌ Needs attention (7) ───────────────────┐┌ Worst standard scenarios (5) ────┐
│ ▲ 45% of value is in vaults we cannot  ││ Fluid USDC fails        −$15,340 │
│   see inside (Fluid USDC, Maple…)      ││ USDC trades at $0.90     −$2,664 │
│ ▲ Maple syrupUSDT: 0% withdrawable now ││ ETH collateral −40%   $0 – $1,860│
│ ● 4.4% rests on collateral with no     ││                                  │
│   registry record (5 assets)           ││ Open Stress Lab →                │
│ All 3 →                                ││                                  │
└────────────────────────────────────────┘└──────────────────────────────────┘
┌ What your money stands on (12) ──────────────────────────────────────────┐
│ Where it sits   ▓▓▓▓▓▓▓▓▓▓▒▒▒▒▒▒▒░░░░░░▓▓▓▓▒▒░   6 venues · effective 4.6 │
│ Collateral      ▓▓▓▓▓▒▒░░··············  (48% lent against collateral)     │
│ Issuer          ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▒▒▒▒▒▒▒▒▒▒▒▓▓▓▓▓                            │
│ Oracle          ▓▓▓▓▓▓▓▓▒▒▒▒▒                                              │
│ Curator         ▓▓▓▓▓                                                      │
└──────────────────────────────────────────────────────────────────────────┘
┌ Positions (12) ──────────────────────────────────────────────────────────┐
│ table, sorted by value                                                    │
└──────────────────────────────────────────────────────────────────────────┘
```

**Hero**

- Total: `display` size, Geist (not mono), proportional figures, **no prefix glyph ever**. If the total excludes something, the line under it says so in words: "Excludes Lido stETH (no price)." If part of it is estimated: "Includes $14,038 valued by estimate." Clicking the total opens its receipt.
- Sub-line: "6 positions · 1 wallet". Empty and unpriced positions are not counted.
- Withdrawable now: dollars in `mono-lg` size but Geist tabular; a 120 px bar filled to the share; "87%" beside it. The bar is ok-green ≥ 90%, neutral ink between 50 and 90%, warn below 50%. No green dot and no sentence under it; the "?" carries the explanation.
- Stated APY: the weighted average **over positions whose APY is known**, with the coverage on the second line: "on 29% of value". If coverage is under 10%: show "—" and "APY is known for 4% of value only". This replaces the misleading 0.96%.
- The "Status: Alarm" tile is removed. Its job moves to "Needs attention".

**Needs attention** (risk channel)

- A ranked list of at most three items; "All N →" expands in place.
- Each item: severity glyph (shape + colour, §5.5), a sentence that starts with the number that matters ("45% of value is…"), the node or position it concerns as a link, and "?" for the underlying flag.
- Ranking: severity desc, then exposed dollars desc.
- Items with the same code are **merged**: five `unknown-backing` signals become one line "4.4% rests on collateral with no registry record (5 assets)" that expands to the five.
- Empty state: a neutral line, not a celebration: "Nothing flagged in this snapshot." with "?" explaining what is checked. No green tick the size of a hero.
- A separate, visually quieter line at the bottom of the panel reports **coverage**: "Look-through coverage: 51% of value mapped to collateral · 45% in vaults not mapped · 4% unknown backing. [Details]". It opens the coverage section of the Data health popover. Coverage never uses loss red.

**Worst standard scenarios**

- The three presets with the largest `high` loss, from `presets()` run through the `StressClient` (three requests on load, cached per snapshot id). Each row: scenario title, loss. A point result shows one number; a range shows "low – high"; a result with unmodelled exposure shows "$0 – $1,860" or "not modelled" with the reason in the tooltip.
- A row links to `/stress?scenario=<id>`.
- Loading: three skeleton rows. If stress fails: "Scenarios could not be computed." + Retry; the rest of the page is unaffected.
- Loss figures are in ink, not red; red is kept for the Stress Lab result itself. The minus sign is U+2212.

**What your money stands on**

- Five horizontal bars sharing one scale (100% of the portfolio = full width), each 12 px high with a label column on the left (120 px) and a summary on the right.
- Row 1, "Where it sits" (venue axis, partition): segments sum to 100%.
- Rows 2–5 (collateral, issuer, oracle, curator: overlapping): each bar shows the top three rows as segments placed left to right and **stops at the axis's largest row share when rows overlap**; it is not stacked to a sum, because sums would exceed 100% and mislead. Concretely: the bar's length is the share of the portfolio that depends on **any** row of that axis (§6 R-4 `axisCoverageShare`), and inside it the top three rows are marked as ticks with labels above ("USDS 19% · WETH 7% · weETH 4%"). The empty remainder to 100% is drawn as a faint track and labelled when meaningful ("52% not lent against collateral").
- Segment colour: categorical by rank. Unknown-backing rows are hatched (neutral hatch, not loss red, unless severity ≥ high).
- Hover or focus on a segment: tooltip with name, dollars, share, and "N positions". **Cross-highlight** (signature moment, §5.6): hovering a position row in the table below, or a segment here, lights that position's dollars across all five bars and dims the rest.
- Click a bar label → `/exposure?by=<axis>`. Click a segment → `/exposure?by=<axis>&focus=<nodeId>`.

**Positions table**

Columns: Position (icon, name, "Aave v3 · Ethereum" sub-line) · Value · Share of portfolio (number + 48 px bar) · APY · Withdrawable now (share) · Depends most on (top collateral or "not mapped") · Signals (glyph count).

- Sorted by value, descending. Unpriced positions (value unknown) come after priced ones with "no price" in the Value cell. **Empty positions (under $1) are not listed**; a footer row reads "3 empty positions hidden · show".
- The "pooled estimate" badge is removed from rows. Estimates are marked on the figure (dotted underline) and explained once in the column's "?".
- Row height 48 px. Whole row is a link to the position.
- The Positions page (`/positions`) adds controls above the list: **Sort by** Value | APY | Withdrawable (`?sort=apy|withdrawable`), **Group by protocol** (`?group=protocol`, one panel per protocol with its count and value) and **Show empty** (a separate "Empty positions" panel). Below 1280 the Position page stacks its side panels (Depends on, Signals, Pending) under the main column, two across from 768.

#### 1024

Same order, one grid change: "Needs attention" and "Worst standard scenarios" stay side by side (7/5). The positions table drops "Depends most on" and "Share" bar (number stays).

#### 390

Single column: hero (total; the two stats side by side under it) → Needs attention → Scenarios → Stands on (bars full width, labels above each bar) → Positions as a list of two-line cards (name + value on line one; "Aave v3 · Ethereum · 100% withdrawable" on line two). No horizontal scrolling anywhere.

#### States

- Demo: banner; hero sub-line reads "Fictional portfolio".
- Partial failure: the failed position appears in the table with "could not be read" in Value, an amber glyph, and the hero says "Excludes Aave v3 USDT (source failed)."
- Motion: none on load (values render final). Cross-highlight is 80 ms opacity. Bars animate width only when the snapshot changes after a refresh (220 ms).

### 3.3 Exposure Map

Job: show where each dollar goes and what it finally rests on, readable at a glance, with any detail one click away.

#### 3.3.1 Page layout

**1440**

```
Exposure                                                         [?]
Every dollar, followed to what it stands on.

View by [ Collateral ▾ ]   ( Diagram | Table )      Show empty ☐   Detail ( Summary | Full )

┌ Diagram (8 cols) ───────────────────────────┐┌ Collateral (4 cols) ─────────┐
│                                              ││ 48% of value is lent against │
│   sankey, 5 columns                          ││ collateral. Rows overlap. [?]│
│                                              ││ Savings USDS   $9.13k  19.0% │
│                                              ││ Wrapped Ether  $3.20k   6.7% │
│                                              ││ weETH          $2.12k   4.4% │
│                                              ││ …                            │
└──────────────────────────────────────────────┘└──────────────────────────────┘
Legend: width = your dollars · hatched = estimate · striped node = unknown backing
```

The ranked list sits **beside** the diagram (today it is below the fold). Hovering a list row highlights its paths in the diagram and vice versa. The list is the same component as the table view at 390.

**1024**: diagram full width (4 columns, see below), ranked list under it.

**390**: no diagram. The "Table" view is the only view; the toggle is hidden. Cards as in §3.3.6.

**"View by" control.** The two segmented controls with eight items become one menu button, "View by: Collateral", with two labelled groups and a one-line description per item:

```
What it depends on (rows overlap)
  Collateral    what borrowers posted against your loans
  Issuer        who stands behind each asset
  Oracle        who prices the collateral
  Curator       who decides where a vault lends
How it is split (rows sum to 100%)
  Venue         which vaults and pools hold it
  Protocol      which protocol's contracts
  Asset         which asset you deposited          (axis id: denomination)
  Chain         which network
```

"Denomination" is renamed "Asset" in the UI (the axis id is unchanged). The default is Collateral. The summary sentence above the ranked list replaces the current strip ("Rows overlap: one dollar can depend on several rows, sums exceed 100% · Largest ~19.0% · 12 rows · Columns grouped by collateral"):

- overlapping axis: "48% of value is lent against collateral. The largest single collateral is Savings USDS at 19.0%. Rows overlap, so they do not sum to 100%."
- partition axis: "Split across 6 venues. The largest is Fluid USDC at 31.9%. Effective number of venues: 4.6."

#### 3.3.2 De-cluttering strategy

These rules are deterministic and are applied in this order by a pure function `buildMapModel(snapshot, { axis, detail, width })` in `viz/sankeyModel.ts`. It only sums, orders and groups display values (allowed by the architecture rule), and it is unit-tested.

**Rule 1 — Drop what carries no dollars.** Positions under $1 and unpriced positions are excluded from the diagram (unless "Show empty" is on, which lists them as zero-height labels under the positions column). Nodes with `usd.v` null or 0 are excluded.

**Rule 2 — No wallet column for a single wallet.** With one wallet the wallet column is removed; the total is the page context. With several wallets (and "All wallets"), a wallet column is drawn.

**Rule 3 — Pooled markets collapse into one group node.** All pseudo-markets of one shared pool (same `attrs.poolId`, §6 R-5; today: nodes with `pooled-estimate` and the same protocol and chain) are replaced by **one node** in the Markets column:

- label: "Aave shared pool collateral", sub-label "pro-rata estimate · 10 assets";
- incoming ribbons: one from each reserve venue of that pool (Aave v3 USDC, Aave v3 USDT), width = the venue's dollars;
- outgoing ribbons: to its collateral assets, subject to Rule 5 (top-N + others);
- the node and its ribbons carry the estimate hatch once; individual "pooled estimate" badges disappear;
- the node has an expand control (chevron in the node, Enter/Space on focus, click). Expanded, it lists **assets**, not 20 "pool · X collateral" pseudo-markets: the per-reserve pseudo-markets are an engine artefact and are never shown as rows. Expansion happens in **focus mode** (Rule 8), not in the crowded overview.

On the live portfolio this turns 20 market nodes into 2 (the Morpho market and the Aave group).

**Rule 4 — Backing collapses to "ultimately backed by".** The columns "Backing" and "Backing, level 2" become one column, **Backed by**, that shows the terminal node of each backing chain (the last asset or the opaque node), with the intermediate hops folded into the ribbon. A ribbon that skips hops carries a small "via USDS" caption on hover and in the node panel ("sUSDS → USDS → Sky reserves"). In "Full" detail the hops are drawn as real columns. Assets with no backing record needed (terminal fiat-stables, wrapped assets with `backing: []`) do not get a node in this column; their asset node is the end of the line and is marked with a small closed cap so it does not look like a missing ribbon.

Unknown-backing targets ("Unknown backing of weETH? (unregistered …)") are **not separate nodes**. The asset node itself is drawn striped and labelled "weETH · backing unknown". One node instead of two, and no duplicated address.

**Rule 5 — Top-N plus "others", per column.** Each column has a row budget that depends on height: `budget = floor((height − 2 × 24) / 44)`, clamped to 6–12 (about 12 at 1440×900, 9 at 1024×768). If a column has more candidates:

- keep the largest `budget − 1` by dollars;
- always keep **pinned** nodes regardless of size: nodes with a signal of severity ≥ watch, the focused or selected node, and the node of the hovered list row;
- fold the rest into one node "N others · $X" at the bottom of the column, neutral grey, with a count. Ribbons into folded nodes merge into a single ribbon into "others".
- "Others" is expandable the same way as a group (focus mode), and its members are always present in the ranked list on the right.

**Rule 6 — Minimum sizes.** Node height is at least 6 px; a node whose true height would be under 6 px is a candidate for "others" first (Rule 5) and only drawn at the minimum if pinned. Ribbon width is at least 2 px at both ends; a ribbon that would be thinner is merged into the "others" ribbon of its column pair, or, if its target is pinned, drawn at exactly 2 px with a dashed style that the legend names "under 0.5% — not to scale". Nothing is ever drawn at sub-pixel width.

**Rule 7 — Label collision.** Labels are HTML overlays positioned from the layout, not SVG text with shadows.

1. A label sits to the right of its node bar and is limited to `columnGap − 24` px. The last column reserves a 180 px label gutter on its right for the same purpose.
2. Lines: name (13 px / 500) and value (12 px tabular, text-2). Two lines if node height ≥ 34 px; one line "Name · $9.13k" if ≥ 18 px; otherwise no inline label.
3. Truncation is by rule, never mid-word by the browser: use the registry `shortName` if the full name does not fit; then drop the protocol prefix if the column already implies it; then middle-ellipsis for pairs ("sUSDS / USDT"); end-ellipsis is the last resort and never leaves fewer than 6 characters.
4. Labels never overlap ribbons unreadably: each label has a canvas-coloured plate (2 px padding, 85% opacity) behind the text. No text-shadow.
5. If two labels in a column still collide, the one with fewer dollars is hidden. Hidden-label nodes show their label on hover/focus (as a tooltip anchored to the node) and are always in the ranked list.
6. Column headers are sentence case, 12 px, text-3: "Positions", "Venues", "Markets", "Collateral", "Backed by". No "BACKING, LEVEL 2".

**Rule 8 — Focus mode (drill-down).** Clicking a node, a group, "others", or a ranked-list row enters focus mode for that node:

- everything not on a path through the node drops to 12% opacity and loses its labels;
- the layout re-runs **on the focused subgraph only**, with the full height available, so a group's members get real space: the Aave group unfolds into its 10 collateral assets with readable labels and percentages;
- a breadcrumb chip appears above the diagram: "Focused: Aave shared pool collateral ✕"; Esc or ✕ exits; the URL gets `?focus=<id>`;
- the right panel switches from the ranked list to the **node panel** (§3.3.4);
- transition: 420 ms, nodes glide, non-path marks fade (signature moment, §5.6). Reduced motion: instant.

**Rule 9 — Columns by width.**

| Width | Columns |
|---|---|
| ≥ 1280 | Positions · Venues · Markets · Collateral · Backed by |
| 900–1279 | Positions · Venues · Collateral · Backed by. The Markets column is folded: ribbons go venue → collateral, and the market (or pool group) is named on the ribbon's hover and in the panel. |
| < 900 | Table view only. |

A position whose venue has the same name (a single ERC-4626 vault) is not drawn twice: position and venue merge into one node spanning both columns ("Fluid USDC", sub-label "ERC-4626 vault"). This removes the "Fluid USDC → Fluid USD Coin" duplication for every single-vault position.

**Rule 10 — When to switch to the table automatically.** The diagram is replaced by the table view, with a one-line notice ("Too many nodes to draw legibly. Showing the table. [Draw anyway]"), when any of these holds after rules 1–6:

- viewport width < 900 px;
- more than 16 positions (the first column alone exceeds its budget by more than 1.5×);
- more than 45 ribbons remain;
- the diagram height available is under 360 px.

The user's explicit choice (Diagram / Table) is stored and wins over the automatic rule, except under 900 px.

**Rule 11 — Unmapped venues are visible.** A venue whose internals are not read (§6 R-3, flag `unmapped`) ends in a striped block in the Collateral column labelled "Not mapped — vault internals are not read", not in a calm ribbon into its deposit asset. Idle dollars (`role: "idle"`) of mapped vaults go to a slim node "Idle in the vault".

**Result on the live portfolio at 1440**: Positions 7 · Venues 6 (merged with positions where identical) · Markets 2 · Collateral ≤ 11 (USDS, WETH, weETH, wstETH, USDT, WBTC, cbBTC, "5 others", "Not mapped", idle) · Backed by 3–4. About 30 ribbons, none under 2 px.

#### 3.3.3 Marks

- **Ribbons**: source-node category colour at the theme's link opacity (§5.3 raises the light value), blend mode as today. Colour is assigned by the selected axis: ribbons that belong to the axis's row *k* get `cat-k` (rank order, top 7 + slate for the rest); ribbons that belong to no row are neutral grey. This is the existing behaviour; what changes is that the legend says it: "Coloured by collateral".
- **Estimate**: 45° hatch over the fill, once per ribbon. **Unknown backing**: neutral diagonal stripes on the node; loss red only when the signal's severity is high or critical (§6 R-2).
- **Nodes**: 8 px bars, ink-2. Group and "others" nodes have a 2 px dotted outline and a chevron.
- **Loops**: a dashed arc above the diagram with a loop glyph, only in Full detail or in focus mode on a node with the `loop` flag. In Summary detail the node carries the loop glyph instead.
- **Hover**: path highlight as specified in design-direction §6 (non-path 15%, path 85% + accent edge; glow in dark only).

#### 3.3.4 Node panel

Opens in the right 4 columns at ≥ 1280 (replacing the ranked list while focused), as a 400 px overlay drawer at 900–1279, as a bottom sheet below. Structure, top to bottom:

1. Header: icon, name, type line ("Collateral asset · Ethereum"), address chip (copy, explorer link), signal glyphs.
2. One sentence, generated from data: "$2,115 of your portfolio (4.4%) is lent against weETH, through the Aave shared pool. This is a pro-rata estimate."
3. Signals for this node, each with "?".
4. Figures relevant to the type, each with "?": market → supply, borrow, collateral value, utilisation, LLTV, oracle and its kind; venue → TVL, utilisation, curator, withdrawable now; asset → kind, issuer, backing chain.
5. "How your dollars get here": the top three paths as breadcrumb rows with dollars; hovering one highlights it.
6. Actions: "Stress this" (→ `/stress?target=<nodeId>`), "Open in <protocol> ↗", "DefiLlama Risk ↗" when `llamaRiskUrl` exists.

#### 3.3.5 Interactions and keyboard

- Tab order: View-by menu, view toggle, then nodes column by column, top to bottom, then the ranked list. Arrow keys move between nodes (←/→ across columns along the widest ribbon, ↑/↓ within a column).
- Enter on a node: focus mode + panel. Esc: exit focus, return focus to the node.
- `T` toggles Diagram/Table; `[` and `]` cycle the axis.
- Each node has an accessible name: "weETH, collateral asset, $2,115, 4.4% of portfolio, backing unknown".
- The diagram has `role="img"` with a text summary and the table view is always available to assistive tech (the ranked list is the accessible equivalent).

#### 3.3.6 Table view (and 390)

A tree table grouped by the selected axis: each row is an axis row (name, dollars, share, bar, signal glyphs); expanding a row lists the positions that contribute, with dollars and the path as a breadcrumb ("Aave v3 USDC → shared pool → weETH"). On 390 each row is a two-line card; share bar under the name; tap expands. No column is ever clipped.

#### 3.3.7 States

| State | Behaviour |
|---|---|
| Loading | Skeleton: five columns of grey bars, no fake ribbons; ranked list skeleton rows. |
| Empty portfolio | "Nothing to draw yet." + link to Wallets. |
| Only direct holdings | Diagram would be two columns: show the table and the note "All positions are plain token balances. There is nothing to look through." |
| Partial failure | The failed position's node is drawn dashed with an amber glyph at its last known size if available, else omitted and listed under the diagram: "Not drawn: Aave v3 USDT (source failed)". |
| Demo | No change besides the banner. |

### 3.4 Stress Lab

Job: let a lender ask "what if this breaks?" in their own terms, and answer with a number, an honest statement of how sure that number is, and the chain of cause that produces it.

#### 3.4.1 Scenario model for a lender

A lender's money can be hurt in five ways. Each is a scenario **family** with its own wording, controls and presentation. The family is the organising unit of the screen; the four engine shock types are an implementation detail.

| Family | Lender wording | Engine shock | Controls | Typical result kind |
|---|---|---|---|---|
| **Collateral falls** | "The assets borrowers posted lose value." | `asset_price` on one or more collateral assets | Price drop (5–90%) · Oracle behaviour | range |
| **Collateral breaks** | "A collateral asset loses its backing while its oracle keeps the old price." | `asset_price` with a large drop on a synthetic, unregistered or looped collateral, `oracleFollows: "auto"` | Price drop (50–100%) · Oracle behaviour | range, often with a wide upper bound |
| **A stablecoin you hold depegs** | "The dollar-token you deposited trades below $1." | `asset_default` on the denomination asset (all chains) | New price ($0.50–$0.99) | point |
| **A venue fails** | "A vault, pool or protocol is drained." | `venue_failure` on venue, protocol or curator | Share lost (10–100%) | point |
| **An oracle fails** | "The price feed of a market freezes or is wrong." | `oracle_failure` | none | range (estimate to bound) |

Hard rules for presets (the fix for F5):

- **A collateral scenario never targets an asset the user deposits.** If an asset is both a denomination of the user's positions and a collateral somewhere, it can only appear in "A stablecoin you hold depegs", worded as such.
- **Collateral scenarios are sized by collateral dollars** (the `collateral` exposure axis row, i.e. dollars lent against the asset), not by the asset node's total dollars.
- **Drops fit the asset kind.** Volatile assets (`wrapped`, `lst`, `other`): −40%. Stablecoins and synthetics as collateral (`fiat-stable`, `crypto-stable`, `synthetic`, `rwa`, `vault-share`): no "falls 30%" preset; they appear in "Collateral breaks" at −80% only when they carry a risk flag, or not at all.
- **Correlated assets move together.** "ETH falls 40%" shocks every ETH-linked collateral (WETH, wstETH, weETH, rsETH, osETH…) at once, via the registry `priceGroup` (§6 R-7). A single-asset drop of wstETH while WETH stays put is not a scenario a lender should be offered by default.
- **A preset must be able to hurt.** The engine runs every candidate and drops presets whose `high` loss is zero and which have no unmodelled exposure. If a scenario matters but cannot be modelled (Aave collateral before §6 R-8), it is kept and labelled "not modelled yet", never shown as "$0".

#### 3.4.2 How presets are picked from a snapshot

`suggestPresets(snapshot)` v2 (§6 R-7) returns at most six, in this fixed order, skipping any whose condition fails:

| # | Id | Condition | Title template | Rationale line (shown under the title) |
|---|---|---|---|---|
| 1 | `eth-collateral-drop` | collateral dollars in price group `eth` ≥ 1% of portfolio | "ETH falls 40%" | "{share}% of your portfolio is lent against ETH-linked collateral ({n} assets)." |
| 2 | `btc-collateral-drop` | same for group `btc` | "BTC falls 40%" | same pattern |
| 3 | `weak-collateral-break` | the largest collateral row (by collateral dollars) that is unregistered, `synthetic`, flagged `loop`, or priced by a `fixed`/`nav` oracle, and ≥ 0.5% of portfolio | "{asset} loses 80%" | "{asset} backs {share}% of your portfolio and {reason: has no registry record / is priced by a fixed oracle / sits in a backing loop}." |
| 4 | `stable-depeg` | largest denomination symbol family; a second preset for the next family if it is ≥ 20% of portfolio | "{SYM} trades at $0.90" | "{share}% of your portfolio is deposited in {SYM}." |
| 5 | `venue-failure` | largest venue | "{venue} fails" | "Your largest venue: {share}% of the portfolio." |
| 6 | `oracle-failure` | as today (largest fixed or NAV oracle on a non-pooled market) | "{oracle} fails" | "It prices {n} markets holding {share}% of your portfolio." |

If two or more venues share a protocol and together exceed the largest venue, `venue-failure` targets the protocol instead ("Aave v3 fails"). Demo mode keeps its four fixture presets; they get `family` and `rationale` fields too.

#### 3.4.3 Layout

**1440**: two columns inside the content area.

```
Stress                                                              [?]
Pick something that could break. See what it would cost you.

┌ Scenario (4 cols, sticky) ──────────┐┌ Result (8 cols) ───────────────────────┐
│ SUGGESTED FOR THIS PORTFOLIO    [?] ││ ETH falls 40%                           │
│ ◉ ETH falls 40%                     ││ SCENARIO LOSS                       [?] │
│   16% lent against ETH collateral   ││ $0 – $1,860        up to 3.9% of $48,020│
│ ○ weETH loses 80%                   ││ ├──●━━━━━━━━━━┤  modelled $0 · bound $1,860│
│ ○ USDC trades at $0.90              ││ Why a range: the Aave pool is shared…[?]│
│ ○ Fluid USDC fails                  ││                                         │
│ + Build your own                    ││ ┌ How the loss travels ──────────── [?]┐│
│─────────────────────────────────────││ │  loss path diagram                    ││
│ ADJUST                              ││ └───────────────────────────────────────┘│
│ Price drop            −40%  [?]     ││ ┌ Loss by position ───────────────── [?]┐│
│ ━━━━━━━━━●──────────────            ││ │ affected rows only                    ││
│ Oracle  (By type|Follows|Frozen) [?]││ │ 4 positions unaffected · $33,981  ▸   ││
│─────────────────────────────────────││ └───────────────────────────────────────┘│
│ ASSUMPTIONS                     [?] ││ ┌ What this number leaves out ────── [?]┐│
│ Liquidation efficiency  90% ━━●─    ││ │ not-modelled items with dollars       ││
│ Borrower health (Average|At limit)  ││ └───────────────────────────────────────┘│
└─────────────────────────────────────┘└──────────────────────────────────────────┘
```

- The scenario list is a radio group of **cards** (title + rationale line + a small preview of the loss once computed), not a row of chips. The selected card has the accent rule on the left.
- "Adjust" shows only the controls of the selected scenario's family.
- "Assumptions" are **editable** (they are part of the request): η slider 50–100%, borrower health segmented. They show only for families that use them (collateral, oracle). They always remain visible in read-only form in the result's "leaves out" panel footer: "Computed with liquidation efficiency 90%, average borrower health."
- "What this number leaves out" (the *Not modelled* block) is in the result column directly under the evidence, always visible, never collapsed (PRD W5 holds).

**1024**: the scenario column becomes a 300 px left column with the same content; the result column takes the rest. The loss path diagram switches to its compact form (§3.4.5).

**390**: single column in this order: scenario selector (a native-feeling select that opens a bottom sheet of the cards) → result headline → Adjust (collapsed into a "Adjust scenario" disclosure, open by default if the scenario is custom) → loss path as a vertical stepper → loss by position cards → leaves out. A sticky 44 px mini-bar appears when the headline scrolls away: "ETH −40% · $0 – $1,860".

#### 3.4.4 The result headline: showing the range honestly

The headline has four forms. Which one applies is decided from the result (§6 R-8 adds `resultKind`; until then the web derives it as below).

| Form | Condition | Display |
|---|---|---|
| **Point** | `low = v = high` and no unmodelled exposure touched by the scenario | "**−$7,989**" · "16.6% of $48,020". Under it, instead of a range: "Exact for this scenario: a direct repricing with no modelling assumptions." No range bar, no "range $7,989 – $7,989". A single pin on a 0–100% track shows the share. |
| **Range** | `low < high` | "**−$5,536**" with the range on the next line: "between $5,536 and $8,000". A range bar: track = 0 to max(high × 1.25, 2% of portfolio); a filled band from low to high; a solid tick at `v`. Captions under the ends say what each end assumes, taken from the result: low "liquidators recover 100%", high "every borrower is at the limit" or "the market is drained". "Why a range [?]". |
| **Bound only** | `v = 0` and `high > 0` (typical for pooled collateral with the bound model) | "**$0 – $1,860**" in ink (not red), "up to 3.9% of $48,020". Line: "Expected $0 with average borrower health; $1,860 if every borrower is at the liquidation limit." |
| **Not modelled** | `high = 0` and unmodelled exposure touched by the scenario > 0 | No loss number. "**Not modelled**" in text-2, and "$14,038 of your portfolio is exposed to this scenario through the Aave shared pool, which Lookthrough cannot model yet." Link: "Why [?]". Never "$0". |

Further rules:

- If part of the scenario is modelled and part is not, the headline shows the modelled form and a second line in amber: "+ $14,038 exposed but not modelled". This line cannot be collapsed.
- Colour: the figure is loss red only in the Point and Range forms when `v > 0`. A bound-only or zero result is ink.
- The counter animates with the spring from design-direction §6. In Range form the band grows outward from `v`. When a slider moves the result from Range to Point, the band collapses into the pin (220 ms) instead of printing equal endpoints.
- The percentage of the portfolio is always against the priced total, with the same exclusion wording as Overview if something is excluded.
- `approximate: true` (fixture client): a warn badge "approximate — nearest preset" next to the headline, as today.

#### 3.4.5 "How the loss travels": the loss path diagram

The stress view does **not** reuse the exposure sankey. It draws only what the scenario touches, as a causal chain read **left to right from the cause to your money**.

Construction, from `result.trace` and the snapshot:

- Nodes = distinct `trace[].nodeId` whose `lossUsd > 0` in the `high` case, plus every shock origin (always), plus the affected positions, plus one terminal node "Your portfolio".
- Columns by role, left to right: **Shock** (origin assets, oracles, venues) → **Passes through** (backing pass-through assets; column omitted if empty) → **Market** (bad debt or drain; a pooled group counts as one market node) → **Vault / pool** → **Your position** → **Total**.
- Ribbon width = **dollars lost** on that hop (`lossUsd` of the downstream step), on a scale where the Total node's height = `totalLossUsd.high` and is at most 160 px. Minimum ribbon width 2 px. The `v` loss is the solid part of each ribbon; the part between `v` and `high` is drawn hatched on the outside edge, so the range is visible along the whole chain.
- Each node is a small **card**, not a bar: name, the rule in plain words ("bad debt: borrowers owe more than the collateral is worth"), and the node's loss share as "loses 69%". Clicking a card opens the step's receipt: formula, inputs, result (from `TraceStep.formula` / `inputs`).
- Unaffected positions are **not drawn**. Under the diagram a single line: "4 positions are not touched by this scenario ($33,981)."
- Not-modelled exposure is drawn as a dashed, unfilled ribbon from the shock to a dashed card "Aave shared pool — not modelled ($14,038 exposed)". It has no width scale (its loss is unknown); the legend says "dashed = exposed, loss not modelled".
- At most 8 cards per column; beyond that, the smallest fold into "N more ($X)".

Sizes: at 1440 the diagram is 240–360 px tall depending on node count. At 1024 cards drop the rule sentence (it moves to the hover/receipt). At 390 the diagram becomes a **vertical stepper**: one row per trace step in step order, each "node name — rule — loss share — dollars", with a 3 px red rail on the left whose thickness encodes dollars in three steps. No ribbons.

**The wave.** Driven by `trace.step`, starting at step 0 (the shock) on the left and ending at Total on the right:

1. Step *k* starts at `k × 260 ms`. The cards of that step fade their loss badge in; the ribbons leaving them draw from left to right (`pathLength` 0 → 1), with the 24 px bright front and glow from design-direction §6 (dark only).
2. The headline counter starts with step 0 and settles when the last ribbon lands on Total.
3. A slider change does not replay: ribbons and cards tween to the new values (220 ms).
4. "Replay" is a small text button at the diagram's top right. Reduced motion: final state at once, no Replay button.

Direction, scale and cast are the three things that changed: the old wave ran right to left, at portfolio scale, through every unaffected flow.

#### 3.4.6 Loss by position

A table of **affected positions only**, sorted by loss (`v`, then `high`), descending:

| Column | Content |
|---|---|
| Position | name, sub-line protocol · chain; links to the position |
| Value | position value |
| Loss | `−$4,602` in red when > 0; for a range: `−$5,536` with "to $8,000" beneath |
| Share of position | "30%" + a 64 px bar: solid to `v`, hatched to `high` |
| Why | one sentence from the rule chain, in words (table below), with "?" |

Rule chains are rendered as sentences, not "Shock origin → Direct revaluation → Position loss":

| Rules on the path | Sentence |
|---|---|
| `direct_revaluation` | "Deposited in {asset}, which is repriced to ${price}." |
| `market_bad_debt` + `vault_socialization` | "{n} of the vault's markets take bad debt; the vault spreads it over all depositors." |
| `market_drain_bound` + `vault_socialization` | "A market with a frozen oracle can be drained; the vault spreads the loss." |
| `venue_failure` | "Held in {venue}, which loses {pct}%." |
| `backing_passthrough` + … | prefix: "{asset} is {share}% backed by {origin}, so it falls {drop}%. " |
| pooled bound (§6 R-8) | "Upper bound for the shared pool: every borrower at the liquidation limit." |

Below the affected rows:

- a disclosure row "4 positions unaffected · $33,981" (collapsed by default; expanding lists names and values, no "$0 – $0" columns);
- rows for positions with unmodelled exposure are in the main list when they also have a modelled loss, otherwise in a second group headed "Exposed, not modelled", with the exposed dollars and the reason.
- Empty and unpriced positions never appear.

The sum of the Loss column equals the headline `v` (an engine invariant); the table footer states it: "Total −$7,989".

#### 3.4.7 Build your own

"+ Build your own" opens a builder in the scenario column:

1. **What breaks?** A searchable list grouped by family: Collateral (assets by collateral dollars; price groups first: "All ETH-linked collateral"), Stablecoins you hold, Venues and protocols, Curators, Oracles. Each item shows its dollars and share. Assets the user deposits appear only under "Stablecoins you hold".
2. The matching control appears (price drop, new price, share lost).
3. "Add another shock" stacks up to 8; each is a removable chip. A note under two or more shocks: "Shocks are combined, not added. [?]"
4. The scenario gets an auto title ("wstETH −50% + Fluid USDC fails") and a shareable URL.

Entry from elsewhere: "Stress this" in a node panel opens the builder pre-filled with that node.

#### 3.4.8 Controls

- **Price drop / share lost**: slider with a numeric field (type a number, arrows ±1, Shift ±10). Ticks at 10/25/50/75. Value label above the thumb while dragging. Debounce 120 ms; the previous result stays on screen.
- **New price** (stablecoin): slider in dollars ($0.50–$0.99), labelled "$0.90", not "recovery 0.9".
- **Oracle behaviour**: segmented "By type · Follows the price · Frozen". "By type" shows the resolved behaviour beside it: "By type → follows (market oracle)". The word "Fixed" is not used for the user's override; "Frozen" is, so that it is not confused with the `fixed` oracle kind.
- **Liquidation efficiency**: slider 50–100%, default 90%.
- **Borrower health**: segmented "Average (as observed)" / "At the limit (worst case)". Maps to `ltvProfile`.
- Reset link restores the preset's values.

#### 3.4.9 States

| State | Behaviour |
|---|---|
| Loading presets | Skeleton cards; result column skeleton. |
| No presets (empty portfolio) | "Nothing to stress yet." |
| Computing | Previous result stays, dimmed to 60%; headline shows a 12 px spinner after 300 ms. |
| Stress error (`invalid_request`, worker error) | Result column: error panel with the message and "Reset scenario". Scenario column stays usable. |
| Partial source failure | Amber line in the result: "Aave v3 USDT could not be read; it is not part of this scenario." |
| Demo | Fixture presets; banner. |
| Snapshot changed while open | Presets are refetched; a custom scenario is revalidated; if a target no longer exists: "This scenario refers to something that is no longer in your portfolio." |

### 3.5 Positions and Position

#### 3.5.1 Positions list (`/positions`)

The Overview table at full width with two more columns (TVL of the venue; "Depends most on") and three controls: sort (value default, APY, withdrawable), "Group by protocol", "Show empty". Empty positions are listed, when shown, in a separate group at the bottom with one line each. At 390: the same cards as Overview.

#### 3.5.2 Position (`/positions/:id`)

Job: for one position, answer "can I leave, what is it made of, what does it depend on".

**1440** (8 + 4 columns)

```
← Positions
┌ Header (12) ─────────────────────────────────────────────────────────────┐
│ (icon) Aave v3 USDC                      Value [?]   Share price [?]  APY [?]│
│ Aave v3 · Ethereum · 0x98c2…3e4d [copy]  $11,292      —               3.4%   │
│ See on the map →                         11,291.27 aUSDC              base 3.4%│
└──────────────────────────────────────────────────────────────────────────┘
┌ Can I leave? (8) ──────────────────────────── [?]┐┌ Depends on (4) ─── [?]┐
│ All $11,292 can be withdrawn now.                 ││ Protocol  Aave v3      │
│ You are 0.001% of the pool's free liquidity.     ││ Asset     USDC · Circle│
│                                                  ││ Oracle    Aave oracle  │
│ Pool   ████████████████████████▒▒▒▒▒             ││           (market)     │
│        borrowed $2.53B · free $516M · you ▏      ││ Curator   none (DAO)   │
│                                                  ││ Chain     Ethereum     │
│ Now 100% · 24h 100% · 7d 100% · 30d 100%         │└────────────────────────┘
│ Later horizons are not modelled yet. [?]         │┌ Signals (4) ───────────┐
└──────────────────────────────────────────────────┘│ …                      │
┌ What it is made of (8) ─────────────────────── [?]┐└────────────────────────┘
│ Shared pool: your deposit is lent to all          │┌ Pending changes (4) [?]┐
│ borrowers against the pool's collateral.          ││ none in this snapshot  │
│ Shares below are a pro-rata estimate.             │└────────────────────────┘
│ Collateral        Share      Your dollars         │
│ WETH              23%        $2,595               │
│ …                                                 │
└───────────────────────────────────────────────────┘
Receipts: 40 facts behind this page ▸
```

**Header.** Name, protocol · chain, the token address chip. Three figures. Share price shows "—" with the reason in its "?" for protocols without one (Aave: "aTokens grow in balance, not in price"). APY shows base and reward when known; when unknown: "—" and "not available for this protocol yet".

**Can I leave?** Replaces the "How fast can I leave" chart.

- Line 1 is the answer in words: "All $11,292 can be withdrawn now." / "$0 of $6,126 can be withdrawn now." / "$2,100 of $7,000 (30%) can be withdrawn now." / "Not known: the vault does not report it."
- Line 2 is `positionToFree` in words, never as "68.5k×": share ≤ 100% → "You are 0.001% of the pool's free liquidity."; share > 100% → "Your position is 3.2× the free liquidity. You cannot fully exit now."
- The **pool bar**: one bar = `poolTotalUsd`, split into borrowed (ink-3) and free (ok tint), with a marker for the user's position sized to scale and never under 2 px. Labels under it. For ERC-20: no bar; "Held in your wallet. Nothing can queue the exit."
- **Horizons**: four compact cells (Now, 24 h, 7 d, 30 d), each "share · mechanism". When all four are equal (phase 1 always), they are rendered as one muted line plus the note "Later horizons are not modelled yet." The stacked-area chart is removed until horizons can differ; when they do, the cells become a four-step bar ladder (the design-direction §7.4 ladder).
- 0% withdrawable is a warn state with the mechanism and reason ("Withdrawals go through a queue. Queue length is not read yet.").

**What it is made of.** One of four templates by protocol:

- *Shared pool (Aave)*: an explanatory sentence, then **one** table of collateral assets with share and "your dollars", sorted by share, top 8 + "N others". No per-row badge; the panel title carries "estimate" and the "?" explains pro-rata. No Oracle/LLTV/Utilisation columns (they are empty for pooled rows today).
- *Vault with markets (Morpho)*: table of markets: Market (collateral / loan), Share of vault (number + bar), Your dollars, LLTV, Utilisation, Oracle (name + kind chip). Idle is the last row, "Idle in the vault". Rows link to the node on the map.
- *Vault without a breakdown (generic ERC-4626: Fluid, Maple, Sky)*: no table. "Lookthrough does not read inside this vault. It knows the total ($X) and what the vault reports as withdrawable. What the vault lends against is not visible here." + link to the protocol app + "DefiLlama Risk ↗" if known. This is the `unmapped` state and it is styled as coverage (neutral stripe), not as an error.
- *Token (ERC-20)*: "A plain token balance." + issuer and backing chain from the registry.

All tables fit their container at every width; the current clipped "Share of venue" column is a bug.

**Depends on.** The dependency edges of this position as a definition list, each value a link to the node on the map, each label with "?". Unknown names follow §6 R-1 ("Unknown curator" + address chip).

**Signals.** Only this position's signals, risk first, coverage after a divider.

**Pending changes.** A timeline (date, change in words, "in 3 days"). Empty: "No queued changes in this snapshot." Hidden entirely for protocols that have no such concept (ERC-20, Aave) rather than showing an empty panel.

**Receipts.** The fact list moves into a collapsed disclosure at the bottom: "Receipts: 40 facts behind this page". Expanded: a table (what, value, source kind, confidence, block or URL) with search. It is not a column of the page.

**1024**: same panels; the right column goes under the left (Depends on and Signals side by side as two 6-column panels).

**390**: header stacks (figures in a 3-up row); panels in the order Can I leave → Signals → What it is made of → Depends on → Pending → Receipts. Composition tables become two-line rows.

**States**

| State | Behaviour |
|---|---|
| Unknown id | "No such position." + link to Positions. |
| Empty position (< $1) | Header + one panel: "This position is empty. It is kept because it is in your config." No ladder, no composition. |
| Unpriced | Value "—"; a notice: "No price is available for stETH, so dollar figures are missing. Token amounts are exact." Token-denominated figures still render. |
| Source failed | Header with "Could not be read in this snapshot" + the structured error + "Refresh". Other panels hidden. |
| Paused / frozen | A sev-3 notice at the top of "Can I leave?": "Withdrawals are paused by the protocol." |

### 3.6 Wallets and onboarding

Specified in §2.4. Layouts are the single 560 px column at all widths; the wallets table becomes cards under 768 px.

---

## 4. Help system

### 4.1 Components and behaviour

**`HelpTip` — the "?" affordance**

- A 16 px circled question mark (icon set, 1.5 px stroke), colour text-3, accent on hover/focus. Hit area 24×24 px on fine pointers, 44×44 on coarse pointers.
- Placement: immediately after the label it explains (panel titles, column headers, stat labels, control labels, legend items), 6 px gap. Never after a number: clicking a number opens its receipt.
- It is a `button` with `aria-label="Help: {topic title}"`, `aria-expanded`, `aria-controls`.

**Popover (short topics)**

- Opens on click, Enter or Space. On fine pointers it also opens after 350 ms of hover and closes 200 ms after the pointer leaves both trigger and popover; a click pins it.
- 340 px wide, surface-3, radius 8, the standard popover shadow; arrow-less; placed below-start, flipping to stay in the viewport.
- Content, fixed structure, at most about 110 words:

  ```
  Withdrawable now
  What it is       one or two sentences
  How it is computed   one or two sentences, formula in mono if any
  How to use it    one or two sentences
  Keep in mind     caveats, optional
  [ Open in guide → ]                         [ See this number's source ]
  ```

  "See this number's source" appears when the tip sits next to a `Figure` and opens that figure's receipt.
- Non-modal `role="dialog"` labelled by its title; focus moves to the popover on keyboard open; Tab cycles inside; Esc closes and returns focus to the trigger. Only one popover is open at a time.

**Help panel (long topics and screen guides)**

- A right-side drawer, 420 px, opened by: the "?" in the header (shows the guide for the current screen), "Open in guide →" in a popover, the "?" next to a page title or a chart title, or the `?` key.
- Content: the topic in full (the same four parts, without the word limit, plus an annotated miniature for charts), then "Related" links, then a search field over all topics.
- At ≥ 1440 the panel **pushes** the content (the page stays usable while reading); below that it overlays with a scrim-less shadow. It persists across navigation and updates to the new screen's guide unless a topic was opened explicitly.
- Esc closes; focus returns to the opener.

**Mobile (< 768)**

- Both popover and panel are **bottom sheets**: popover = auto height up to 60% of the viewport; panel = 92% height with a grab handle. Swipe down or the close button dismisses. No hover behaviour.

**Keyboard summary**

| Key | Action |
|---|---|
| `?` | open or close the help panel for the current screen (ignored while typing in a field) |
| Enter / Space on a "?" | open its popover |
| Esc | close the topmost popover, sheet or panel |
| `/` inside the help panel | focus search |

**Relation to the provenance popover.** Two different questions, two affordances: a **number** answers "where does this exact figure come from" (receipt: fact, source, block); a **"?"** answers "what does this metric mean". Each links to the other.

**Content model.** One registry, `apps/web/src/help/topics.ts`: `{ id, title, what, how, use, caveats?, formula?, related: id[], screen }`. The popover, the panel and `/help` all render from it. Tests: every `<HelpTip id>` used in the app exists in the registry; every registry topic is referenced by at least one tip or is marked `glossaryOnly`; no topic's popover text exceeds 110 words.

**Help page (`/help`).** Sections: "How to read each screen" (the five screen guides), "Metrics", "Signals and flags", "Stress scenarios and rules", "Glossary A–Z". A sticky search field filters all sections. Each topic has an anchor.

### 4.2 Help copy

Format: **Title** `topic-id` — *What* · *How* · *Use* · *Keep in mind*. Formulas follow PRD §7 and ARCHITECTURE §6. This is the shipped copy; edit it here first.

#### 4.2.1 Global

**Snapshot** `snapshot`
- What: Everything on screen is one snapshot: a consistent reading of your positions taken at a single block per chain.
- How: The server reads all on-chain values through one multicall at a pinned block per chain, adds Morpho's REST data, and computes the rest locally. Nothing updates between snapshots.
- Use: Check the age before acting on a number. Refresh from the data status chip.
- Keep in mind: Morpho's API answers at its own last indexed block, which can lag the chain by a few blocks.

**Data health** `data-health`
- What: Whether each data source answered when the snapshot was taken.
- How: Each adapter read (an Aave reserve, a Morpho vault, a token balance) is one source. A source that fails is marked failed; the positions it feeds are shown as "could not be read" and are left out of totals.
- Use: If a source failed, refresh. If it keeps failing, the message says whether it is your RPC (rate limit, timeout) or the protocol's API.
- Keep in mind: A failed source never becomes a zero. Missing is shown as missing.

**Where each number comes from** `provenance`
- What: Every number has a receipt. Click any number to see it.
- How: A number is stored as a fact with a source: a contract call (chain, block, contract, function), an HTTP response (URL, JSON path, time), a registry record, an assumption, or a formula over other facts. Derived numbers list their inputs, down to raw reads.
- Use: Use it to verify a figure on a block explorer, or to see which inputs make a number an estimate.

**How sure a number is** `confidence`
- What: Each number is exact, an estimate, a bound, or unknown.
- How: Exact: read directly or computed only from exact inputs. Estimate: a model was involved (for example pro-rata shares of a shared pool). Bound: a worst-case or best-case limit, not an expected value. Unknown: no data; shown as "—". A derived number takes the weakest confidence of its inputs.
- Use: Estimates have a dotted underline. Bounds are written with "up to" or "at least". Treat an estimate as the right order of magnitude, not as an accounting figure.

**Demo data** `demo`
- What: The demo shows a fictional $100,000 portfolio.
- How: All values come from fixtures in the repository. Real protocol names are used as landmarks; the vault with the problem collateral ("Hightide") and its assets are invented. Stress results are computed for real by the same engine, in your browser.
- Use: Explore the screens. To see your own wallet, run Lookthrough locally (Wallets explains how).

**Who sees your address** `privacy-rpc`
- What: Lookthrough is read-only and local. Your address still has to be sent to whoever answers the blockchain queries.
- How: Balances are read through an RPC endpoint per chain. If you set `LOOKTHROUGH_RPC_<chainId>`, only that provider sees the address. If not, a public RPC is used and its operator can log the address with your IP. Morpho vault positions are looked up through Morpho's public API, which also receives the address.
- Use: Set your own RPC URLs to limit exposure. The Wallets page shows which endpoint each chain uses.
- Keep in mind: No keys or signatures are ever requested. There is no telemetry and no hosted backend.

#### 4.2.2 Overview

**Total value** `total-value`
- What: The dollar value of all positions in the selected wallets.
- How: Sum of each position's value. A position's value is its token balance × share price (for vaults) × the asset's USD price. Prices come from the Aave oracle on the snapshot block (Chainlink feeds); a registered stablecoin with no feed is taken at $1 and marked as an assumption.
- Use: Compare with your wallet app; they should agree within about 0.5%.
- Keep in mind: A position without a price is excluded and named under the total. Rewards not yet claimed are not included.

**Withdrawable now** `withdrawable-now`
- What: How much you could withdraw right now if you tried to exit every position.
- How: For each position, min(your value, the venue's free liquidity). Free liquidity is: Aave: the underlying held by the aToken contract; Morpho V2: idle assets + the liquidity adapter; Morpho V1: idle + available liquidity of the withdraw-queue markets; ERC-4626: `maxWithdraw`; tokens: the full balance. The total is the sum.
- Use: A low share means part of your money waits on borrowers repaying or on a queue.
- Keep in mind: It assumes nobody else withdraws first. It ignores gas and slippage. A paused venue counts as zero.

**Stated APY** `stated-apy`
- What: The yield the venues report, averaged over your positions by value.
- How: Σ(value × stated APY) ÷ Σ(value), over positions whose APY is known. The line under it says what share of your value that covers. Aave's APY is computed from the reserve's liquidity rate.
- Use: A rough sense of what the portfolio earns.
- Keep in mind: It is the venue's own number, not realised yield. Positions with no reported APY are left out, not counted as zero. Reward tokens are not included unless shown.

**Needs attention** `signals`
- What: Things in this snapshot that could cost you money or stop you leaving, most important first.
- How: Deterministic rules run on every snapshot: a market priced by a fixed or NAV oracle, collateral in a backing loop, a paused or frozen venue, a queued curator change, low withdrawable liquidity, a large share in one dependency, and others. Each has a severity and the dollars it concerns. Items are ranked by severity, then dollars.
- Use: Open an item to see the node it refers to. A signal is a prompt to look, not a prediction.
- Keep in mind: Lookthrough does not estimate probabilities and does not give advice. Missing data is reported separately, as coverage.

**Look-through coverage** `coverage`
- What: How much of your portfolio Lookthrough could actually see inside.
- How: Mapped: dollars traced to their collateral (or held directly). Not mapped: dollars in vaults whose internals are not read. Unknown backing: dollars that rest on an asset with no registry record. Estimated: dollars whose path is a pro-rata estimate of a shared pool. Shares are of total value.
- Use: Low coverage means the calm picture may only reflect missing data. Follow the link to see which vaults are not mapped.
- Keep in mind: "Not mapped" and "unknown" are not accusations. They say what this tool cannot verify.

**Worst standard scenarios** `scenario-teaser`
- What: The largest losses among the scenarios suggested for this portfolio.
- How: Each suggested scenario is run through the stress engine on the current snapshot; the three with the largest upper-bound loss are listed. A range means the result depends on assumptions.
- Use: Click one to open it in Stress, see how the loss travels and change the size of the shock.
- Keep in mind: These are "what if" numbers with no probability attached.

**What your money stands on** `stands-on`
- What: Five views of the same dollars: where they sit, and what they depend on.
- How: "Where it sits" splits the portfolio by venue and sums to 100%. The other four show how much of the portfolio depends on each collateral asset, issuer, oracle and curator. One dollar can depend on several of them at once, so those rows overlap and do not sum to 100%.
- Use: Look for one name that carries a large share on several bars. Hover a position below to see its dollars light up on every bar.

**Overlapping and splitting views** `overlap-vs-partition`
- What: Two kinds of breakdown that must be read differently.
- How: A split (venue, protocol, asset, chain) assigns every dollar to exactly one row, so rows sum to 100%. A dependency view (collateral, issuer, oracle, curator) lists what each dollar relies on; a USDT deposit lent against sUSDS relies fully on Tether and fully on Sky, so the rows can sum to more than 100%.
- Use: For splits, look at concentration. For dependencies, read each row on its own: "this much of my money is hurt if this one thing fails".

**Effective number** `n-eff`
- What: How many equal-sized pieces your split is equivalent to.
- How: With shares sᵢ of the portfolio, HHI = Σ sᵢ² and effective number = 1 ÷ HHI. Four equal venues give 4.0; one venue at 70% and three at 10% give about 1.9.
- Use: A value far below the row count means a few rows dominate.
- Keep in mind: It exists only for splits. It is not defined for overlapping views and is not shown there.

**Largest share** `top1-share`
- What: The share of the portfolio on the biggest row of the selected view.
- How: Row dollars ÷ total value, for the first row.
- Use: The quickest read of single-name concentration.

**Position value** `position-value`
- What: What this position is worth in dollars.
- How: Vault shares × `convertToAssets` × asset price, or aToken balance × asset price, or token balance × price, all on the snapshot block.
- Keep in mind: It is the redeemable value on paper, not what you could withdraw now.

**Share of portfolio** `share-of-portfolio`
- What: This row's dollars as a share of total value.
- How: Row dollars ÷ total value.

**Withdrawable now (per position)** `exit-now`
- What: The share of this position you could withdraw at once.
- How: min(value, venue free liquidity) ÷ value.
- Keep in mind: See "Withdrawable now" for how free liquidity is read per protocol.

**Depends most on** `top-dependency`
- What: The collateral asset that the largest part of this position is lent against.
- How: The largest collateral row among this position's paths. "Not mapped" means the vault's internals are not read.

#### 4.2.3 Exposure Map

**How to read the map** `map-guide`
- What: A flow diagram of your dollars: from each position, through the vault or pool, into the markets it lends to, the collateral borrowers posted, and what that collateral is backed by.
- How: The width of every ribbon is dollars of your portfolio. Where a flow splits, the vault allocates that share. Collateral and backing ribbons do not mean you own those assets: they mean your loan depends on them. Small items are grouped into "others"; click any node to focus on it and unfold its details.
- Use: Follow the thickest ribbons to the right edge. That is what most of your money ultimately rests on. Striped or hatched marks are where the picture is uncertain.
- Keep in mind: The diagram is scaled to your portfolio, not to the size of the protocols.

**Ribbon width** `map-width`
- What: The dollars of your portfolio that flow along that link.
- How: Allocation links carry parent dollars × share. Dependency links (collateral, backing) carry the parent's dollars in full, or × the backing share. Ribbons under 2 px are merged into "others" or drawn dashed and not to scale.

**View by** `map-axis`
- What: Which question the colours and the ranked list answer.
- How: The selected view takes each dollar's paths and groups them by where they end on that axis. Ribbons are coloured by the row they belong to; the list beside the map ranks the rows.
- Use: Collateral answers "what are my loans secured by". Issuer: "whose promise is it". Oracle: "who sets the price that triggers liquidations". Curator: "who can change where the vault lends". Venue, protocol, asset and chain show how the money is split.

**Collateral view** `axis-collateral`
- What: Dollars of your portfolio lent against each collateral asset.
- How: For each market your vaults lend to, your share of that market counts in full towards its collateral asset. Only the "lent against" relation counts here; holding the asset directly does not.
- Use: The top rows are the assets whose price fall would create bad debt for you.
- Keep in mind: For shared pools the rows are pro-rata estimates. Rows overlap.

**Issuer view** `axis-issuer`
- What: Dollars that depend on each issuer's asset, whether you deposited it or it is collateral or backing.
- How: Every asset with a registry record points to its issuer. A dollar counts towards an issuer if any path from it reaches one of the issuer's assets.
- Use: Shows reliance on one issuer across unrelated positions.
- Keep in mind: Rows overlap, often heavily: one deposit depends on the issuer of the deposited asset and on the issuer of the collateral.

**Oracle view** `axis-oracle`
- What: Dollars in markets priced by each oracle.
- How: Each market names the oracle that prices its collateral. Your dollars in that market count towards that oracle. The registry gives the oracle's kind: market, NAV, fixed or composite.
- Use: A large row on a fixed or NAV oracle means liquidations there will not react to a market price fall.

**Curator view** `axis-curator`
- What: Dollars in vaults managed by each curator.
- How: A vault's curator (the role that sets allocations and caps) comes from the protocol; its name comes from the registry.
- Use: The curator can change what your deposit is lent against. Check "Pending changes" on the position for queued changes.

**Venue, protocol, asset, chain views** `axis-partition`
- What: Four ways to split the portfolio so that rows sum to 100%.
- How: Venue: the vault or pool (or the token itself for a plain balance). Protocol: the protocol whose contracts hold it. Asset: the asset you deposited. Chain: the network. The summary shows the largest share and the effective number of rows.

**Shared pool collateral** `pooled-group`
- What: One node that stands for all the collateral in a shared lending pool such as Aave v3.
- How: In a shared pool every deposit is lent against the whole pool's collateral; no part of it is tied to a particular borrower. Lookthrough splits your deposit across the pool's collateral assets in proportion to their dollar size (collateral-enabled reserves above 1% of the base). That split is an estimate.
- Use: Click the node to unfold the assets. Read the shares as "roughly this much of my deposit is secured by this asset".
- Keep in mind: The real borrower mix behind your deposit is unknown without indexing every pool user. Stress results for these dollars are bounds, not expected values.

**Others** `map-others`
- What: Items too small to draw legibly, grouped.
- How: Each column shows its largest items; the rest are summed into "N others". Anything flagged at "watch" or above is never grouped.
- Use: Click to unfold, or read them in the list beside the map.

**Hatched ribbon (estimate)** `map-estimate`
- What: The dollars on this ribbon are an estimate.
- How: The path passes through a shared pool (pro-rata split) or uses an estimated input such as a market's collateral value.

**Unknown backing** `flag-unknown-backing`
- What: The registry has no record of what backs this asset.
- How: Backing is not on-chain data; it is curated in `registry/assets.yaml` with a source for every record. An asset without a record is drawn striped, and everything behind it is treated as unknown.
- Use: Check the dollars involved. A small pro-rata share of a shared pool is a gap in the registry. A large share in an isolated market deserves a look at the asset itself.
- Keep in mind: Unknown is not the same as bad. The token's on-chain symbol is shown as a hint only; a token can call itself anything. You can add a record by pull request.

**Not mapped** `flag-unmapped`
- What: A vault whose internals Lookthrough does not read.
- How: For a generic ERC-4626 vault only the balance, total assets and `maxWithdraw` are read. What the vault does with the money is not visible to the tool.
- Use: Treat these dollars as "depends on this vault and its operator, details unknown here". Use the protocol's own page or DefiLlama Risk for the breakdown.

**Backing loop** `flag-loop`
- What: This asset is partly backed by an asset that is in turn backed by it.
- How: The registry's backing links are searched depth-first; a link that returns to an asset already on the path is marked and drawn as a dashed arc. Both assets get the flag.
- Use: In a loop, the backing does not add independent value: a loss in either asset weakens the other.
- Keep in mind: The look-through does not follow the loop twice, so dollars are not double-counted.

**Stale registry record** `flag-stale-registry`
- What: The registry record for this asset was last reviewed more than 90 days before the snapshot.
- How: Compares the record's `reviewedAt` date with the snapshot time.
- Use: The stated backing may have changed. Check the record's source link.

**Fixed oracle** `flag-fixed-oracle`
- What: This market's collateral is priced at a fixed value, not at a market price.
- How: The oracle's kind comes from `registry/oracles.yaml`.
- Use: If the collateral loses value on the market, this oracle will not notice, no liquidations will happen, and the gap becomes bad debt for lenders. Try it in Stress.
- Keep in mind: Fixed pricing is common and reasonable for assets redeemable at par. It is a structural fact, not an alarm by itself.

**NAV oracle** `flag-nav-oracle`
- What: The collateral is priced by its issuer's reported net asset value.
- How: From the oracle registry.
- Use: The price follows what the issuer reports, not what the market pays. Stress treats it like a fixed oracle.

**Paused / Frozen** `flag-paused`
- What: The protocol has restricted this venue.
- How: Read from the protocol (Aave reserve flags). Paused or inactive: no withdrawals; withdrawable is zero at every horizon. Frozen: no new deposits or borrows, withdrawals still work.

**Pending change** `flag-pending-change`
- What: The vault's curator has queued a change that has not taken effect yet.
- How: Read from Morpho's pending fields: cap changes, adapter removals, new markets, with the time they become executable.
- Use: Open the position to see what changes and when. A cap increase on a risky market changes what your deposit can be lent against.

**Source error** `flag-source-error`
- What: The data for this item could not be read in this snapshot.
- How: The adapter's call failed after retries. The item's numbers are missing, not zero.

**Idle in the vault** `map-idle`
- What: The part of a vault's assets that is not lent to any market.
- How: 1 − the sum of the vault's market allocation shares, times your dollars in the vault.
- Use: Idle dollars depend only on the deposited asset and the vault contract. They are also the first liquidity for withdrawals.

**Backed by** `map-backing`
- What: What the collateral asset itself rests on, followed to the end of the chain.
- How: From the registry, up to four levels deep. A link carries the collateral's dollars × the backing share. Intermediate steps are folded into the ribbon and listed in the panel.

**Market figures** `market-figures`
- What: The state of the lending market behind a node.
- How: Supply: total lent. Borrow: total borrowed. Utilisation = borrow ÷ supply. Collateral value: collateral amount × oracle price (Morpho: last daily point of the state history; an estimate). LLTV: the loan-to-value at which a borrower is liquidated.
- Use: High utilisation means little room to withdraw. Collateral value close to borrow ÷ LLTV means borrowers are near liquidation.

**Top paths** `top-paths`
- What: The three largest routes by which your dollars reach this node.
- How: Each path runs from the wallet down the allocation tree and then along dependency links; its dollars are the tree node's dollars × the backing shares on the way. Ranked by dollars.

#### 4.2.4 Stress Lab

**How to use Stress** `stress-guide`
- What: A calculator for "what if this breaks". You choose an event; it follows the loss through markets and vaults to your positions.
- How: The engine applies fixed rules to the current snapshot: collateral loses value → a market cannot cover its loans → the vault spreads that bad debt over depositors → your position loses its share. The result is a loss, a range where the answer depends on assumptions, the steps taken, and a list of what was left out.
- Use: Start with a suggested scenario. Move the slider to find where losses begin. Read "What this number leaves out" before trusting a small number.
- Keep in mind: These are scenarios, not forecasts. No probability is implied. The model is aggregate: it does not know individual borrowers.

**Suggested scenarios** `stress-presets`
- What: Scenarios chosen for this portfolio from the current snapshot.
- How: Fixed rules pick: a fall of ETH-linked and BTC-linked collateral if you lend against them; the weakest-looking collateral you rely on; a depeg of the stablecoin you hold most; the failure of your largest venue; the failure of a fixed or NAV oracle. A scenario that cannot affect you is not offered.
- Use: The line under each title says why it was chosen.

**Collateral falls** `family-collateral-drop`
- What: The assets borrowers posted as collateral lose market value.
- How: For each market secured by a shocked asset, with borrow B, supply S, collateral value V, drop x and liquidation efficiency η: if the oracle follows the price, liquidations recover V·(1−x)·η and bad debt = max(0, B − V·(1−x)·η). If the oracle does not follow, nothing is liquidated and bad debt = max(0, B − V·(1−x)). Lenders in the market lose min(1, bad debt ÷ S).
- Use: Find the drop at which bad debt starts: below it, over-collateralisation absorbs the fall.
- Keep in mind: All linked assets in a price group fall together. Shared pools give a bound, not an expected loss.

**Collateral breaks** `family-collateral-break`
- What: A collateral asset loses most of its value, typically while its oracle keeps reporting the old price.
- How: Same formulas as "Collateral falls". With an oracle that does not follow, there are no liquidations; and if the remaining value 1−x is below the market's LLTV, the upper bound is the whole supply of the market, because borrowers can take the remaining liquidity against overvalued collateral.
- Use: This is the pattern behind losses in vaults with neutral names. Watch how far the loss travels from one small market.

**A stablecoin you hold depegs** `family-stable-depeg`
- What: The asset your deposits are denominated in trades below $1.
- How: Every position denominated in that asset, on every chain, is repriced: loss = value × (1 − new price). Markets that use the same asset as collateral are shocked by the same amount.
- Use: Shows how much of the portfolio is simply "long this stablecoin".
- Keep in mind: This is a mark-to-market loss. If the peg returns, so does the value.

**A venue fails** `family-venue-failure`
- What: A vault, pool, protocol or curator loses a share of what it holds, for example through an exploit.
- How: loss = your dollars passing through it × the share lost. For a protocol or curator, every venue under it is affected.
- Use: The bluntest scenario: your maximum exposure to one set of contracts or one operator.

**An oracle fails** `family-oracle-failure`
- What: A price feed freezes or reports a wrong price.
- How: For each market it prices: expected loss share = (S − B) ÷ S, the free liquidity that can be borrowed against mispriced collateral; upper bound = the whole supply.
- Keep in mind: Shared pools are not modelled for this scenario.

**Price drop** `ctl-price-drop`
- What: How far the shocked asset's market price falls.
- How: x in the formulas: collateral value becomes V·(1−x).
- Use: Drag to find the threshold where the loss leaves zero.

**New price** `ctl-new-price`
- What: The price the stablecoin trades at in the scenario.
- How: The engine's "recovery": $0.90 means each $1 of that asset is worth 90 cents.

**Share lost** `ctl-loss-pct`
- What: How much of the venue's assets are lost.
- How: 100% is a total loss; 30% models a partial exploit or a haircut.

**Oracle behaviour** `ctl-oracle`
- What: Whether the market's oracle notices the price fall.
- How: "By type" uses the registry: market and composite oracles follow the price; fixed, NAV and unknown oracles do not. "Follows the price" and "Frozen" override that for every affected market.
- Use: Switch to "Frozen" to see what happens when liquidations never start. This is usually the worse case for a lender.

**Liquidation efficiency (η)** `ctl-eta`
- What: The share of the collateral's post-shock value that liquidators actually recover.
- How: Recovered = V·(1−x)·η. Default 90%. It stands in for slippage, liquidator incentives and thin DEX liquidity, which are not modelled directly.
- Use: Lower it to model a disorderly market. It has no effect when the oracle does not follow (no liquidations).

**Borrower health** `ctl-ltv-profile`
- What: How close to liquidation borrowers are assumed to be before the shock.
- How: "Average" uses the market's observed collateral value V. "At the limit" assumes V = B ÷ LLTV: every borrower sits exactly at the liquidation threshold. That is the worst case.
- Use: "At the limit" is what the upper end of the range uses.

**Scenario loss** `stress-loss`
- What: What the scenario would cost the portfolio, in dollars and as a share of total value.
- How: The sum of position losses. A position's loss = its value × its venue's loss share, never more than its value.

**Range** `stress-range`
- What: The lowest and highest loss consistent with the scenario under different assumptions, around the central estimate.
- How: Central: your chosen borrower health and η. Low: average borrower health with η = 100%. High: every borrower at the limit; or, for a frozen oracle that can be drained, the whole market supply. For shared pools the central value uses pool-wide averages and the high end assumes every borrower at the threshold.
- Use: If your decision changes between the low and high end, the scenario is too uncertain to rely on the middle.
- Keep in mind: When low, central and high are equal the result is exact for the scenario (a direct repricing) and no range is shown. The range is not a confidence interval.

**What this number leaves out** `stress-not-modelled`
- What: Effects the model does not include, with the dollars they concern.
- How: Always listed: exit order (lenders who withdraw before bad debt is realised leave the loss to those who stay); DEX depth and liquidation cascades (η stands in); markets with missing data. Shared pools are bounded, not modelled borrower by borrower.
- Use: A small loss with a large "left out" amount is not a reassuring result.

**How the loss travels** `stress-path`
- What: The chain of cause from the shock to your positions.
- How: Each box is one step of the calculation; ribbon width is dollars lost at that step. Solid = central estimate, hatched edge = up to the high end, dashed = exposed but not modelled. Click a box for its formula and inputs.
- Use: Read left to right. The narrowest point is where the structure protected you; where the ribbon stays wide, nothing absorbed the loss.

**Loss by position** `stress-positions`
- What: Each affected position's loss and why.
- How: From the engine's per-position results. "Share of position" = loss ÷ position value. Unaffected positions are folded.

**Combining shocks** `stress-compose`
- What: How several shocks in one scenario add up.
- How: Independent losses on the same thing combine as 1 − Π(1 − dᵢ), not as a sum: two 50% losses make 75%, not 100%. A vault's loss is still the allocation-weighted sum over its markets.
- Keep in mind: Shocks are treated as independent. Correlation between them is not modelled beyond price groups.

**Step: shock** `rule-shock-origin` — The starting point: the asset, venue or oracle you chose, with the size of the shock.

**Step: passed through backing** `rule-backing-passthrough` — An asset falls because part of its backing fell. drop(B) = min(1, Σ over backing paths of share × drop(A)), up to four levels.

**Step: market bad debt** `rule-market-bad-debt` — Borrowers owe more than their collateral now covers. Bad debt = max(0, B − V·(1−x)·η) with a following oracle, or max(0, B − V·(1−x)) without. Lenders' loss share = min(1, bad debt ÷ S).

**Step: market can be drained** `rule-market-drain-bound` — With a failed or frozen oracle, borrowers can take the market's remaining liquidity against mispriced collateral. Estimate (S − B) ÷ S; upper bound the whole supply.

**Step: vault spreads the loss** `rule-vault-socialization` — The vault's loss = Σ(allocation to market × that market's loss share); every depositor loses the same share: vault loss ÷ vault TVL.

**Step: direct repricing** `rule-direct-revaluation` — The position is denominated in the shocked asset: loss = value × (1 − new price).

**Step: venue failure** `rule-venue-failure` — loss = dollars through the venue × share lost.

**Step: position loss** `rule-position-loss` — Your position's value × its venue's loss share, capped at the position's value.

#### 4.2.5 Position

**Share price** `share-price`
- What: How many units of the underlying asset one vault share redeems for.
- How: `convertToAssets(1 share)` on the snapshot block.
- Use: A share price that falls between snapshots means the vault has realised a loss.
- Keep in mind: Aave positions have no share price; the aToken balance itself grows.

**APY (position)** `position-apy`
- What: The yield the venue states for this position: base rate plus rewards when reported.
- How: Aave: from the reserve's current liquidity rate. Morpho and generic vaults: not available yet.
- Keep in mind: A stated rate at one block; it moves with utilisation.

**Can I leave?** `exit`
- What: How much of this position can be withdrawn, and through what mechanism.
- How: Withdrawable = min(your value, free liquidity of the venue), read per protocol (see "Withdrawable now"). Mechanisms: instant (liquidity is there), queue (a withdrawal queue), DEX (selling the share token), limit expansion (a rate-limited allowance that grows over time), unknown (not reported).
- Use: If less than 100% is withdrawable, the rest depends on borrowers repaying or other depositors not leaving first.
- Keep in mind: In this version the 24 h, 7 d and 30 d horizons repeat the "now" value; queues and rate limits are not modelled yet.

**Your size against free liquidity** `position-to-free`
- What: How big your position is compared with what the venue can pay out right now.
- How: position value ÷ free liquidity. Under 100% you fit; over 100% you cannot fully exit at once.
- Use: The smaller, the less you depend on other depositors' behaviour.

**Pool liquidity bar** `pool-bar`
- What: The venue's total deposits split into borrowed and free, with your position marked to scale.
- How: Borrowed = total − free. Utilisation = borrowed ÷ total.

**What it is made of** `composition`
- What: What the venue as a whole lends against, and your pro-rata dollars in each part.
- How: Each row is a market or a collateral asset with its share of the venue. Your dollars = your position value × that share.
- Keep in mind: Shares are of the whole venue; every depositor has the same mix.

**LLTV** `lltv`
- What: Liquidation loan-to-value: the debt-to-collateral ratio at which a borrower can be liquidated.
- How: Set per market by the protocol. At 86%, a borrower with $100 of collateral is liquidated when debt reaches $86.
- Use: A higher LLTV leaves less cushion: the collateral needs to fall by less before loans are under water.

**Utilisation** `utilization`
- What: The share of supplied assets currently borrowed.
- How: borrow ÷ supply.
- Use: Near 100%, withdrawals have to wait for repayments.

**Depends on** `position-deps`
- What: Everything this position relies on besides its collateral: the protocol's contracts, the deposited asset and its issuer, the oracle, the curator, the chain.
- How: The dependency links of the position's venue in the risk graph.

**Pending changes** `pending`
- What: Changes the curator has queued for this vault, with the earliest time they can execute.
- How: From Morpho's pending fields. Kinds: cap change (a market may receive more or less), adapter removal, new market, other.
- Use: Check before a change takes effect whether you are comfortable with what the vault will be allowed to do.

**Receipts** `receipts`
- What: The full list of facts behind this page.
- How: Every fact with its value, source and confidence. Derived facts link to their inputs.

#### 4.2.6 Wallets

**Adding a wallet** `wallet-add`
- What: Give Lookthrough an address; it finds the positions and takes a first snapshot.
- How: The server checks every Aave v3 reserve on both chains, Morpho vault positions through Morpho's API, and balances of the ERC-4626 vaults and tokens listed in the registry. Balances under $1 are ignored. The address is saved in the local config file, readable only by you.
- Keep in mind: Positions in protocols without an adapter are not found. Nothing is signed and no funds can be moved.

**What is checked** `wallet-coverage`
- What: The protocols and chains discovery covers.
- How: Ethereum and Base. Aave v3 (all reserves), Morpho vaults V1 and V2, ERC-4626 vaults and ERC-20 tokens present in the registry.
- Use: A position that is missing is probably in an unsupported protocol. It can be added by hand in `lookthrough.config.json` if it is an ERC-4626 vault or a token.

**Removing a wallet** `wallet-remove`
- What: Stops reading the address.
- How: Removes it from the local config and takes a new snapshot without it. Earlier snapshots keep their data in the local database.

### 4.3 Glossary (the A–Z section of `/help`)

| Term | Definition |
|---|---|
| Allocation | The share of a vault's assets lent to one market. Allocations plus idle sum to 100%. |
| Bad debt | Debt that the borrower's collateral can no longer cover. Lenders in the market absorb it. |
| Backing | What an asset's value rests on: reserves, another token, an off-chain fund. Recorded in the registry. |
| Bound | A worst-case (or best-case) limit, as opposed to an expected value. |
| Collateral | Assets borrowers post to secure loans. If their value falls too far, loans go under water. |
| Composite oracle | An oracle that combines several feeds (for example an exchange rate × a market price). Treated as following the market. |
| Curator | The party that decides which markets a vault lends to and sets its caps. |
| Denomination | The asset you deposited and are owed back (for example USDC). Shown as "Asset" in the UI. |
| Dependency | Something all of a dollar relies on at once (issuer, oracle, curator, protocol, chain, collateral). Does not split the dollar. |
| Effective number (N_eff) | 1 ÷ Σ shares². How many equal parts a split is equivalent to. |
| Estimate | A number that involved a model, such as pro-rata shares of a shared pool. |
| Fact | A stored value with its source and confidence. Every number on screen is one. |
| Fixed oracle | An oracle that reports a constant price regardless of the market. |
| Free liquidity | Assets a venue can pay out right now. |
| HHI | Herfindahl–Hirschman index: Σ shares². 1 means everything in one row. |
| Idle | Vault assets not lent to any market. |
| Issuer | The entity that issues an asset and stands behind its redemption. |
| Liquidation | Selling a borrower's collateral to repay their debt once it crosses the LLTV. |
| Liquidation efficiency (η) | The share of collateral value liquidators actually recover. |
| LLTV | Liquidation loan-to-value threshold of a market. |
| Look-through | Seeing through a wrapper (a vault share) to what it actually holds and depends on. |
| Loop | Two assets that back each other, directly or through others. |
| Market | An isolated lending pair: one loan asset, one collateral asset, one oracle, one LLTV. |
| NAV oracle | An oracle that reports the issuer's net asset value. |
| Not mapped | A vault whose internals this tool does not read. |
| Opaque / unknown backing | Backing that is off-chain or has no registry record. |
| Oracle | The contract that tells a market what the collateral is worth. |
| Position | One holding of yours: a vault share, a pool deposit, or a token balance. |
| Price group | Assets that are assumed to move together in a scenario (for example ETH and its staking derivatives). |
| Pro-rata | In proportion to size. Used to split a shared-pool deposit across the pool's collateral. |
| Receipt | The source details of a number: contract call, URL, registry record or formula. |
| Registry | The curated, open files that say what assets are backed by, what kind each oracle is, and who each curator is. |
| Shared pool | A lending pool where all deposits are lent against all collateral (Aave v3). |
| Share price | Underlying assets per vault share. |
| Snapshot | One consistent reading of the portfolio at a pinned block per chain. |
| Socialisation | A vault spreading a loss equally over all depositors. |
| Utilisation | Borrowed ÷ supplied. |
| Venue | The vault or pool a position is deposited in. |

---

## 5. Visual system deltas (against design-direction.md)

Kept as is: the Lens concept, both palettes' structure, severity shapes, categorical and loss ramps, motion tokens, icon sourcing, the glow rules, anti-patterns.

### 5.1 Numerals (fixes F8, F9)

Root cause: figures are set in Geist Mono. In a monospace face the comma, period, `$`, `%`, `~` and `≈` each occupy a full digit cell (0.6 em), so thousands separators and decimal points open visible holes, worst at display sizes.

| Context | Family | `font-variant-numeric` | Notes |
|---|---|---|---|
| Headline figures (total, scenario loss, position value) | **Geist** 600 | `lining-nums proportional-nums` | Natural spacing; tracking −0.03em at display size. While a counter animates, switch to `tabular-nums` for the duration so the width does not jitter, then back. |
| Figures in tables, lists, node labels, stat tiles | **Geist** 450–500 | `lining-nums tabular-nums` | Digits share one width, so columns align; punctuation keeps its natural, narrow width. Right-align numeric columns. |
| Figures inside sentences | Geist | default | — |
| Addresses, hashes, selectors, block numbers, formulas, CLI commands | **Geist Mono** | `slashed-zero` | The only uses of the mono face. |

- The `.tnum` utility becomes `font-variant-numeric: lining-nums tabular-nums;` without `slashed-zero`. A new `.mono-data` utility carries Geist Mono + `slashed-zero`.
- Type tokens `mono` and `mono-lg` are renamed `num` (13 px) and `num-lg` (20 px) and point to Geist. `display` stays 56 px at ≥ 1280, 44 px at 768–1279, 36 px below.
- Check before shipping: Geist's `tnum` feature renders equal-width digits in the bundled variable font. If it does not, use Inter Variable for numerals with `tnum` and `cv11` (the fallback already named in design-direction §4).
- **No prefix glyphs.** `~` and `≈` are removed everywhere. Confidence is expressed as:
  - exact: plain;
  - estimate: 1 px dotted underline in text-3 on the figure; a column whose values are all estimates says "est." once in its header instead of underlining every cell;
  - bound: the words "up to" or "at least" in text-2 before the figure;
  - unknown: "—" in text-3, with the reason in the receipt;
  - headline figures: never marked; the qualifying sentence sits on the next line.
- Compact notation: `$9.13k`, `$1.2M`, three significant digits, lower-case k. Full notation in headline figures and in any table with fewer than 12 rows where space allows (prefer `$9,134` to `$9.13k`; compact is for node labels and the ranked list).
- Percentages: one decimal ≥ 1%, two below, "<0.01%" below that. Never more than two decimals. Multipliers are not used for user-facing ratios (no "68.5k×").
- Ranges: "between $5,536 and $8,000" in prose; `$5,536 – $8,000` (en dash, thin spaces) in tables. A range with equal ends is never printed.
- Negative amounts: U+2212. Losses are written as negative only in loss columns; headline losses read "−$7,989".
- Relative time: "4m ago", "3h ago", "2d ago", in the UI face, never wrapped (`white-space: nowrap`).

### 5.2 Names and text

- Sentence case everywhere. Uppercase micro labels are kept only as panel eyebrows of at most two words ("SCENARIO LOSS"); column headers and map column titles are sentence case 12 px.
- Truncation is always deliberate (§3.3.2 Rule 7) and always has a full-text tooltip and an accessible name. Never truncate a breadcrumb, a nav item, a status chip or a number.
- Unregistered tokens render as: the sanitised symbol in normal weight + a neutral chip "unverified" + the address chip in the panel only. Not "weETH? (unregistered 0xcd5f…b7ee)". With no symbol: "Unknown token" + address chip inline.
- Unknown curators and oracles: "Unknown curator" / "Unknown oracle" + address chip. With a registry record: the name alone ("Steakhouse", "Aave oracle · Chainlink").
- One name per thing: a position and its venue never show two different names (§6 R-1).

### 5.3 Light theme (fixes F15)

The light theme gets its own surface logic: **white panels on a tinted canvas**, where the dark theme uses surface steps on near-black. Revised tokens (contrast computed with WCAG relative luminance against canvas / white / surface-2):

| Token | Old | New | Contrast |
|---|---|---|---|
| `--lt-canvas` | `#F5F6F8` | `#F1F2F6` | — |
| `--lt-surface-1` | `#FFFFFF` | `#FFFFFF` | — |
| `--lt-surface-2` | `#EEF0F4` | `#F6F7FA` (rows, inputs inside white panels) | — |
| `--lt-line` | `#DDE1E7` | `#E3E6EC` | decorative |
| `--lt-line-strong` | `#C3C9D2` | `#C5CBD6` | decorative |
| `--lt-text` | `#0B0F17` | `#0A0D14` | 17.4 / 19.4 / 18.1 |
| `--lt-text-2` | `#454E5C` | `#3F4856` | 8.3 / 9.2 / 8.6 |
| `--lt-text-3` | `#5D6776` | `#5A6473` | 5.4 / 6.0 / 5.6 |
| `--lt-accent` | `#3B4BD8` | `#3340C9` | 6.9 / 7.7 / 7.2; white on accent 7.7 |
| `--lt-loss` | `#C8202F` | `#C21F2E` | 5.3 / 6.0 / 5.6; white on loss 6.0 |
| `--lt-warn` | `#8F5B00` | `#8A5600` | 5.5 / 6.2 / 5.7 |
| `--lt-ok` | `#08704F` | `#07694A` | 6.0 / 6.7 / 6.3 |
| `--lt-info` | `#1F63C7` | `#1B5FBF` | 5.5 / 6.1 / 5.7 |
| `--lt-sev-3` | `#B4470E` | `#AD430C` | 5.2 / 5.9 / 5.5 |

Further light-theme rules:

- Panels: `surface-1` white, 1 px `line`, radius 12, shadow `0 1px 2px rgb(10 13 20 / 0.04)`. The canvas shows in the 16 px gaps, which is what gives the page depth.
- The rail and header are white with a 1 px line; the selected nav item is an accent-tinted pill (`color-mix(accent 10%, white)`) with accent text.
- The map's light table is a white panel with a faint iris vignette: `radial-gradient(120% 80% at 50% 40%, rgb(51 64 201 / 0.04), transparent 70%)` (was `none`).
- Ribbons: `--lt-link-opacity` 0.28 → **0.46**, blend `multiply`, on white. Node bars `#0A0D14` at 80%. Overlaps now darken visibly, the light equivalent of the dark theme's additive glow.
- Neutral (unassigned) ribbons: `#5A6473` at 16% instead of the current near-invisible grey.
- The hatch for estimates and the stripes for unknown backing use `text-3` at 55% in light theme so they read on white.
- Hover path in light: 2 px accent edge instead of glow.
- Extend the AA guard test to the new values.

Dark theme: unchanged tokens. One fix: neutral ribbons are currently too close to the canvas; raise the neutral ribbon fill to `#8692A3` at 18%.

### 5.4 Space, structure, radius

- **Panels instead of edge-to-edge tiles.** The Hyperliquid-style hairline tiling suits screens with hundreds of rows. Lookthrough shows 5–20 rows per screen; tiled, it looks like an empty terminal with content stuck in corners. v2 uses panels (radius 12, 1 px line, 16 px gaps) on the canvas. Hairlines remain *inside* panels (table rows, panel header rule).
- Grid: 12 columns, 16 px gaps, max content width 1360.
- Spacing rhythm: 8 px base for layout (8, 16, 24, 32, 48); 4 px steps only inside components. Panel padding 24 px at ≥ 1280, 20 px at 768–1279, 16 px below. Section spacing 32 px between panel rows only when a title sits between them.
- Table rows: 48 px default (was 36), 40 px for dense tables (receipts). Row hover: `surface-2`.
- Header 56 px, rail 216 px (was 240), no 56 px icon rail.
- Radius: panels 12; popovers, sheets and cards in the loss path 8; inputs and buttons 6 (was 4); chips full.
- Touch targets ≥ 44 px under 768 px.
- Every fixed element (header, sticky scenario column, mini-bar) reserves its space; nothing overlaps content.

### 5.5 Iconography and severity

- UI icons: one outline set at 1.5 px stroke, 16 and 20 px, bundled (Lucide, ISC licence, tree-shaken; added as a dependency under the cooldown rules). Replace the current mixed glyphs. Nav icons: Overview (layout-dashboard), Exposure (waypoints), Stress (activity), Positions (layers), Wallets (wallet).
- Help: `circle-help` 16 px.
- Token and chain icons: `@web3icons/core` as specified. Two visible bugs to fix: Base renders as a solid blue square (use the Base mark; chain badge 12 px with a 1.5 px surface ring), and USDT renders as a "US" monogram although the pack has it. The monogram fallback uses `text-2` on `surface-2`, not a saturated accent disc, so that it does not look like a brand.
- Unverified tokens: neutral "?" disc (as today).
- Severity (five levels, from design-direction §3.4) with fixed glyphs: info ○ · note ● · watch △ · high ▲ · critical ⬣. **Coverage items always use the info or note glyph in text-3/info colour**, whatever their dollar size; they never use loss red. Risk items use watch to critical.
- External links: `arrow-up-right` 12 px after the label. Copy: `copy` → `check` for 1.2 s.

### 5.6 Signature moments

Five places where the product should feel unmistakably its own. Each is tied to a real job, not decoration.

1. **Cross-highlight on Overview.** Hover or focus a position (or any segment): its dollars light up across all five "stands on" bars at once and everything else dims to 25% (80 ms). One gesture shows that a single deposit depends on an issuer, an oracle, a curator and several collaterals simultaneously — the product's thesis in a second.
2. **Focus unfold on the map.** Clicking the "Aave shared pool collateral" node (or any node) dims the rest, re-flows the diagram around that node and unfolds its members with the 420 ms emphasised ease; ribbons morph rather than cut. The reverse on Esc. This is what makes aggregation feel like a lens rather than a loss of detail.
3. **The loss wave with an honest range.** The red front travels from the shock to "Your portfolio" along the loss path; the counter runs with it; the range band opens outward from the central value as the last step lands. When the result is exact, the band collapses to a pin. The moving front is the only glow in the app besides the hovered path.
4. **Receipt trail.** The provenance popover shows a number's ancestry as a short vertical chain, each link clickable: "$11,292 = 11,291.27 aUSDC × $1.0001 → balanceOf at block 26,598,099 → contract 0x98c2…3e4d ↗". Stepping down the chain slides the content (140 ms). It makes "every number has a receipt" tangible.
5. **Discovery checklist.** During onboarding, stages tick off and found positions drop into the list with their values while the total counts up. The first 30 seconds of the product show it working, not a spinner.

Everything else stays still.

---

## 6. Engine and data requirements

IDs are R-n. "Must" = required for v2 to ship; "Should" = v2 if cheap, else next; "Later" = recorded so the UI can degrade gracefully now. All schema changes are additive (optional fields) unless stated; each needs an entry in `contract-changes.md`. The web must render sensibly when an optional field is absent (older snapshots).

### R-1. Names (Must)

1. **Registry coverage.** Add records so that, for the supported chains, no node in a typical portfolio falls back to an address:
   - `registry/assets.yaml`: every Aave v3 collateral-enabled reserve on Ethereum and Base above 1% of the collateral base (the same threshold as pseudo-markets). On 2026-12-10 the unregistered ones seen were weETH, rsETH, osETH, USDe, sUSDe. Each with `kind`, `issuer`, `backing`, `source`, `reviewedAt`.
   - `registry/oracles.yaml` (2 records today): the AaveOracle of each chain, and the oracle of every Morpho market reachable from vaults in the registry.
   - `registry/curators.yaml` (1 record today): curators of every Morpho vault in the registry, including the sky.money USDT Savings vault.
2. **New optional registry fields.** `assets[].shortName` (≤ 12 chars, e.g. "sUSDS"; default = `symbol`), `assets[].priceGroup` (`"eth" | "btc" | "usd" | <slug>`; see R-7), `oracles[].shortLabel`, `curators[].shortName`.
3. **`registry/venues.yaml` (new).** `{ chainId, address, name, shortName, protocolSlug, url?, llamaRiskUrl?, source, reviewedAt }` for known ERC-4626 vaults. It is also the list discovery scans.
4. **One canonical name per venue.** `GraphNode.label` for a venue = registry venue `name`, else the sanitised on-chain/REST name. `Position.label` = the venue's label (config `label` overrides both). The position and its venue must never differ ("Fluid USDC" vs "Fluid USD Coin").
5. **`GraphNode.shortLabel` (optional string).** Engine-provided short form for map labels: assets → `shortName`; markets → `"{collateral short} / {loan short}"`; Aave reserves → `"Aave v3 {SYM}"`; venues → `shortName`.
6. **Unresolved entities carry structure, not a composed string.** For nodes without a registry record: `label` = the sanitised symbol alone (`"weETH"`), or `"Unknown token"` / `"Unknown curator"` / `"Unknown oracle"`; new optional `attrs.unverified: true`; the address stays in `address`. Remove the `"SYM? (unregistered 0x…)"` and `"Curator 0x…"` formats and the parenthesised chain in oracle labels. Market labels built from an unverified collateral use the bare symbol. The sanitiser rules of C-16/C-19 are unchanged; only the presentation moves to the UI.
7. **No separate opaque node for a missing record.** Keep the `unknown-backing` flag on the asset; the `opaque:unknown-…` node may remain in the graph for stress targeting but gets `attrs.synthetic: true` so the map can skip it.

Acceptance: on the reference live portfolio no node label contains `0x`, `?`, or "(unregistered"; `position.label === venue.label` for every position with a venue; `pnpm fixtures:check` passes after regenerating demo fixtures.

### R-2. Signals: severity, category, dollars (Must)

Replace `Signal { level: "attention" | "alarm", code, text, nodeId, f }` with (additive fields; `level` kept for compatibility, derived from `severity`):

```ts
type Signal = {
  code: string;
  category: "risk" | "coverage" | "data";
  severity: 0 | 1 | 2 | 3 | 4;        // info, note, watch, high, critical
  level: "attention" | "alarm";        // legacy: severity >= 3 → alarm
  title: string;                       // ≤ 60 chars, no address
  text: string;                        // one sentence
  nodeId: NodeId | null;
  positionIds: string[];
  usd: number | null;                  // portfolio dollars concerned
  share: number | null;                // usd / totals.valueUsd
  helpId: string;                      // topic id from §4
  f: FactId | null;
};
```

`status.level` is computed from **risk** signals only: `alarm` if any severity ≥ 4, `attention` if any ≥ 2, else `ok`. Add `status.counts: { risk, coverage, data }`.

Rules and thresholds (share = share of portfolio; `pooledOnly` = every path to the node passes a `pooled-estimate` market):

| Code | Category | Severity |
|---|---|---|
| `unknown-backing` | coverage | `pooledOnly`: 0 if share < 1%, else 1. Otherwise: 1 if < 1%; 2 if 1–5%; 3 if 5–20%; 4 if > 20% |
| `unmapped-venue` (new, R-3) | coverage | 1 if < 10%; 2 if 10–30%; 3 if > 30% |
| `unpriced-position` (new) | data | 2 |
| `source-error` | data | 2; 3 if the source's positions exceed 20% of the last known value |
| `stale-registry` | coverage | 1 |
| `fixed-oracle-market`, `nav-oracle-market` | risk | 1 if < 1%; 2 if 1–10%; 3 if > 10% |
| `backing-loop` | risk | 2 if < 5%; 3 otherwise |
| `pending-change` | risk | 2; 3 if executable within 72 h |
| `paused` | risk | 4 |
| `frozen` | risk | 2 |
| `low-exit` (new): position withdrawable-now share < 50% | risk | 2; 3 if the position is > 10% of the portfolio and share < 10% |
| `concentration` (new): a collateral, issuer (other than the deposited asset's own issuer), oracle or curator row > 50% | risk | 2 |

Signals are sorted by category (risk, data, coverage), then severity desc, then `usd` desc, then `code`, then `nodeId`.

Acceptance: the reference live portfolio yields `status.level` ≠ `alarm`; its five pooled `unknown-backing` signals have severity ≤ 1 and category `coverage`; Fluid and Maple produce `unmapped-venue`; demo snapshot: the yUSD-demo unknown backing (isolated market, fixed oracle, loop) stays at severity ≥ 3.

### R-3. Unmapped venues (Must)

A venue whose composition is not read (generic ERC-4626 with no market breakdown; a Morpho V2 vault with unmodelled adapters) gets flag `unmapped` (new `Flag` value) on the venue and a `unmapped-venue` signal. Its idle edge keeps `role: "idle"` only when idle is actually reported; otherwise the edge gets `attrs.role: "unmapped"` (new enum value) so the map can draw it as a striped block instead of a flow into the deposit asset.

### R-4. Totals, coverage, APY (Must)

Extend `totals` (additive):

```ts
totals: {
  valueUsd: Num;                 // sum over priced positions; confidence = weakest of INCLUDED inputs
  withdrawableNowUsd: Num;
  withdrawableNowShare: Num;     // withdrawableNowUsd / valueUsd
  statedApy: Num;                // Σ value×apy / Σ value, over positions with a known APY; v=null if none
  apyCoverageShare: Num;         // Σ value of positions with known APY / valueUsd
  positionsActive: number;       // priced and >= dustUsd
  positionsEmpty: number;
  positionsUnpriced: number;
  estimatedUsd: Num;             // dollars whose value or path is an estimate
}
coverage: {
  mappedShare: number;           // dollars traced to collateral, or held directly
  unmappedShare: number;         // in unmapped venues
  unknownBackingShare: number;   // union of dollars resting on unknown-backing assets
  estimatedShare: number;        // dollars passing a pooled-estimate market
}
```

- `statedApy` changes meaning (C-13 counted unknown as zero). Record it in `contract-changes.md`.
- An unpriced position must not turn `totals.valueUsd` into `confidence: "unknown"`; it is excluded and counted.
- Each `ExposureAxis` gains `coverageShare: Num`: the share of the portfolio that depends on **any** row of the axis (the union, by the C-01 rule). Needed for the Overview bars.
- Price gap seen live: stETH had no price (value "—"). Add stETH (and any registry asset the AaveOracle lacks) to the price sources, or derive it (stETH = wstETH price ÷ `stEthPerToken`).

### R-5. Positions: order, status, grouping keys (Must)

- `Position.status: "active" | "empty" | "unpriced" | "failed"` (`empty` = value < `dustUsd`, default $1).
- `Position.walletId: NodeId`.
- `snapshot.positions` sorted: active by `valueUsd` desc, then unpriced, then failed, then empty; ties by `id`.
- Discovery already drops dust; positions listed in the config stay, as `empty`.
- Pooled markets: every pseudo-market node gets `attrs.poolId: string` (`"aave-v3:{chainId}"`), and the pool gets one entry in a new optional `graph.groups: { id, kind: "pooled-collateral", label, memberNodeIds, venueIds }[]`. The web aggregates member ribbons by display sum.
- `CompositionRow` for pooled venues gains `yourUsd: Num` (position value × share) so the UI does not compute it; for all rows `collateralLabel` is not needed (nodes carry labels).

### R-6. Source health (Should)

`SourceHealth` gains `adapter: string` (`"aave-v3" | "morpho" | "erc4626" | "erc20" | "prices"`), `chainId`, `positionIds: string[]`, and a humanised `label` ("Aave v3 · USDC reserve", not "ERC-4626 Fluid USDC"). `Snapshot.rpc: RpcSource[]` (the same shape as in `WalletsResponse`) so the Data health popover can show the endpoint without a second request.

### R-7. Stress presets v2 (Must)

Replace `suggestPresets` rules with §3.4.2. Precisely:

- `StressPreset` gains optional `family: "collateral-drop" | "collateral-break" | "stable-depeg" | "venue-failure" | "oracle-failure"`, `rationale: string`, `targets: { nodeId, label }[]`.
- Collateral candidates are the rows of the `collateral` exposure axis (collateral dollars, C-03), not `collateralized_by` targets ranked by node `usd`.
- **Exclusion:** an asset whose registry symbol equals the symbol of any position's denomination asset is never a `collateral-drop` or `collateral-break` target.
- **Kinds:** `collateral-drop` only for assets with `assetKind ∈ { wrapped, lst, other }`.
- **Price groups:** `eth-collateral-drop` shocks every collateral-axis asset with `priceGroup: "eth"` by 40% (`asset_price`, `oracleFollows: "auto"`); same for `btc`. Raise `StressRequest.shocks` max from 8 to 24 to fit a group, or add a shock `{ type: "group_price", group, dropPct, oracleFollows }` that the engine expands; the second is preferred because it keeps requests readable and lets the builder offer "All ETH-linked collateral".
- `weak-collateral-break`: the largest collateral-axis row whose node has `unknown-backing` (candidates reached outside a shared pool are preferred; pooled-only candidates qualify when there are no others), or `assetKind: synthetic`, or flag `loop`, or whose market oracle is `fixed`/`nav`; drop 0.8.
- `stable-depeg`: `asset_default`, recovery 0.9, on every denomination asset sharing the registry symbol across chains (as today), for the largest family; a second preset for the next family if ≥ 20% of the portfolio.
- `venue-failure`: the largest venue; or the protocol node when ≥ 2 venues share it and their sum exceeds the largest single venue.
- `oracle-failure`: unchanged.
- **Filter:** run `runStress` for each candidate; drop a preset when `totalLossUsd.high === 0` and `notModelledUsd === 0` (R-8). Keep order of §3.4.2; at most six.
- Titles use `shortLabel`s and never contain an address.

Acceptance: on the reference live portfolio the presets are, in order, an ETH collateral drop, (BTC if ≥ 1%), a weak-collateral break or none, "USDC trades at $0.90", "USDT trades at $0.90" only if ≥ 20%, "Fluid USDC fails"; no preset shocks USDC or USDT as collateral; unit tests cover the exclusion rule with an asset that is both denomination and collateral.

### R-8. Stress result (Must, except where noted)

Additive fields on `StressResult`:

```ts
resultKind: "point" | "range" | "bound" | "not-modelled";
basis: { low: string; v: string; high: string };      // short phrases: "liquidators recover 100%", …
affectedUsd: number;        // value of positions with high > 0
unaffectedUsd: number;
notModelledUsd: number;     // union of portfolio dollars exposed to the shock but not modelled
notModelled: { nodeId; reason; code: string; usd: number | null; positionIds: string[] }[];
positions[].exposedNotModelledUsd: number;
positions[].path: { rule: TraceRule; nodeId: NodeId }[];   // ordered chain for the sentence in §3.4.6
```

`resultKind`: `not-modelled` if `high = 0` and `notModelledUsd > 0`; `point` if `low = v = high`; `bound` if `v = 0 < high`; else `range`.

`TraceStep` gains `lossUsdHigh: number` so the loss path can draw the hatched band; `lossUsd` stays the central value.

**Pooled bound model (Must).** Collateral shocks on shared pools currently return nothing but a `notModelled` line, which makes the Stress Lab empty for an Aave-heavy lender. Add an aggregate bound, new `TraceRule` `"pooled_bound"`:

- Inputs per pool: total collateral value `C` and total debt `D` across the pool (from reserve data already read), the dollar-weighted average liquidation threshold `LT` of collateral-enabled reserves, and the pool collateral shares `wᵢ`.
- Pool collateral drop `d = Σ wᵢ · xᵢ` over shocked assets (after backing pass-through).
- Central (`v`, pool-average health): `badDebt = max(0, D − C·(1−d)·η)`.
- High (every borrower at the threshold): `badDebt = D · max(0, 1 − (1−d)·η / LT)`.
- Low: central with `η = 1`.
- Loss share of a reserve's lenders = `min(1, badDebt / D) · utilisation_reserve` (bad debt spread over borrowed reserves pro rata to their debt; a reserve's lenders bear its share over its supply).
- Confidence `bound`; `basis.high = "every borrower in the pool at the liquidation threshold"`.
- Still `notModelled` (with `usd`): borrower-level distribution, e-mode, isolation mode, the protocol's own backstop (Umbrella/safety module), `oracle_failure` on pools.

Acceptance: property tests (monotone in `dropPct`; `low ≤ v ≤ high`; position loss ≤ value) include pooled venues; a 40% ETH-group drop on the reference Aave data gives `v = 0` or small and `high > 0`; a 0% drop gives 0; the four demo presets stay byte-identical except for the added fields and for `eth-crash-40`, whose Aave part moves from `notModelled` to a bound (fixture regenerated and reviewed by hand).

**Facts for stress numbers (Should; P-W2 revisited).** `StressResult.facts` with `derived` sources so loss figures open the same receipt as every other number.

### R-9. Exit data (Should)

- `Position.exit.flat: boolean` (all horizons equal because later horizons are not modelled), so the UI does not have to infer it.
- `ExitStep.mechanism` for Maple-style vaults: report `queue` with `note` when `maxWithdraw` is 0 and the vault is known (registry venue `exit: "queue"`), instead of an unexplained 0%.
- `Position.exit.poolBorrowedUsd: Num` for the pool bar (or guarantee `poolTotalUsd − poolFreeUsd` is meaningful).

### R-10. Help formulas (Should)

`Fact.source.formula` for derived facts is shown verbatim in receipts. Normalise the wording to the notation of §4.2 (B, S, V, x, η, LLTV; "×" and "÷"), and make every derived fact's `formula` a full equation with names, e.g. `"valueUsd = balanceToken × sharePrice × priceUsd"`.

### R-11. Wallets API (Must)

- Implement the C-21 routes (`GET/POST /api/wallets`, `DELETE /api/wallets/:id`); they are absent from the running server.
- **Progress.** Make add-wallet asynchronous: `POST /api/wallets` → `202 { jobId }`; `GET /api/wallets/jobs/:jobId` →

  ```ts
  { status: "running" | "done" | "failed",
    stages: { id: string; label: string; status: "waiting" | "running" | "done" | "failed";
              found: number | null; error: string | null }[],
    discovered: DiscoveredPosition[],          // grows as stages finish
    result: AddWalletResponse | null,
    error: { code: ApiErrorCode; message: string } | null }
  ```

  Stage ids: `aave-v3:1`, `aave-v3:8453`, `morpho`, `erc4626`, `erc20`, `snapshot`. The web polls every 500 ms. The job endpoint is under the same Host/Origin guard. Jobs live in memory and expire after 10 minutes. The same job shape for `POST /api/collect` (stages = sources) is a Should.
- `AddWalletResponse` gains `ignoredDust: number` and `failedStages: string[]`.
- `GET /api/health` gains `wallets: number` so the app can route a first run to onboarding without a second request.
- `WalletSummary` gains `valueUsd: number | null`.
- `RpcSource` gains `envVar: string` (the variable to set), so the UI can name it.
- Discovery scans the vaults in `registry/venues.yaml` (R-1.3).

### R-12. Per-wallet scope (Later)

`GET /api/snapshot?wallet=<id>` (and the same for stress) returning a snapshot restricted to one wallet, so the scope switcher can filter. Until then the UI shows all wallets.

### R-13. Unknown / zero handling the UI relies on (Must, verification only)

Confirm and test: a failed source yields `Position.status: "failed"` with `valueUsd.v = null` (never 0); `exit.steps[].usd.v = null` when unknown; an ERC-20 position has `exit.poolFreeUsd: null`.

### Summary

| Id | What | Priority |
|---|---|---|
| R-1 | Names: registry coverage, venues registry, short labels, structured unknowns | Must |
| R-2 | Signals: category, 5-level severity, dollars, thresholds; status from risk only | Must |
| R-3 | `unmapped` venues | Must |
| R-4 | Totals, coverage, APY over known, axis coverage, stETH price | Must |
| R-5 | Position status/order/wallet, pool grouping keys, `yourUsd` | Must |
| R-6 | Source health grouping, `rpc` in snapshot | Should |
| R-7 | Presets v2: lender families, exclusion rule, price groups, filter | Must |
| R-8 | Stress result kind/basis/not-modelled dollars; pooled bound model | Must |
| R-9 | Exit `flat`, queue mechanism, borrowed | Should |
| R-10 | Formula wording | Should |
| R-11 | Wallets routes + progress job | Must |
| R-12 | Per-wallet snapshots | Later |
| R-13 | Null semantics tests | Must |

---

## 7. Implementation plan

Two workstreams. The web stream is ordered so that each phase ships a visible improvement on the current engine; items that need engine work name their dependency and their fallback. Engine phases are ordered by how much web work they unblock.

### 7.1 Web workstream

| Phase | Work | Depends on | Acceptance criteria |
|---|---|---|---|
| **W-0 Foundations** | Header rebuilt (one row, data status chip, Data health popover, Refresh). Nav per breakpoint (rail ≥ 1280, top tabs 768–1279, bottom bar < 768). Panels and 12-col grid. Numeral system (§5.1): Geist tabular, mono only for hashes; prefix glyphs removed. Light theme tokens (§5.3). Icon set, Base and USDT icon fixes. Routes and aliases (§2.1). | — | At 1440, 1024 and 390 in both themes: the header is exactly one line and never overlaps content (Playwright bounding-box assertions on every route); no element has horizontal overflow (`scrollWidth ≤ clientWidth` on `body` and every table container); nav labels are visible text at all widths; no rendered figure matches `/\d\s[,.]\d/` nor starts with `~` or `≈`; the AA guard test passes with the new light tokens; existing e2e scenarios 1–7 pass through the route aliases. |
| **W-1 Help system** | `HelpTip`, popover, help panel, bottom sheets, `/help` page, topic registry with all copy of §4.2–4.3, `?` shortcut, links between receipts and help. | W-0 | Every panel title, stat label, column header, legend item and control listed in §3 has a tip; registry tests (no missing id, no orphan topic, ≤ 110 words per popover) pass; keyboard: Tab to a tip, Enter opens, Esc closes and restores focus; axe has no violations on the open popover and panel; at 390 help opens as a bottom sheet. |
| **W-2 Overview** | Hero with qualifier sentences; Needs attention (merged, ranked, risk vs coverage); Worst standard scenarios; Stands-on bars with cross-highlight; positions table sorted, empties folded. | W-0. Full fidelity needs R-2, R-4, R-5. Fallback until then: web sorts by value and hides < $1 (display ordering); maps legacy signals with the table in R-2 using `pooled-estimate` flags on paths; computes APY coverage line as "APY reported for N of M positions" without changing the number. | With the current engine: `$0` positions are not in the default list; the page never shows the word "Alarm" for a snapshot whose only signals are pooled `unknown-backing`; five same-code signals render as one expandable line. With R-2/R-4: status, coverage and APY come from the snapshot with no web-side mapping (the fallback code is deleted). Cross-highlight works by mouse and keyboard. Scenario rows link to `/stress?scenario=`. |
| **W-3 Exposure Map** | `buildMapModel` with rules 1–11; pooled group node; top-N + others; minimum sizes; HTML label layer with collision rules; focus mode; ranked list beside the diagram; View-by menu; table view; node panel v2; auto-switch to table. | W-0. R-5 `poolId`/`groups` (fallback: group by `pooled-estimate` + protocol + chain). R-1 short labels (fallback: client-side shortening table for the registry symbols). R-3 unmapped (fallback: treat ERC-4626 venues with no market rows as unmapped for drawing only). | Unit tests on `buildMapModel` with the reference live snapshot shape (20 pseudo-markets, 12 collateral rows): ≤ 2 nodes in Markets, no column over budget, no ribbon under 2 px, every label's rendered box inside its column (Playwright: no two label boxes intersect; no label has `scrollWidth > clientWidth` without a `title`). Focus mode on the pool group shows every member asset with a visible label. Demo e2e: clicking yUSD-demo still opens the panel with `loop` and `fixed-oracle`. Keyboard path: Tab to node, Enter focuses, Esc returns. < 900 px shows the table and no SVG. |
| **W-4 Stress Lab** | Scenario cards by family with rationale; family-specific controls; editable assumptions; four headline forms; loss path diagram and wave; vertical stepper at 390; loss-by-position with sentences, unaffected folded; "leaves out" with dollars; builder; shareable URL. | W-0. R-7 presets (fallback: client-side filter that hides any preset whose target is a denomination asset of the user and relabels `base-depeg` as "trades at $0.90"). R-8 `resultKind`/`notModelledUsd` (fallback: derive kind from `low/v/high`; show not-modelled items without dollars). | The string "range $X – $X" with equal ends cannot be produced (unit test over the four forms). With `low = v = high` the UI shows the "exact" sentence and no band. Demo: `yusd-collapse` shows −$5,536, "between $5,536 and $8,000", and the path shock → market → vault → position → portfolio with 5 cards; `eth-crash-40` shows the Aave part as not modelled (or as a bound once R-8 lands). The diagram renders only trace nodes (assert node count = distinct trace nodes + total). Reduced motion: no animation, final state present. The sum of the position table equals the headline. |
| **W-5 Positions** | `/positions` list; position page v2: "Can I leave?" with sentence, pool bar and horizon cells; four composition templates; Depends on; receipts disclosure. | W-0. R-5 `status`, `yourUsd` (fallback: display product value × share is **not** allowed as a financial computation, so until R-5 the "Your dollars" column is omitted). R-9 `flat` (fallback: compare the four step values). | `/positions` opens on the largest position's row first; an empty position's page shows the empty state; the Aave page has one composition table with no per-row badge and no clipped column at 1024; no "×" multiplier appears; receipts are collapsed by default and searchable. |
| **W-6 Wallets** | `/wallets`, `/wallets/add` three steps, privacy block from `rpc[]`, errors, demo explainer, first-run redirect. | R-11 (routes: hard dependency; progress job: fallback to the indeterminate checklist). | Against a mock API: valid address → progress → result; `duplicate_wallet`, `discovery_failed`, network error each render their copy; with any `source: "public"` the amber note and the "using public RPC" button label are present before submission (asserted in e2e); demo mode shows the self-host block and no form; the address is masked everywhere except its own input. `pnpm check:privacy` passes. |
| **W-7 Polish and QA** | Signature moments tuned (§5.6); skeletons for every panel; all states in §3 tables implemented; screenshot regression set (5 screens × 2 themes × 3 widths, demo data). | all | Visual regression baseline committed (demo only); Lighthouse a11y ≥ 95 on every route; no network request leaves the app origin or the API. |

Order of value if time is short: W-0 → W-2 → W-4 → W-3 → W-1 → W-5 → W-6 → W-7. W-1 can run in parallel with W-2..W-5 once `HelpTip` exists (the copy is already written in §4.2).

### 7.2 Engine workstream

| Phase | Work | Acceptance criteria |
|---|---|---|
| **E-0 Names** (R-1) | Registry records (assets, oracles, curators), `venues.yaml`, `shortName`/`priceGroup`, canonical venue label, `shortLabel`, structured unknowns. | Criteria in R-1. Registry loader validates the new files and fields. Demo fixtures regenerated; `fixtures:check` and `check:privacy` green. |
| **E-1 Signals and totals** (R-2, R-3, R-4, R-5, R-13) | New signal shape and thresholds; `unmapped`; totals/coverage/APY; position status, order, `walletId`; `poolId` and groups; stETH price. | Criteria in R-2. Schema tests for the new fields; invariant added: `Σ valueUsd of active positions = totals.valueUsd ± 0.01`; snapshot of the reference shape has `status.level ≠ "alarm"`; an unpriced position leaves `totals.valueUsd.confidence` unaffected. `contract-changes.md` entry for the `statedApy` change. |
| **E-2 Stress** (R-7, R-8) | Presets v2 with families, exclusion, price groups (`group_price` shock), filter; result kind, basis, not-modelled dollars, `lossUsdHigh`, position paths; pooled bound rule. | Criteria in R-7 and R-8. `yusd-collapse` stays 5536.00 / 8000.00. New property tests for pooled bounds. `suggestPresets` unit tests: denomination-as-collateral exclusion; a preset with zero `high` and zero unmodelled exposure is dropped. |
| **E-3 Wallets** (R-11) | C-21 routes, async job with stages, health `wallets`, `envVar`. | API tests through `app.request` for every route, error code and guard path; the job reports stages in order and ends `done` with an `AddWalletResponse`; demo mode answers `demo_mode`; config is written atomically at 0600; logs mask the address. |
| **E-4 Should-haves** (R-6, R-9, R-10, stress facts) | Source grouping, `rpc` in snapshot, exit `flat`/queue/borrowed, formula wording, `StressResult.facts`. | Each field covered by a schema test and present in regenerated fixtures. |
| Later | R-12 per-wallet snapshots. | — |

Dependencies between streams: W-2 full fidelity ← E-1; W-3 ← E-0, E-1 (soft); W-4 ← E-2 (soft, with fallbacks); W-6 ← E-3 (hard). E-0 and E-1 should start first; W-0 and W-1 have no engine dependency.

### 7.3 Definition of done for v2

1. Every defect F1–F17 has a passing automated check or a recorded manual check on the reference live portfolio shape and on the demo.
2. A first-time user in live mode can go from an empty install to an Overview of their wallet without editing a file, and sees who will receive their address before sending it.
3. On the reference portfolio: status is not "Alarm"; the unmapped 45% is the first thing "Needs attention" says; no label contains an address; the map draws about 30 ribbons, none under 2 px; the first suggested scenario is a collateral fall that does not touch the user's own deposit asset; no equal-ended range is printed anywhere.
4. Every metric, axis, flag, chart and control has a working "?".
5. Light and dark themes pass AA; 1440, 1024 and 390 have no overlap, clipping or horizontal scroll.
