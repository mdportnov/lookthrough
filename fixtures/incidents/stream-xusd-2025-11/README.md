# Stream xUSD, November 2025 (CC BY 4.0)

Replay of two Morpho vaults hit by the Stream Finance / Elixir collapse (docs/phase2-spec.md §6):

- **A. Usual Boosted USDC** (Ethereum, MetaMorpho v1.0): the loss is in the share price. On-chain, the
  share price falls 3.56% between the 14:00 and 15:00 UTC frames of 2025-11-11, after the curator's Safe removed
  the sdeUSD/USDC market from the withdraw queue at 14:47:11 UTC (block 23,776,680).
- **B. MEV Capital USDC** (Arbitrum, MetaMorpho v1.1): the loss is hidden from the share price. `lostAssets()` becomes
  652,090.51 USDC at block 399,850,750 (2025-11-13 14:32:45 UTC) while the share price keeps rising.

## Data

- Frames every 4 h from 2025-10-27 00:00 to 2025-11-15 00:00 UTC, plus hourly 11-11 12:00–18:00 for A (120 + 115).
- Frame block: the last block with timestamp ≤ the frame time (DefiLlama block-by-time, checked with
  `eth_getBlockByNumber`).
- Archive `eth_call` at the frame block: vault `totalAssets`, `totalSupply`, `convertToAssets(1e18)`, withdraw queue,
  `config(id)` (scheduled removals), `curator`, `lostAssets` (v1.1); Morpho Blue `idToMarketParams`, `market`,
  `position(id, vault)`; market oracle `price()`; token `decimals`/`symbol`.
- Morpho GraphQL (removed 2027-01-31): hourly market collateral (no on-chain aggregate exists) and the hourly share
  price as a cross-check, trimmed to the frame times.
- DefiLlama coins: USD price of USDC and the market price of every allocated collateral (latest point at or before
  the frame time, at most 2 h old; no look-ahead).
- Allocations come from on-chain positions (supply shares × market totals, interest since the market's last update
  not accrued), not from GraphQL.

## Registry as of t0

`registry.json` holds USDC on Ethereum and Arbitrum only: the repository registry at the rules commit has no record
for any collateral, oracle or curator of these vaults, and none was added with knowledge of the incident. Every
collateral therefore shows as unknown backing and every market oracle as `unknown`. `reviewedAt` is the real review
date (after the incident); the source pages predate it.

## Rebuild and check

```bash
LOOKTHROUGH_ARCHIVE_RPC_1=… LOOKTHROUGH_ARCHIVE_RPC_42161=… node scripts/incidents/record.ts stream-xusd-2025-11
node scripts/incidents/record.ts stream-xusd-2025-11 --offline   # frames/*.json from recorded.json.gz, no network
pnpm replay:check stream-xusd-2025-11                             # offline; --write regenerates expected.json
```

Recorded with `eth.drpc.org` (Ethereum) and `arb-pokt.nodies.app` (Arbitrum; `arbitrum.drpc.org` and the official
endpoint refuse state that old). The Arbitrum endpoint refuses large request bodies, so Arbitrum multicalls are
split into batches of five calls.

## Not verified / caveats

- DefiLlama market prices are a second source but not proven independent of the oracles for every token.
- The exact times of the off-chain events (events.json with `timeVerified: false`) are dates only.
- Euler, Silo, Gearbox and the other venues with Stream exposure are not included (no adapter, addresses not
  confirmed from primary sources).

## Files

`recorded.json.gz` is the gzip (level 9, no timestamp) of the line-per-entry JSON; `expected.json` holds the checked
outputs (first flags, outcome, lead time, misses) and the sha256 of the full `ReplayResult`, which `runReplay`
recomputes from the frames.
