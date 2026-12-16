import type {
  BreakEvenRequest,
  BreakEvenResult,
  Snapshot,
  StressPreset,
  StressRequest,
  StressResult,
} from "@lookthrough/schema";
import { matchPreset } from "./match.ts";
import { type ClientStressResult, type SnapshotClient, SourceError, type StressClient } from "./types.ts";
import { parseBreakEven, parsePresets, parseSnapshot, parseStressResult } from "./validate.ts";

// Lazy chunks: the 240 kB demo snapshot is not part of the entry bundle.
const stressFiles = import.meta.glob<unknown>("../../../../fixtures/demo/stress/*.json", { import: "default" });
const breakEvenFiles = import.meta.glob<unknown>("../../../../fixtures/demo/breakeven/*.json", { import: "default" });

type FrozenBreakEven = { request: BreakEvenRequest; result: unknown };

let frozenBreakEven: Promise<FrozenBreakEven[]> | null = null;
/** fixtures/demo/breakeven/<id>.json with its <id>.request.json */
function loadBreakEven(): Promise<FrozenBreakEven[]> {
  frozenBreakEven ??= (async () => {
    const entries = await Promise.all(
      Object.entries(breakEvenFiles).map(async ([path, load]) => [path, await load()] as const),
    );
    const byPath = new Map(entries);
    return entries.flatMap(([path, result]) => {
      if (path.endsWith(".request.json")) return [];
      const request = byPath.get(path.replace(/\.json$/, ".request.json"));
      return request ? [{ request: request as BreakEvenRequest, result }] : [];
    });
  })();
  return frozenBreakEven;
}

const shocksKey = (r: StressRequest) => JSON.stringify(r.shocks);

/**
 * Frozen break-even rows for a request whose scenario shocks, positions and months are covered by a fixture
 * (rows and thresholds are narrowed to what was asked). Anything else answers `no_fixture`.
 */
export async function frozenBreakEvenFor(req: BreakEvenRequest): Promise<BreakEvenResult> {
  for (const f of await loadBreakEven()) {
    if (shocksKey(f.request.scenario) !== shocksKey(req.scenario)) continue;
    if (!!f.request.includeRewards !== !!req.includeRewards) continue;
    if (!req.months.every((m) => f.request.months.includes(m))) continue;
    const have = f.request.positionIds;
    if (req.positionIds && have && !req.positionIds.every((id) => have.includes(id))) continue;
    if (!req.positionIds && have) continue;
    const full = parseBreakEven(f.result);
    return {
      ...full,
      rows: full.rows
        .filter((r) => !req.positionIds || req.positionIds.includes(r.positionId))
        .map((r) => ({ ...r, thresholds: r.thresholds.filter((t) => req.months.includes(t.months)) })),
    };
  }
  throw new SourceError(
    "no_fixture",
    "The fixture source only has break-even results for frozen scenarios. Run the local server for others.",
  );
}

export type FixtureData = {
  snapshot: unknown;
  presets: unknown;
  /** keyed by preset id */
  stress: Record<string, unknown>;
};

async function loadDefaultData(): Promise<FixtureData> {
  const [snapshot, presets, entries] = await Promise.all([
    import("../../../../fixtures/demo/snapshot.json").then((m) => m.default as unknown),
    import("../../../../fixtures/demo/presets.json").then((m) => m.default as unknown),
    Promise.all(
      Object.entries(stressFiles).map(async ([path, load]) => [
        path
          .split("/")
          .pop()
          ?.replace(/\.json$/, ""),
        await load(),
      ]),
    ),
  ]);
  const stress: Record<string, unknown> = {};
  for (const [id, value] of entries) if (typeof id === "string") stress[id] = value;
  return { snapshot, presets, stress };
}

let shared: Promise<FixtureData> | null = null;
const defaultData = () => {
  shared ??= loadDefaultData();
  return shared;
};

type DataSourceArg = FixtureData | (() => Promise<FixtureData>);
const resolveData = (d: DataSourceArg): Promise<FixtureData> => (typeof d === "function" ? d() : Promise.resolve(d));

const delay = () => new Promise<void>((r) => setTimeout(r, 0));

export class FixtureSnapshotClient implements SnapshotClient {
  constructor(private readonly data: DataSourceArg = defaultData) {}

  async latest(): Promise<Snapshot> {
    await delay();
    return parseSnapshot((await resolveData(this.data)).snapshot);
  }

  async presets(): Promise<StressPreset[]> {
    await delay();
    return parsePresets((await resolveData(this.data)).presets);
  }
}

export class FixtureStressClient implements StressClient {
  private presetCache: StressPreset[] | null = null;
  private resultCache = new Map<string, StressResult>();

  constructor(private readonly data: DataSourceArg = defaultData) {}

  private allPresets(data: FixtureData): StressPreset[] {
    this.presetCache ??= parsePresets(data.presets);
    return this.presetCache;
  }

  private result(data: FixtureData, id: string): StressResult {
    const cached = this.resultCache.get(id);
    if (cached) return cached;
    const raw = data.stress[id];
    if (raw === undefined) throw new SourceError("not_found", `No fixture result for preset "${id}"`);
    const parsed = parseStressResult(raw);
    this.resultCache.set(id, parsed);
    return parsed;
  }

  async run(req: StressRequest): Promise<ClientStressResult> {
    await delay();
    const data = await resolveData(this.data);
    const match = matchPreset(req, this.allPresets(data));
    if (!match) {
      throw new SourceError(
        "no_fixture",
        "The fixture source only answers scenarios that share their shocks with a preset. Run the local server for arbitrary scenarios.",
      );
    }
    const base = this.result(data, match.preset.id);
    if (match.exact) return { ...base, basedOnPreset: match.preset.id };
    return { ...base, approximate: true, basedOnPreset: match.preset.id };
  }

  async breakEven(req: BreakEvenRequest): Promise<BreakEvenResult> {
    await delay();
    return frozenBreakEvenFor(req);
  }
}
