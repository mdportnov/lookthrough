import { z } from "zod";
import { PositionProtocolSchema } from "./position.ts";
import { AddressSchema, ChainIdSchema, IsoTimeSchema } from "./primitives.ts";
import { StressPresetSchema } from "./stress.ts";

export const API_PORT = 8787;
export const API_PREFIX = "/api";

export const ApiErrorCodeSchema = z.enum([
  "invalid_request",
  "demo_mode",
  "no_snapshot",
  "not_found",
  "internal",
  "duplicate_wallet",
  "discovery_failed",
  /** C-33: diff / timeline need at least two snapshots (or one ≥ 20 h older for `from=yesterday`) */
  "not_enough_history",
]);
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;

/** Error body for 400 / 404 / 500. */
export const ApiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/** GET /api/health */
export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  version: z.string(),
  mode: z.enum(["demo", "live"]),
  lastSnapshotAt: IsoTimeSchema.nullable(),
  /** configured wallets (R-11): 0 routes a first run to onboarding; always 0 in demo mode */
  wallets: z.number().int().nonnegative().optional(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

/** GET /api/snapshots — descending by time, up to 500 */
export const SnapshotListResponseSchema = z.object({
  items: z.array(z.object({ id: z.string(), asOf: IsoTimeSchema, valueUsd: z.number() })).max(500),
});
export type SnapshotListResponse = z.infer<typeof SnapshotListResponseSchema>;

/** GET /api/presets */
export const PresetsResponseSchema = z.object({ items: z.array(StressPresetSchema) });
export type PresetsResponse = z.infer<typeof PresetsResponseSchema>;

/** POST /api/collect */
export const CollectResponseSchema = z.object({ snapshotId: z.string() });
export type CollectResponse = z.infer<typeof CollectResponseSchema>;

/** Where the server reads a chain from: an env-configured RPC or the built-in public fallback. */
export const RpcSourceSchema = z.object({
  chainId: ChainIdSchema,
  source: z.enum(["env", "public"]),
  /** host only, never a path or key, e.g. "ethereum-rpc.publicnode.com" */
  host: z.string(),
  /** environment variable that sets this chain's RPC URL, e.g. "LOOKTHROUGH_RPC_8453" (R-11) */
  envVar: z.string().optional(),
  /** C-32 (T4): the host is a known public endpoint, even when set through the env variable */
  publicHost: z.boolean().optional(),
  /** C-32 (T5): result of the last collect's archive probe; null = not probed */
  archive: z.boolean().nullable().optional(),
});
export type RpcSource = z.infer<typeof RpcSourceSchema>;

export const WalletSummarySchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  address: AddressSchema,
  positions: z.number().int().nonnegative(),
  /** value of the wallet's positions in the latest snapshot; null when unknown or not collected yet (R-11) */
  valueUsd: z.number().nullable().optional(),
});
export type WalletSummary = z.infer<typeof WalletSummarySchema>;

/** GET /api/wallets (C-21). In demo mode: 400 demo_mode. */
export const WalletsResponseSchema = z.object({
  items: z.array(WalletSummarySchema),
  rpc: z.array(RpcSourceSchema),
});
export type WalletsResponse = z.infer<typeof WalletsResponseSchema>;

/**
 * POST /api/wallets body (C-21). The server discovers positions, saves the config and collects a snapshot. Since
 * R-11 the request answers 202 AddWalletAccepted at once and the work runs as a job.
 */
export const AddWalletRequestSchema = z.object({
  address: AddressSchema,
  label: z.string().max(40).optional(),
});
export type AddWalletRequest = z.infer<typeof AddWalletRequestSchema>;

export const DiscoveredPositionSchema = z.object({
  id: z.string(),
  protocol: PositionProtocolSchema,
  chainId: ChainIdSchema,
  label: z.string(),
  valueUsd: z.number().nullable(),
});
export type DiscoveredPosition = z.infer<typeof DiscoveredPositionSchema>;

