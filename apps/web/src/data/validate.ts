import {
  type BreakEvenResult,
  BreakEvenResultSchema,
  type FutureView,
  FutureViewSchema,
  type ReplayDataset,
  ReplayDatasetSchema,
  type ReplayListResponse,
  ReplayListResponseSchema,
  type Schedule,
  ScheduleSchema,
  type Snapshot,
  type SnapshotDiff,
  SnapshotDiffSchema,
  SnapshotSchema,
  type StressPreset,
  StressPresetListSchema,
  type StressResult,
  StressResultSchema,
  type TimelineResponse,
  TimelineResponseSchema,
} from "@lookthrough/schema";
import { ContractError } from "./types.ts";

type Issue = { path: PropertyKey[]; message: string };

function describe(issues: readonly Issue[]): string {
  return issues
    .slice(0, 12)
    .map((i) => `${i.path.length ? i.path.map(String).join(".") : "(root)"}: ${i.message}`)
    .join("\n");
}

export function parseSnapshot(raw: unknown): Snapshot {
  const r = SnapshotSchema.safeParse(raw);
  if (!r.success) throw new ContractError("Snapshot", describe(r.error.issues));
  return r.data;
}

export function parsePresets(raw: unknown): StressPreset[] {
  const r = StressPresetListSchema.safeParse(raw);
  if (!r.success) throw new ContractError("Stress presets", describe(r.error.issues));
  return r.data;
}

export function parseStressResult(raw: unknown): StressResult {
  const r = StressResultSchema.safeParse(raw);
  if (!r.success) throw new ContractError("Stress result", describe(r.error.issues));
  return r.data;
}

type Parser<T> = { safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: Issue[] } } };

function parseWith<T>(what: string, schema: Parser<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success) throw new ContractError(what, describe(r.error.issues));
  return r.data;
}

export const parseBreakEven = (raw: unknown): BreakEvenResult =>
  parseWith("Break-even result", BreakEvenResultSchema, raw);
export const parseTimeline = (raw: unknown): TimelineResponse => parseWith("Timeline", TimelineResponseSchema, raw);
export const parseDiff = (raw: unknown): SnapshotDiff => parseWith("Snapshot diff", SnapshotDiffSchema, raw);
export const parseFuture = (raw: unknown): FutureView => parseWith("Future view", FutureViewSchema, raw);
export const parseSchedule = (raw: unknown): Schedule => parseWith("Schedule", ScheduleSchema, raw);
export const parseReplayList = (raw: unknown): ReplayListResponse =>
  parseWith("Replay list", ReplayListResponseSchema, raw);
export const parseReplay = (raw: unknown): ReplayDataset => parseWith("Replay dataset", ReplayDatasetSchema, raw);
