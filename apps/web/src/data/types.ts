import type {
  BreakEvenRequest,
  BreakEvenResult,
  FutureView,
  ReplayDataset,
  ReplayListResponse,
  Snapshot,
  SnapshotDiff,
  StressPreset,
  StressRequest,
  StressResult,
  TimelineResponse,
} from "@lookthrough/schema";

export type ClientStressResult = StressResult & {
  /** set by the fixture client when the request does not match a preset exactly (never by local or http) */
  approximate?: boolean;
  /** id of the preset whose result was returned */
  basedOnPreset?: string;
};

export interface SnapshotClient {
  latest(): Promise<Snapshot>;
  presets(): Promise<StressPreset[]>;
}

export interface StressClient {
  run(req: StressRequest): Promise<ClientStressResult>;
  /** A3 (C-34): months of yield, break-even frequency and shock thresholds of one scenario. */
  breakEven(req: BreakEvenRequest): Promise<BreakEvenResult>;
}

/**
 * Phase 2 history, future and replay reads (C-33, C-34, C-37). Every method answers a `SourceError` with code
 * `not_available` when the source cannot serve it (an older server, or an engine function not built yet), so a
 * screen can say so instead of failing.
 */
export interface HistoryClient {
  timeline(opts?: { days?: number; positions?: boolean }): Promise<TimelineResponse>;
  /** `from`: a snapshot id or "yesterday"; `to`: a snapshot id or "latest" */
  diff(from: string, to: string): Promise<SnapshotDiff>;
  future(until: string): Promise<FutureView>;
  replays(): Promise<ReplayListResponse>;
  replay(id: string): Promise<ReplayDataset>;
}

/** `local` (default): fixture snapshot + core in a Web Worker; `fixture`: frozen results only; `http`: the API. */
export type DataSource = "local" | "fixture" | "http";

/** Thrown when a payload does not match the frozen contract. */
export class ContractError extends Error {
  readonly what: string;
  readonly issues: string;
  constructor(what: string, issues: string) {
    super(`${what} does not match the Lookthrough contract`);
    this.name = "ContractError";
    this.what = what;
    this.issues = issues;
  }
}

/** Thrown when a source answers with an error (HTTP status or API error body). */
export class SourceError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "SourceError";
    this.code = code;
  }
}
