// pnpm replay:check <id> [--write] — offline check of an incident replay dataset (docs/phase2-spec.md §11.4, I5):
//  1. every file parses against its schema (manifest, rules, registry, events, misses, frames);
//  2. rules.json was committed in manifest.rulesCommit, is unchanged since, and that commit is an ancestor of the
//     dataset commit (`git merge-base --is-ancestor`), so the rules cannot have been tuned on the recorded data;
//  3. frames/*.json rebuild byte for byte from recorded.json without network;
//  4. runReplay is deterministic (two runs give the same bytes), its snapshots pass the schema invariants;
//  5. the result equals expected.json (`--write` regenerates expected.json instead).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runReplay } from "../../packages/core/src/index.ts";
import {
  checkSnapshotInvariants,
  checkStressResult,
  ReplayEventSchema,
  type ReplayFrame,
  ReplayFrameSchema,
  ReplayResultSchema,
} from "../../packages/schema/src/index.ts";
import { buildFrames, frameFile, loadDatasetFiles, serializeFrame } from "./build.ts";
import { Source } from "./lib.ts";
import { parseMisses, serializeExpected, serializeResult, serializeView } from "./result.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("--"));
const write = args.includes("--write");
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error("usage: pnpm replay:check <dataset-id> [--write]");
  process.exit(2);
}
const rel = `fixtures/incidents/${id}`;
const dir = join(root, rel);
const failures: string[] = [];
const ok = (msg: string) => console.log(`  ok  ${msg}`);
const fail = (msg: string) => failures.push(msg);
const git = (...a: string[]) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();

// 1. schemas
const { manifest, rules, registry } = loadDatasetFiles(dir);
const readJson = (f: string) => JSON.parse(readFileSync(join(dir, f), "utf8"));
const events = ReplayEventSchema.array().parse(readJson("events.json"));
const misses = existsSync(join(dir, "misses.json")) ? parseMisses(readJson("misses.json")) : [];
// frames/ is not tracked (C-37a): rebuilt offline from recorded.json.gz when missing
const framesDir = join(dir, "frames");
const rebuilt = await buildFrames(
  dir,
  Source.load(join(dir, "recorded.json.gz"), true, () => "1970-01-01T00:00:00Z"),
);
if (!existsSync(framesDir) || readdirSync(framesDir).filter((f) => f.endsWith(".json")).length === 0) {
  mkdirSync(framesDir, { recursive: true });
  for (const frame of rebuilt) writeFileSync(join(framesDir, frameFile(frame.index)), serializeFrame(frame));
  ok(`frames/ was empty: ${rebuilt.length} frames rebuilt offline from recorded.json.gz`);
}
const frameFiles = readdirSync(framesDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
const frames: ReplayFrame[] = frameFiles.map((f) => ReplayFrameSchema.parse(readJson(`frames/${f}`)));
if (manifest.id !== id || rules.datasetId !== id) fail("manifest.id / rules.datasetId differ from the directory name");
ok(`schemas: manifest, rules, registry, ${events.length} events, ${misses.length} misses, ${frames.length} frames`);

// 2. pre-registered rules
if (!manifest.rulesCommit) fail("manifest.rulesCommit is null");
else {
  try {
    const committed = git("show", `${manifest.rulesCommit}:${rel}/rules.json`);
    if (committed !== readFileSync(join(dir, "rules.json"), "utf8").trim()) {
      fail(`rules.json differs from its pre-registered version in ${manifest.rulesCommit}`);
    }
    const datasetCommit = git("log", "-1", "--format=%H", "--", `${rel}/recorded.json.gz`) || "HEAD";
    for (const target of new Set([datasetCommit, "HEAD"])) {
      try {
        git("merge-base", "--is-ancestor", manifest.rulesCommit, target);
      } catch {
        fail(`rules commit ${manifest.rulesCommit} is not an ancestor of ${target}`);
      }
    }
    ok(`rules.json unchanged since ${manifest.rulesCommit}, an ancestor of the dataset commit and HEAD`);
  } catch (e) {
    fail(`git check of the rules commit failed: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
  }
}

// 3. offline rebuild
if (rebuilt.length !== frames.length)
  fail(`offline rebuild gives ${rebuilt.length} frames, frames/ has ${frames.length}`);
let differing = 0;
for (const frame of rebuilt) {
  const file = join(dir, "frames", frameFile(frame.index));
  if (!existsSync(file) || readFileSync(file, "utf8") !== serializeFrame(frame)) differing++;
}
if (differing > 0) fail(`${differing} frame file(s) differ from the offline rebuild`);
else ok(`${rebuilt.length} frames rebuild byte for byte from recorded.json (offline)`);

// 4. determinism and invariants
const input = { manifest, registry, frames, misses };
const a = serializeResult(runReplay(input, rules));
const result = runReplay(input, rules);
const b = serializeResult(result);
const parsed = ReplayResultSchema.safeParse(result);
if (!parsed.success)
  fail(
    `ReplayResultSchema: ${parsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ")}`,
  );
if (a !== b) fail("runReplay is not deterministic: two runs differ");
else ok("runReplay: two runs are byte-identical");
let invariantErrors = 0;
for (const fr of result.frames) {
  const errs = [
    ...checkSnapshotInvariants(fr.snapshot),
    ...(fr.stress ? checkStressResult(fr.snapshot, fr.stress) : []),
  ];
  invariantErrors += errs.length;
  if (errs.length > 0 && invariantErrors <= 5) fail(`${fr.vault} ${fr.t}: ${errs.slice(0, 3).join("; ")}`);
}
if (invariantErrors === 0) ok(`${result.frames.length} frame snapshots pass the snapshot and stress invariants`);

// 5. expected.json
const expectedPath = join(dir, "expected.json");
const expected = serializeExpected(result);
const view = serializeView(result);
const viewPath = join(dir, "view.json");
if (write) {
  writeFileSync(expectedPath, expected);
  writeFileSync(viewPath, view);
  ok(`expected.json and view.json written (view ${(view.length / 1e6).toFixed(2)} MB)`);
} else if (!existsSync(expectedPath)) fail("expected.json is missing (run with --write after reviewing the result)");
else if (readFileSync(expectedPath, "utf8") !== expected) fail("the replay result differs from expected.json");
else ok("result equals expected.json");
if (!write) {
  if (!existsSync(viewPath)) fail("view.json is missing (run with --write)");
  else if (readFileSync(viewPath, "utf8") !== view) fail("view.json differs from the replay result");
  else ok("view.json equals the replay result");
}

for (const f of result.firstFlags)
  console.log(`  first flag  ${f.vault}  ${f.code} (${f.origin})  ${f.t}  severity ${f.severity}`);
for (const o of result.outcome)
  console.log(`  outcome     ${o.vault}  ${o.t}  loss ${(o.lossShare.v * 100).toFixed(2)}%`);
for (const l of result.leadTime)
  console.log(`  lead time   ${l.vault}  phase-1 ${l.phase1Hours ?? "—"} h, all ${l.allHours ?? "—"} h`);

if (failures.length > 0) {
  console.error(`replay:check ${id}: ${failures.length} failure(s)`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log(`replay:check ${id}: ok`);
