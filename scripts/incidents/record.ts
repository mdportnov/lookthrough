// Records an incident replay dataset and writes its frames (docs/phase2-spec.md §11.4, I2–I3).
//   LOOKTHROUGH_ARCHIVE_RPC_1=… LOOKTHROUGH_ARCHIVE_RPC_42161=… node scripts/incidents/record.ts <id>
//   node scripts/incidents/record.ts <id> --offline     rebuild frames/*.json from recorded.json, no network
// Online runs resume: answers already in recorded.json are not fetched again. RPC URLs are read from the
// environment only and never written or logged.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildFrames, frameFile, serializeFrame } from "./build.ts";
import { Source, writeRecorded } from "./lib.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("--"));
const offline = args.includes("--offline");
if (!id || !/^[a-z0-9][a-z0-9-]*$/.test(id)) {
  console.error("usage: record.ts <dataset-id> [--offline]");
  process.exit(2);
}
const dir = join(root, "fixtures", "incidents", id);
const recordedPath = join(dir, "recorded.json.gz");
const src = Source.load(recordedPath, offline, () => `${new Date().toISOString().slice(0, 19)}Z`);

const save = () => {
  if (!offline) writeRecorded(recordedPath, src.rec);
};
const timer = offline ? null : setInterval(save, 30_000);
try {
  const frames = await buildFrames(dir, src);
  save();
  if (src.errors > 0) throw new Error(`${src.errors} request(s) failed; run again to resume`);
  const framesDir = join(dir, "frames");
  mkdirSync(framesDir, { recursive: true });
  for (const f of readdirSync(framesDir)) if (f.endsWith(".json")) rmSync(join(framesDir, f));
  for (const frame of frames) writeFileSync(join(framesDir, frameFile(frame.index)), serializeFrame(frame));
  console.log(`${id}: ${frames.length} frames written${offline ? " (offline)" : ""}`);
} catch (e) {
  save();
  // only our own message: a provider's text may echo the RPC URL
  console.error(`record failed: ${e instanceof Error ? e.message.split("\n")[0]?.slice(0, 300) : "error"}`);
  process.exitCode = 1;
} finally {
  if (timer) clearInterval(timer);
}
