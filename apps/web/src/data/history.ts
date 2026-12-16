import {
  API_ROUTES,
  type ExposureAxisId,
  type ExposurePoint,
  type FutureView,
  type PositionPoint,
  type ReplayDataset,
  type ReplayListResponse,
  type Snapshot,
  type SnapshotDiff,
  TIMELINE_MAX_POINTS,
  type TimelineResponse,
} from "@lookthrough/schema";
import { isNotImplemented } from "./stress-protocol.ts";
import { type HistoryClient, SourceError } from "./types.ts";
import { parseDiff, parseFuture, parseReplay, parseReplayList, parseSnapshot, parseTimeline } from "./validate.ts";

const notAvailable = (what: string) =>
  new SourceError("not_available", `${what} is not available from this data source yet.`);

/* ------------------------------------------------------------------ static (local and fixture) */

// Lazy chunks: the demo history (7 snapshots) and the replay datasets load only with the screens that use them.
const historyFiles = import.meta.glob<unknown>("../../../../fixtures/demo/history/*.json", { import: "default" });
const futureFiles = import.meta.glob<unknown>("../../../../fixtures/demo/future/*.json", { import: "default" });
const incidentFiles = import.meta.glob<unknown>(
  "../../../../fixtures/incidents/*/{manifest,rules,events,expected,view}.json",
  { import: "default" },
);

/** Hours a "yesterday" snapshot must be older than the target (spec §5.4). */
export const YESTERDAY_HOURS = 20;

const byAsOf = (a: { asOf: string }, b: { asOf: string }) => a.asOf.localeCompare(b.asOf);

/** The latest snapshot at least 20 hours older than `to`; null when there is none. */
export function yesterdayOf<T extends { asOf: string }>(list: T[], to: { asOf: string }): T | null {
  const limit = new Date(to.asOf).getTime() - YESTERDAY_HOURS * 3_600_000;
  const older = list.filter((s) => new Date(s.asOf).getTime() <= limit).sort(byAsOf);
  return older.at(-1) ?? null;
}

/**
 * The timeline of a list of stored snapshots, read off each snapshot (no arithmetic): totals, positions, and the
 * top 10 rows of overlapping axes plus every row of partition axes (spec §5.2).
 */
export function timelineOf(snapshots: Snapshot[], positions = false): TimelineResponse {
  const list = [...snapshots].sort(byAsOf).slice(-TIMELINE_MAX_POINTS);
  const posSeries: Record<string, PositionPoint[]> = {};
  const exposure: Partial<Record<ExposureAxisId, Record<string, ExposurePoint[]>>> = {};
  for (const s of list) {
    if (positions) {
      for (const p of s.positions) {
        posSeries[p.id] ??= [];
        posSeries[p.id]?.push({
          asOf: s.asOf,
          valueUsd: p.valueUsd.v,
          withdrawableUsd: p.exit.steps.find((x) => x.horizon === "now")?.usd.v ?? null,
          sharePrice: p.sharePrice?.v ?? null,
        });
      }
    }
    for (const axis of s.exposure) {
      const rows = axis.partition ? axis.rows : axis.rows.slice(0, 10);
      exposure[axis.axis] ??= {};
      const byNode = exposure[axis.axis] as Record<string, ExposurePoint[]>;
      for (const r of rows) {
        byNode[r.nodeId] ??= [];
        byNode[r.nodeId]?.push({ asOf: s.asOf, usd: r.usd.v });
      }
    }
  }
  return {
    points: list.map((s) => ({
      snapshotId: s.id,
      asOf: s.asOf,
      valueUsd: s.totals.valueUsd.v,
      withdrawableUsd: s.totals.withdrawableNowUsd.v,
      statedApy: s.totals.statedApy.v,
    })),
    ...(positions ? { positions: posSeries } : {}),
    exposure: exposure as TimelineResponse["exposure"],
  };
}

