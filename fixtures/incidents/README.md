# Incident replay datasets

Each directory is one dataset for the incident replay (A9, `docs/phase2-spec.md` §6, contract C-37). A replay runs
the same engine as a live portfolio (`buildSnapshot`, signals, `runStress`) on recorded historical data and shows when
a depositor would have been warned and what the tool would have missed.

Licence: CC BY 4.0 (see `LICENSE` here). The code that builds and checks the datasets is Apache-2.0.

## Layout

```
<id>/
  manifest.json   dataset spec: vaults, window, frame cadence, sources, rulesCommit, recordedAt, licence (ReplayManifest)
  rules.json      signal rules, thresholds and the stress scenario, committed before any data is recorded (ReplayRules)
  registry.json   registry "as of t0": only records whose source is dated at or before the start of the window
  events.json     public events with URLs (warnings, announcements, on-chain actions) (ReplayEvent[])
  recorded.json   raw answers: rpc by block and http (GraphQL, DefiLlama), in the fixtures/recorded format
  frames/NNN.json CollectInputs of one vault at one moment, generated from recorded.json (ReplayFrame)
  expected.json   ReplayResult of the first run; `pnpm replay:check <id>` compares against it
  README.md       how to rebuild it and what is not verified
```

Directories starting with `_` are synthetic examples with no real data. `_example/` exists so the Replay page can be
built before a real dataset is recorded; its numbers come from the demo portfolio and mean nothing.

## Pre-registered rules

`rules.json` is committed before the recorder first runs, and `manifest.json.rulesCommit` names that commit.
`pnpm replay:check` verifies that the rules commit is an ancestor of the dataset commit
(`git merge-base --is-ancestor`), so the rules cannot have been tuned on the recorded data. A rule's `origin` says
whether it existed before the replay was planned (`phase-1`) or was added with knowledge of the incident
(`phase-2`); the Replay page counts "first flag" both ways. Once committed, `rules.json` is never edited: a changed
rule is a new dataset id.

## Privacy

Datasets hold public contracts and public API answers only. The depositor is synthetic (`wallet:replay`, address
`0x1111…1111`, $100,000 at the first frame). Every 40-hex address in a dataset must be in
`fixtures/allowlist-addresses.txt` with its source; `pnpm check:privacy` enforces it.

## Recording

Recording needs an archive RPC, read only from the environment (`LOOKTHROUGH_ARCHIVE_RPC_<chainId>`, e.g.
`LOOKTHROUGH_ARCHIVE_RPC_1`, `LOOKTHROUGH_ARCHIVE_RPC_42161`); the URL is never written to a file or a log. It runs
once, outside CI; checking a dataset (`pnpm replay:check <id>`) needs no network.
