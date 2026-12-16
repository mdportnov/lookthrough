import { createHash } from "node:crypto";
// Shared by replay-check and tests: the misses.json check and the byte format of expected.json.
import { replayView } from "../../packages/core/src/index.ts";
import { type ReplayExpected, type ReplayResult, ReplayResultSchema } from "../../packages/schema/src/index.ts";

export type Miss = ReplayResult["misses"][number];

/** misses.json: dataset-authored "What it would have missed" entries; each must carry a source URL. */
export function parseMisses(raw: unknown): Miss[] {
  const misses = ReplayResultSchema.shape.misses.parse(raw);
  const bad = misses.findIndex((m) => !m.source);
  if (bad >= 0) throw new Error(`misses.json[${bad}] has no source`);
  return misses;
}

/** The full result as bytes (frame snapshots included); only its hash is stored. */
export const serializeResult = (result: ReplayResult) => `${JSON.stringify(result)}\n`;

/**
 * expected.json: the checked outputs only (first flags, outcome, lead time, misses) plus the sha256 of the full
 * result, so a change anywhere in the frame snapshots or stress results is still caught without storing them.
 */
export function expectedOf(result: ReplayResult): ReplayExpected {
  return {
    datasetId: result.datasetId,
    rulesCommit: result.rulesCommit,
    frames: result.frames.length,
    resultSha256: resultSha256(result),
    firstFlags: result.firstFlags,
    outcome: result.outcome,
    leadTime: result.leadTime,
    misses: result.misses,
  };
}
export const serializeExpected = (result: ReplayResult) => `${JSON.stringify(expectedOf(result), null, 2)}\n`;

export const resultSha256 = (result: ReplayResult) =>
  createHash("sha256").update(serializeResult(result)).digest("hex");

/** view.json: the per-frame data of the Replay page (C-37a), one frame per line. */
export function serializeView(result: ReplayResult): string {
  const view = replayView(result, resultSha256(result));
  const frames = view.frames.map((f) => `    ${JSON.stringify(f)}`).join(",\n");
  return `{\n  "datasetId": ${JSON.stringify(view.datasetId)},\n  "resultSha256": ${JSON.stringify(view.resultSha256)},\n  "frames": [\n${frames}\n  ]\n}\n`;
}