async function coreDiff(a: Snapshot, b: Snapshot): Promise<SnapshotDiff> {
  const { diffSnapshots } = await import("@lookthrough/core");
  try {
    return parseDiff(diffSnapshots(a, b));
  } catch (e) {
    if (isNotImplemented(e)) throw notAvailable("The snapshot diff");
    throw e;
  }
}

/**
 * History, future and replays in a static build (`local` and `fixture`): the demo history and future fixtures
 * (computed by the engine, `pnpm fixtures:check`) and the recorded incident datasets. Diffs are computed by
 * `diffSnapshots` from `@lookthrough/core`, never by the web app.
 */
export class StaticHistoryClient implements HistoryClient {
  private history: Promise<Snapshot[]> | null = null;

  constructor(private readonly latest: () => Promise<Snapshot>) {}

  private loadHistory(): Promise<Snapshot[]> {
    this.history ??= Promise.all(Object.values(historyFiles).map(async (load) => parseSnapshot(await load()))).then(
      (l) => l.sort(byAsOf),
    );
    return this.history;
  }

  /** Stored snapshots plus the latest one, unless a stored snapshot already stands for its moment. */
  private async all(): Promise<{ list: Snapshot[]; latest: Snapshot }> {
    const [history, latest] = await Promise.all([this.loadHistory(), this.latest()]);
    return { list: history, latest };
  }

  async timeline(opts: { days?: number; positions?: boolean } = {}): Promise<TimelineResponse> {
    const { list } = await this.all();
    const last = list.at(-1);
    const days = opts.days ?? 90;
    const from = last ? new Date(last.asOf).getTime() - days * 86_400_000 : 0;
    return parseTimeline(
      timelineOf(
        list.filter((s) => new Date(s.asOf).getTime() >= from),
        opts.positions ?? false,
      ),
    );
  }

  async diff(from: string, to: string): Promise<SnapshotDiff> {
    const { list, latest } = await this.all();
    const target = to === "latest" ? latest : (list.find((s) => s.id === to) ?? (latest.id === to ? latest : null));
    if (!target) throw new SourceError("not_found", `Snapshot "${to}" not found.`);
    const base = from === "yesterday" ? yesterdayOf(list, target) : (list.find((s) => s.id === from) ?? null);
    if (!base) {
      if (from === "yesterday")
        throw new SourceError("not_enough_history", "There is no snapshot from at least 20 hours earlier.");
      throw new SourceError("not_found", `Snapshot "${from}" not found.`);
    }
    return coreDiff(base, target);
  }

  async future(until: string): Promise<FutureView> {
    const latest = await this.latest();
    const files = Object.fromEntries(
      await Promise.all(
        Object.entries(futureFiles).map(async ([p, load]) => [p.split("/").pop() ?? p, await load()] as const),
      ),
    );
    const v = parseSnapshot(files["v.json"]);
    const high = parseSnapshot(files["high.json"]);
    const diffHigh = parseDiff(files["diff-high.json"]);
    const projected = high.projected;
    if (!projected || projected.baseId !== latest.id) throw notAvailable("The future map for this snapshot");
    // The frozen projection applies every dated pending action of the demo; an earlier horizon applies fewer.
    if (until < projected.until) throw notAvailable(`The future map before ${projected.until}`);
    const diffV = await coreDiff(latest, v);
    const pending = latest.positions.flatMap((p) =>
      p.pending.map((c) => ({
        f: c.f,
        venueId: p.venueId ?? p.nodeId,
        positionIds: latest.positions.filter((q) => q.pending.some((x) => x.f === c.f)).map((q) => q.id),
        description: c.description,
        executableAt: c.executableAt ?? null,
        effect: c.effect ?? null,
      })),
    );
    const unique = [...new Map(pending.map((x) => [x.f, x])).values()];
    return parseFuture({
      until: projected.until,
      now: { id: latest.id, asOf: latest.asOf },
      future: { v, high },
      diffV,
      diffHigh,
      applied: unique.filter((x) => projected.applied.includes(x.f)),
      notApplied: unique
        .filter((x) => !projected.applied.includes(x.f))
        .map((x) => ({ ...x, reason: x.executableAt ? "after-until" : "no-executable-at" })),
    });
  }

