import type { BreakEvenRequest, Snapshot, StressRequest } from "@lookthrough/schema";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useClients } from "./index.ts";

export function useSnapshotQuery() {
  const { snapshot, source } = useClients();
  return useQuery({
    queryKey: ["snapshot", source, "latest"],
    queryFn: () => snapshot.latest(),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
}

export function usePresetsQuery() {
  const { snapshot, source } = useClients();
  return useQuery({ queryKey: ["presets", source], queryFn: () => snapshot.presets(), staleTime: Infinity });
}

export function useStressQuery(req: StressRequest | null) {
  const { stress, source } = useClients();
  return useQuery({
    queryKey: ["stress", source, req ? JSON.stringify(req) : null],
    queryFn: () => {
      if (!req) throw new Error("no request");
      return stress.run(req);
    },
    enabled: req !== null,
    staleTime: Infinity,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export type { Snapshot };

/** Wallet list (C-21). Not asked of a demo server: its one wallet is fictional and the list carries nothing. */
export function useWalletsQuery() {
  const { admin, source } = useClients();
  const snap = useSnapshotQuery();
  return useQuery({
    queryKey: ["wallets", source],
    queryFn: () => admin.wallets(),
    enabled: admin.live && (snap.isSuccess ? !snap.data.synthetic : snap.isError),
    staleTime: 30_000,
    retry: false,
  });
}

/** POST /api/collect, then refetch everything derived from the snapshot. */
export function useCollect() {
  const { admin } = useClients();
  const qc = useQueryClient();
  return useMutation({
    mutationKey: ["collect"],
    mutationFn: () => admin.collect(),
    onSettled: () => qc.invalidateQueries(),
  });
}

/** GET /api/health (live only): wallet count for first-run routing and the Data health popover (R-11). */
export function useHealthQuery() {
  const { admin, source } = useClients();
  return useQuery({
    queryKey: ["health", source],
    // demo servers always report 0 wallets; only a live server's count means "nothing configured yet"
    queryFn: async () => {
      const h = await admin.health();
      return h && h.mode !== "live" ? { ...h, wallets: undefined } : h;
    },
    enabled: admin.live,
    staleTime: 30_000,
    retry: false,
  });
}

/* -------------------------------------------------------------------------- phase 2 (C-33, C-34, C-37) */

const keep = { staleTime: Number.POSITIVE_INFINITY, retry: false, refetchOnWindowFocus: false } as const;

/** GET /api/timeline (C-33); keyed by the latest snapshot so a refresh refetches it. */
export function useTimelineQuery(opts: { days?: number; positions?: boolean } = {}) {
  const { history, source } = useClients();
  const snap = useSnapshotQuery();
  return useQuery({
    queryKey: ["timeline", source, snap.data?.id ?? null, opts.days ?? 90, !!opts.positions],
    queryFn: () => history.timeline(opts),
    enabled: snap.isSuccess,
    ...keep,
  });
}

/** GET /api/diff (C-33). */
export function useDiffQuery(from: string, to = "latest", enabled = true) {
  const { history, source } = useClients();
  const snap = useSnapshotQuery();
  return useQuery({
    queryKey: ["diff", source, snap.data?.id ?? null, from, to],
    queryFn: () => history.diff(from, to),
    enabled: enabled && snap.isSuccess,
    ...keep,
  });
}

/** Horizon of the future map: 30 days after the snapshot (covers Morpho timelocks of up to two weeks). */
export function futureUntil(asOf: string): string {
  return new Date(new Date(asOf).getTime() + 30 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** GET /api/future (C-34). */
export function useFutureQuery(enabled = true) {
  const { history, source } = useClients();
  const snap = useSnapshotQuery();
  const until = snap.data ? futureUntil(snap.data.asOf) : null;
  return useQuery({
    queryKey: ["future", source, snap.data?.id ?? null, until],
    queryFn: () => history.future(until as string),
    enabled: enabled && until !== null,
    ...keep,
  });
}

/** POST /api/breakeven (C-34) through the stress client (worker in `local`). */
export function useBreakEvenQuery(req: BreakEvenRequest | null) {
  const { stress, source } = useClients();
  return useQuery({
    queryKey: ["breakeven", source, req ? JSON.stringify(req) : null],
    queryFn: () => {
      if (!req) throw new Error("no request");
      return stress.breakEven(req);
    },
    enabled: req !== null,
    placeholderData: keepPreviousData,
    ...keep,
  });
}

export function useReplaysQuery() {
  const { history, source } = useClients();
  return useQuery({ queryKey: ["replays", source], queryFn: () => history.replays(), ...keep });
}

export function useReplayQuery(id: string | undefined) {
  const { history, source } = useClients();
  return useQuery({
    queryKey: ["replay", source, id ?? null],
    queryFn: () => history.replay(id as string),
    enabled: !!id,
    ...keep,
  });
}

/** GET /api/schedule (C-33), live servers only. */
export function useScheduleQuery() {
  const { admin, source } = useClients();
  const snap = useSnapshotQuery();
  return useQuery({
    queryKey: ["schedule", source],
    queryFn: () => admin.schedule(),
    enabled: admin.live && !snap.data?.synthetic,
    staleTime: 30_000,
    retry: false,
  });
}

export function useSetSchedule() {
  const { admin, source } = useClients();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (everyMinutes: number | null) => admin.setSchedule(everyMinutes),
    onSuccess: (s) => qc.setQueryData(["schedule", source], s),
  });
}
