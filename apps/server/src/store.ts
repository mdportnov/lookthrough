import { chmodSync, closeSync, existsSync, openSync } from "node:fs";
import { createRequire } from "node:module";
import {
  type CollectInputs,
  CollectInputsSchema,
  type Snapshot,
  type TimelineResponse,
  validateSnapshot,
} from "@lookthrough/schema";
import { type HistoryPoint, latestSharePrice, type PointRow, pointsOf, timelineOf } from "./history.ts";

type Sqlite = typeof import("node:sqlite");
let sqlite: Sqlite | undefined;

/**
 * node:sqlite is loaded on first use, not at import, so demo mode never touches it, and its one-off
 * "SQLite is an experimental feature" ExperimentalWarning is swallowed; every other warning still goes through.
 */
function loadSqlite(): Sqlite {
  if (sqlite) return sqlite;
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === "string" ? warning : warning.message;
    if (/^SQLite is an experimental feature/.test(text)) return;
    return (emit as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    sqlite = createRequire(import.meta.url)("node:sqlite") as Sqlite;
  } finally {
    process.emitWarning = emit;
  }
  return sqlite;
}

/** ms a writer waits for a lock held by the other process (collect while serve reads) before SQLITE_BUSY */
export const BUSY_TIMEOUT_MS = 5000;

export type SnapshotRow = { id: string; asOf: string; valueUsd: number };

/** Snapshot history in SQLite: one row per snapshot, the full body as JSON, plus its `points` (spec §5.2). */
export interface SnapshotStore {
  /**
   * validates first (schema, invariants, consistency); throws SnapshotValidationError and stores nothing. `inputs`
   * (the collector output it was built from) are kept for the future graph (A7).
   */
  save(snapshot: Snapshot, inputs?: CollectInputs): void;
  /** the newest snapshot that still validates; corrupt rows are skipped */
  latest(): Snapshot | null;
  get(id: string): Snapshot | null;
  list(limit?: number): SnapshotRow[];
  /** the inputs a snapshot was built from; null for snapshots stored without them */
  inputs(id: string): CollectInputs | null;
  /** the newest valid snapshot with asOf ≤ the given time */
  atOrBefore(asOf: string): Snapshot | null;
  /** C-33: series of the snapshots of the last `days` days */
  timeline(days: number, withPositions: boolean, now?: Date): TimelineResponse;
  /** A8 own history: the latest share price of a position with from ≤ asOf ≤ to */
  sharePriceAt(positionId: string, from: string, to: string): HistoryPoint | null;
  close(): void;
}

/** A snapshot failed validation: it was not stored (M-2). */
export class SnapshotValidationError extends Error {
  readonly errors: string[];
  constructor(errors: string[]) {
    const head = errors.slice(0, 5).join("; ");
    super(`snapshot failed validation (${errors.length} problem(s)): ${head}${errors.length > 5 ? "; …" : ""}`);
    this.name = "SnapshotValidationError";
    this.errors = errors;
  }
}

export type StoreOptions = { log?: (line: string) => void };