  private async dataset(id: string): Promise<ReplayDataset | null> {
    const file = async (name: string) => {
      const load = incidentFiles[`../../../../fixtures/incidents/${id}/${name}.json`];
      return load ? await load() : undefined;
    };
    const [manifest, rules, events, expected, view] = await Promise.all(
      ["manifest", "rules", "events", "expected", "view"].map(file),
    );
    if (manifest === undefined || rules === undefined) return null;
    // C-37a: expected.json holds the checked outputs, view.json the per-frame data
    let result: unknown = null;
    if (expected && typeof expected === "object" && view && typeof view === "object") {
      const { frames: _count, resultSha256: _hash, ...outputs } = expected as Record<string, unknown>;
      result = { ...outputs, frames: (view as { frames?: unknown }).frames };
    }
    return parseReplay({ manifest, rules, events: events ?? [], result });
  }

  private ids(): string[] {
    const ids = new Set<string>();
    for (const p of Object.keys(incidentFiles)) {
      const m = /fixtures\/incidents\/([^/]+)\/manifest\.json$/.exec(p);
      if (m?.[1]) ids.add(m[1]);
    }
    return [...ids].sort();
  }

  async replays(): Promise<ReplayListResponse> {
    const items = [];
    for (const id of this.ids()) {
      const d = await this.dataset(id);
      if (!d) continue;
      items.push({
        id,
        title: d.manifest.title,
        chains: d.manifest.chains,
        vaults: d.manifest.vaults.map((v) => ({ key: v.key, label: v.label })),
        window: d.manifest.window,
        ready: d.result !== null,
        synthetic: d.manifest.synthetic ?? false,
      });
    }
    return parseReplayList({ items });
  }

  async replay(id: string): Promise<ReplayDataset> {
    const d = this.ids().includes(id) ? await this.dataset(id) : null;
    if (!d) throw new SourceError("not_found", `No replay dataset "${id}".`);
    return d;
  }
}

/* ------------------------------------------------------------------------------------------- http */

async function get(base: string, path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, init);
  } catch (e) {
    throw new SourceError("network", `Cannot reach the Lookthrough API at ${base || "this origin"}: ${String(e)}`);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    const code = err?.code ?? `http_${res.status}`;
    // an older server answers an unknown route with 404 "No such route."
    if (res.status === 404 && /no such route/i.test(err?.message ?? "")) throw notAvailable(path);
    throw new SourceError(code, err?.message ?? `${path} answered ${res.status}`);
  }
  return body;
}

export class HttpHistoryClient implements HistoryClient {
  constructor(private readonly base = "") {}

  async timeline(opts: { days?: number; positions?: boolean } = {}): Promise<TimelineResponse> {
    const q = new URLSearchParams({ days: String(opts.days ?? 90), ...(opts.positions ? { positions: "1" } : {}) });
    return parseTimeline(await get(this.base, `${API_ROUTES.timeline.path}?${q}`));
  }

  async diff(from: string, to: string): Promise<SnapshotDiff> {
    const q = new URLSearchParams({ from, to });
    return parseDiff(await get(this.base, `${API_ROUTES.diff.path}?${q}`));
  }

  async future(until: string): Promise<FutureView> {
    return parseFuture(await get(this.base, `${API_ROUTES.future.path}?${new URLSearchParams({ until })}`));
  }

  async replays(): Promise<ReplayListResponse> {
    return parseReplayList(await get(this.base, API_ROUTES.replays.path));
  }

  async replay(id: string): Promise<ReplayDataset> {
    return parseReplay(await get(this.base, API_ROUTES.replayById.path.replace(":id", encodeURIComponent(id))));
  }
}
