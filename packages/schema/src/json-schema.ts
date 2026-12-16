import { z } from "zod";
import {
  ApiErrorSchema,
  CollectResponseSchema,
  HealthResponseSchema,
  PresetsResponseSchema,
  SnapshotListResponseSchema,
} from "./api.ts";
import {
  FutureViewSchema,
  ScheduleSchema,
  ScheduleUpdateSchema,
  SnapshotDiffSchema,
  TimelineResponseSchema,
} from "./history.ts";
import { CollectInputsSchema } from "./inputs.ts";
import { RegistrySchema } from "./registry.ts";
import {
  ReplayDatasetSchema,
  ReplayEventSchema,
  ReplayExpectedSchema,
  ReplayFrameSchema,
  ReplayListResponseSchema,
  ReplayManifestSchema,
  ReplayResultSchema,
  ReplayRulesSchema,
  ReplayViewSchema,
} from "./replay.ts";
import { SnapshotSchema } from "./snapshot.ts";
import {
  BreakEvenRequestSchema,
  BreakEvenResultSchema,
  StressPresetListSchema,
  StressRequestSchema,
  StressResultSchema,
} from "./stress.ts";

export const PUBLIC_SCHEMAS = {
  Snapshot: SnapshotSchema,
  StressRequest: StressRequestSchema,
  StressResult: StressResultSchema,
  StressPresetList: StressPresetListSchema,
  CollectInputs: CollectInputsSchema,
  Registry: RegistrySchema,
  HealthResponse: HealthResponseSchema,
  SnapshotListResponse: SnapshotListResponseSchema,
  PresetsResponse: PresetsResponseSchema,
  CollectResponse: CollectResponseSchema,
  ApiError: ApiErrorSchema,
  TimelineResponse: TimelineResponseSchema,
  SnapshotDiff: SnapshotDiffSchema,
  Schedule: ScheduleSchema,
  ScheduleUpdate: ScheduleUpdateSchema,
  FutureView: FutureViewSchema,
  BreakEvenRequest: BreakEvenRequestSchema,
  BreakEvenResult: BreakEvenResultSchema,
  ReplayManifest: ReplayManifestSchema,
  ReplayRules: ReplayRulesSchema,
  ReplayEvent: ReplayEventSchema,
  ReplayFrame: ReplayFrameSchema,
  ReplayResult: ReplayResultSchema,
  ReplayDataset: ReplayDatasetSchema,
  ReplayListResponse: ReplayListResponseSchema,
  ReplayView: ReplayViewSchema,
  ReplayExpected: ReplayExpectedSchema,
} as const;

export type PublicSchemaName = keyof typeof PUBLIC_SCHEMAS;

/** JSON Schema (draft 2020-12) for every public contract type. Refinements are not represented. */
export function toJsonSchemas(): Record<PublicSchemaName, unknown> {
  const out = {} as Record<PublicSchemaName, unknown>;
  for (const [name, schema] of Object.entries(PUBLIC_SCHEMAS) as [PublicSchemaName, z.ZodType][]) {
    out[name] = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" });
  }
  return out;
}