export function openStore(path: string, opts: StoreOptions = {}): SnapshotStore {
  const log = opts.log ?? ((line: string) => console.error(line));
  const onDisk = path !== ":memory:" && !path.startsWith("file:");
  // L-4: the database holds wallet addresses: owner-only from the first byte, and kept that way
  if (onDisk && !existsSync(path)) closeSync(openSync(path, "a", 0o600));
  const db = new (loadSqlite().DatabaseSync)(path);
  if (onDisk) chmodSync(path, 0o600);
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  // WAL: serve keeps reading while collect writes; the -wal/-shm side files get the same owner-only mode
  if (onDisk) {
    db.exec("PRAGMA journal_mode = WAL;");
    for (const side of [`${path}-wal`, `${path}-shm`]) if (existsSync(side)) chmodSync(side, 0o600);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY,
    as_of TEXT NOT NULL,
    value_usd REAL NOT NULL,
    body_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS snapshots_as_of ON snapshots (as_of DESC);
  CREATE TABLE IF NOT EXISTS points (
    snapshot_id TEXT NOT NULL,
    as_of TEXT NOT NULL,
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    value_usd REAL, withdrawable_usd REAL, share_price REAL, apy REAL, balance REAL,
    PRIMARY KEY (snapshot_id, kind, key)
  );
  CREATE INDEX IF NOT EXISTS points_key_time ON points (kind, key, as_of);`);
  const columns = db.prepare("PRAGMA table_info(snapshots)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "inputs_json")) db.exec("ALTER TABLE snapshots ADD COLUMN inputs_json TEXT;");
  const insertPoint = db.prepare(
    `INSERT OR REPLACE INTO points (snapshot_id, as_of, kind, key, value_usd, withdrawable_usd, share_price, apy, balance)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deletePoints = db.prepare("DELETE FROM points WHERE snapshot_id = ?");
  const writePoints = (s: Snapshot) => {
    deletePoints.run(s.id);
    for (const r of pointsOf(s)) {
      insertPoint.run(
        r.snapshotId,
        r.asOf,
        r.kind,
        r.key,
        r.valueUsd,
        r.withdrawableUsd,
        r.sharePrice,
        r.apy,
        r.balance,
      );
    }
  };
  const toRow = (r: Record<string, unknown>): PointRow => ({
    snapshotId: r.snapshot_id as string,
    asOf: r.as_of as string,
    kind: r.kind as PointRow["kind"],
    key: r.key as string,
    valueUsd: r.value_usd as number | null,
    withdrawableUsd: r.withdrawable_usd as number | null,
    sharePrice: r.share_price as number | null,
    apy: r.apy as number | null,
    balance: r.balance as number | null,
  });
  const insert = db.prepare(
    "INSERT OR REPLACE INTO snapshots (id, as_of, value_usd, body_json, inputs_json) VALUES (?, ?, ?, ?, ?)",
  );
  const inputsById = db.prepare("SELECT inputs_json FROM snapshots WHERE id = ?");
  const atOrBefore = db.prepare("SELECT id, body_json FROM snapshots WHERE as_of <= ? ORDER BY as_of DESC, id DESC");
  const pointsSince = db.prepare("SELECT * FROM points WHERE as_of >= ?");
  const positionPoints = db.prepare(
    "SELECT * FROM points WHERE kind = 'position' AND key = ? AND as_of >= ? AND as_of <= ? AND share_price IS NOT NULL",
  );
  const byId = db.prepare("SELECT id, body_json FROM snapshots WHERE id = ?");
  const newest = db.prepare("SELECT id, body_json FROM snapshots ORDER BY as_of DESC, id DESC");
  const rows = db.prepare(
    "SELECT id, as_of AS asOf, value_usd AS valueUsd FROM snapshots ORDER BY as_of DESC, id DESC LIMIT ?",
  );
  /** M-2: a stored body is re-validated on read; a corrupt row is logged and skipped */
  const parse = (row: unknown): Snapshot | null => {
    if (!row) return null;
    const { id, body_json } = row as { id: string; body_json: string };
    let raw: unknown;
    try {
      raw = JSON.parse(body_json);
    } catch {
      log(`store: snapshot ${id} skipped: body is not valid JSON`);
      return null;
    }
    const v = validateSnapshot(raw);
    if (v.ok) return v.snapshot;
    log(`store: snapshot ${id} skipped: ${v.errors.slice(0, 3).join("; ")}`);
    return null;
  };
  // one-off backfill (idempotent): snapshots stored before the points table existed
  const missing = db
    .prepare("SELECT id, body_json FROM snapshots WHERE id NOT IN (SELECT DISTINCT snapshot_id FROM points)")
    .all();
  if (missing.length > 0) {
    db.exec("BEGIN");
    try {
      for (const row of missing) {
        const s = parse(row);
        if (s) writePoints(s);
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  return {
    save(s, inputs) {
      const v = validateSnapshot(s);
      if (!v.ok) throw new SnapshotValidationError(v.errors);
      db.exec("BEGIN");
      try {
        insert.run(s.id, s.asOf, s.totals.valueUsd.v ?? 0, JSON.stringify(s), inputs ? JSON.stringify(inputs) : null);
        writePoints(s);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
    inputs(id) {
      const row = inputsById.get(id) as { inputs_json: string | null } | undefined;
      if (!row?.inputs_json) return null;
      try {
        const r = CollectInputsSchema.safeParse(JSON.parse(row.inputs_json));
        return r.success ? r.data : null;
      } catch {
        return null;
      }
    },
    atOrBefore(asOf) {
      for (const row of atOrBefore.iterate(asOf)) {
        const s = parse(row);
        if (s) return s;
      }
      return null;
    },
    timeline(days, withPositions, now = new Date()) {
      const from = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 19);
      return timelineOf((pointsSince.all(from) as Record<string, unknown>[]).map(toRow), withPositions);
    },
    sharePriceAt(positionId, from, to) {
      return latestSharePrice(
        (positionPoints.all(positionId, from, to) as Record<string, unknown>[]).map(toRow),
        positionId,
        from,
        to,
      );
    },
    latest() {
      for (const row of newest.iterate()) {
        const s = parse(row);
        if (s) return s;
      }
      return null;
    },
    get: (id) => parse(byId.get(id)),
    list: (limit = 500) =>
      (rows.all(Math.min(limit, 500)) as SnapshotRow[]).map((r) => ({ id: r.id, asOf: r.asOf, valueUsd: r.valueUsd })),
    close: () => db.close(),
  };
}

/**
 * Read-only store over fixed snapshots (demo mode): `snapshot` is the latest; `history` (older days, any order) feeds
 * the timeline and diffs; `inputs` of the latest feed the future graph.
 */
export function fixedStore(
  snapshot: Snapshot,
  opts: { history?: Snapshot[]; inputs?: CollectInputs } = {},
): SnapshotStore {
  const all = [snapshot, ...(opts.history ?? []).filter((s) => s.id !== snapshot.id)].sort((a, b) =>
    a.asOf > b.asOf ? -1 : a.asOf < b.asOf ? 1 : a.id === snapshot.id ? -1 : b.id === snapshot.id ? 1 : 0,
  );
  const rows = all.map((s) => ({ id: s.id, asOf: s.asOf, valueUsd: s.totals.valueUsd.v ?? 0 }));
  const points = all.flatMap(pointsOf);
  return {
    save() {
      throw new Error("the demo store is read-only");
    },
    latest: () => snapshot,
    get: (id) => all.find((s) => s.id === id) ?? null,
    list: (limit = 500) => rows.slice(0, Math.min(limit, 500)),
    inputs: (id) => (id === snapshot.id ? (opts.inputs ?? null) : null),
    atOrBefore: (asOf) => all.find((s) => s.asOf <= asOf) ?? null,
    // the demo's history is fixed in time: every stored day is in range
    timeline: (_days, withPositions) => timelineOf(points, withPositions),
    sharePriceAt: (positionId, from, to) => latestSharePrice(points, positionId, from, to),
    close() {},
  };
}
