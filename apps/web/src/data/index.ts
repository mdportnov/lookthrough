import { createContext, useContext } from "react";
import { type AdminClient, HttpAdminClient, StaticAdminClient } from "./admin.ts";
import { FixtureSnapshotClient, FixtureStressClient } from "./fixture.ts";
import { HttpHistoryClient, StaticHistoryClient } from "./history.ts";
import { HttpSnapshotClient, HttpStressClient } from "./http.ts";
import { LocalStressClient } from "./local.ts";
import type { DataSource, HistoryClient, SnapshotClient, StressClient } from "./types.ts";
import { SourceError } from "./types.ts";

export type Clients = {
  source: DataSource;
  snapshot: SnapshotClient;
  stress: StressClient;
  admin?: AdminClient;
  /** phase 2 (C-33, C-34, C-37); a source without it answers every read with `not_available` */
  history?: HistoryClient;
};

export function createClients(source: DataSource = resolveSource()): Clients {
  if (source === "http") {
    const base = import.meta.env.VITE_API_URL ?? "";
    return {
      source,
      snapshot: new HttpSnapshotClient(base),
      stress: new HttpStressClient(base),
      admin: new HttpAdminClient(base),
      history: new HttpHistoryClient(base),
    };
  }
  const snapshot = new FixtureSnapshotClient();
  let loaded: ReturnType<SnapshotClient["latest"]> | null = null;
  const load = () => {
    loaded ??= snapshot.latest();
    return loaded;
  };
  const history = new StaticHistoryClient(load);
  if (source === "fixture")
    return { source, snapshot, stress: new FixtureStressClient(), admin: new StaticAdminClient(), history };
  return { source, snapshot, stress: new LocalStressClient(load), admin: new StaticAdminClient(), history };
}

/** `VITE_DATA_SOURCE=http|fixture|local`; anything else (and unset) is `local`, the static-build default. */
export function resolveSource(): DataSource {
  const v = import.meta.env.VITE_DATA_SOURCE;
  return v === "http" || v === "fixture" ? v : "local";
}

export const ClientsContext = createContext<Clients | null>(null);

const STATIC_ADMIN = new StaticAdminClient();

const NO_HISTORY: HistoryClient = {
  timeline: () => Promise.reject(new SourceError("not_available", "History is not available from this source.")),
  diff: () => Promise.reject(new SourceError("not_available", "History is not available from this source.")),
  future: () => Promise.reject(new SourceError("not_available", "The future map is not available from this source.")),
  replays: () => Promise.reject(new SourceError("not_available", "Replays are not available from this source.")),
  replay: () => Promise.reject(new SourceError("not_available", "Replays are not available from this source.")),
};

export function useClients(): Clients & { admin: AdminClient; history: HistoryClient } {
  const c = useContext(ClientsContext);
  if (!c) throw new Error("ClientsContext missing");
  return { ...c, admin: c.admin ?? STATIC_ADMIN, history: c.history ?? NO_HISTORY };
}