/** POST /api/wallets response (C-21). */
export const AddWalletResponseSchema = z.object({
  wallet: WalletSummarySchema,
  discovered: z.array(DiscoveredPositionSchema),
  snapshotId: z.string(),
  /** positions under $1 that were not added (R-11) */
  ignoredDust: z.number().int().nonnegative().optional(),
  /** discovery stages that could not be checked, by stage id (R-11) */
  failedStages: z.array(z.string()).optional(),
});
export type AddWalletResponse = z.infer<typeof AddWalletResponseSchema>;

/** Stage ids of the add-wallet job, in order (R-11). */
export const WALLET_JOB_STAGES = ["aave-v3:1", "aave-v3:8453", "morpho", "erc4626", "erc20", "snapshot"] as const;
export const WalletJobStageIdSchema = z.enum(WALLET_JOB_STAGES);
export type WalletJobStageId = z.infer<typeof WalletJobStageIdSchema>;

/** POST /api/wallets → 202 (R-11): poll GET /api/wallets/jobs/:jobId */
export const AddWalletAcceptedSchema = z.object({ jobId: z.string().min(1) });
export type AddWalletAccepted = z.infer<typeof AddWalletAcceptedSchema>;

export const WalletJobStageSchema = z.object({
  id: WalletJobStageIdSchema,
  label: z.string(),
  status: z.enum(["waiting", "running", "done", "failed"]),
  /** positions kept by this stage once done; null before */
  found: z.number().int().nonnegative().nullable(),
  error: z.string().nullable(),
});
export type WalletJobStage = z.infer<typeof WalletJobStageSchema>;

/** GET /api/wallets/jobs/:jobId (R-11). Jobs live in memory for 10 minutes. */
export const WalletJobSchema = z.object({
  status: z.enum(["running", "done", "failed"]),
  stages: z.array(WalletJobStageSchema),
  /** grows as stages finish */
  discovered: z.array(DiscoveredPositionSchema),
  result: AddWalletResponseSchema.nullable(),
  error: z.object({ code: ApiErrorCodeSchema, message: z.string() }).nullable(),
});
export type WalletJob = z.infer<typeof WalletJobSchema>;

/** DELETE /api/wallets/:id response (C-21); snapshotId is null when no wallets remain. */
export const RemoveWalletResponseSchema = z.object({ snapshotId: z.string().nullable() });
export type RemoveWalletResponse = z.infer<typeof RemoveWalletResponseSchema>;

/**
 * Route table of §9.5. GET /api/snapshot and GET /api/snapshots/:id answer with Snapshot;
 * POST /api/stress takes StressRequest and answers with StressResult.
 */
export const API_ROUTES = {
  health: { method: "GET", path: "/api/health" },
  snapshot: { method: "GET", path: "/api/snapshot" },
  snapshots: { method: "GET", path: "/api/snapshots" },
  snapshotById: { method: "GET", path: "/api/snapshots/:id" },
  presets: { method: "GET", path: "/api/presets" },
  stress: { method: "POST", path: "/api/stress" },
  collect: { method: "POST", path: "/api/collect" },
  wallets: { method: "GET", path: "/api/wallets" },
  addWallet: { method: "POST", path: "/api/wallets" },
  removeWallet: { method: "DELETE", path: "/api/wallets/:id" },
  walletJob: { method: "GET", path: "/api/wallets/jobs/:jobId" },
  /** C-33: TimelineResponse; query days (default 90), positions=1 */
  timeline: { method: "GET", path: "/api/timeline" },
  /** C-33: SnapshotDiff; query from=<id>|yesterday, to=<id>|latest */
  diff: { method: "GET", path: "/api/diff" },
  /** C-33: Schedule */
  schedule: { method: "GET", path: "/api/schedule" },
  /** C-33: body ScheduleUpdate → Schedule; 400 demo_mode in demo */
  setSchedule: { method: "PUT", path: "/api/schedule" },
  /** C-34: FutureView; query until=<IsoTime> */
  future: { method: "GET", path: "/api/future" },
  /** C-34: BreakEvenRequest → BreakEvenResult */
  breakeven: { method: "POST", path: "/api/breakeven" },
  /** C-37: ReplayListResponse (same in demo and live; data from fixtures/incidents) */
  replays: { method: "GET", path: "/api/replays" },
  /** C-37: ReplayDataset */
  replayById: { method: "GET", path: "/api/replays/:id" },
} as const;
