import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router";
import { ErrorScreen, NoSnapshot, PageSkeleton, ServerDown } from "../components/States.tsx";
import { type Clients, ClientsContext, createClients } from "../data/index.ts";
import { useHealthQuery, useSnapshotQuery, useWalletsQuery } from "../data/queries.ts";
import { SourceError } from "../data/types.ts";
import { HelpProvider } from "../help/HelpContext.tsx";
import { buildIndex, SnapshotIndexContext } from "../lib/snapshot-index.ts";
import { Overview } from "../routes/Overview.tsx";
import { Shell, SyntheticBanner } from "./Shell.tsx";

// Route-level code splitting: d3 and motion load only with the screens that draw them.
const ExposurePage = lazy(() => import("../routes/ExposurePage.tsx").then((m) => ({ default: m.ExposurePage })));
const StressLab = lazy(() => import("../routes/StressLab.tsx").then((m) => ({ default: m.StressLab })));
const PositionPage = lazy(() => import("../routes/PositionPage.tsx").then((m) => ({ default: m.PositionPage })));
const PositionsPage = lazy(() => import("../routes/PositionsPage.tsx").then((m) => ({ default: m.PositionsPage })));
const WalletsPage = lazy(() => import("../routes/WalletsPage.tsx").then((m) => ({ default: m.WalletsPage })));
const AddWalletPage = lazy(() => import("../routes/WalletsPage.tsx").then((m) => ({ default: m.AddWalletPage })));
const ChangesPage = lazy(() => import("../routes/ChangesPage.tsx").then((m) => ({ default: m.ChangesPage })));
const ReplayPage = lazy(() => import("../routes/ReplayPage.tsx").then((m) => ({ default: m.ReplayPage })));
const HelpPage = lazy(() => import("../help/HelpPage.tsx").then((m) => ({ default: m.HelpPage })));

export function titleFor(pathname: string): string {
  if (pathname.startsWith("/exposure") || pathname.startsWith("/map")) return "Exposure";
  if (pathname.startsWith("/stress")) return "Stress";
  if (pathname === "/positions") return "Positions";
  if (pathname.startsWith("/position")) return "Position";
  if (pathname === "/wallets/add") return "Add a wallet";
  if (pathname.startsWith("/wallets")) return "Wallets";
  if (pathname.startsWith("/help")) return "Guide";
  if (pathname.startsWith("/changes")) return "Changes";
  if (pathname.startsWith("/replay")) return "Replay";
  return "Overview";
}

/** Screens that read the snapshot: skeleton while loading, collect-first or server-down states on errors. */
function NeedsSnapshot({ children }: { children: ReactNode }) {
  const q = useSnapshotQuery();
  const health = useHealthQuery();
  const index = useMemo(() => (q.data ? buildIndex(q.data) : null), [q.data]);
  if (index) return <SnapshotIndexContext.Provider value={index}>{children}</SnapshotIndexContext.Provider>;
  if (q.isPending) return <PageSkeleton />;
  const err = q.error;
  if (err instanceof SourceError && err.code === "no_snapshot")
    return health.data?.wallets === 0 ? <Navigate to="/wallets/add" replace /> : <NoSnapshot />;
  if (err instanceof SourceError && err.code === "network") return <ServerDown />;
  return <ErrorScreen error={err} />;
}

function PositionAlias() {
  const { id } = useParams();
  return <Navigate to={`/positions/${id ?? ""}`} replace />;
}

function FirstRun() {
  const wallets = useWalletsQuery();
  const health = useHealthQuery();
  const { pathname } = useLocation();
  const none = health.data?.wallets === 0 || (wallets.data && wallets.data.items.length === 0);
  if (pathname === "/" && none) return <Navigate to="/wallets/add" replace />;
  return null;
}

function Loaded() {
  const q = useSnapshotQuery();
  const { pathname } = useLocation();
  const title = titleFor(pathname);
  useEffect(() => {
    document.title = `${title} · Lookthrough`;
  }, [title]);
  useEffect(() => {
    if (pathname) window.scrollTo(0, 0);
  }, [pathname]);
  const offline = q.isError && q.error instanceof SourceError && q.error.code === "network" && !!q.data;
  const snap = (el: ReactNode): ReactNode => <NeedsSnapshot>{el}</NeedsSnapshot>;
  return (
    <HelpProvider>
      <Shell snapshot={q.data ?? null} offline={offline}>
        <FirstRun />
        <Suspense fallback={<PageSkeleton />}>
          <Routes>
            <Route path="/" element={snap(<Overview />)} />
            <Route path="/exposure" element={snap(<ExposurePage />)} />
            <Route path="/map" element={snap(<ExposurePage />)} />
            <Route path="/stress" element={snap(<StressLab />)} />
            <Route path="/positions" element={snap(<PositionsPage />)} />
            <Route path="/positions/:id" element={snap(<PositionPage />)} />
            <Route path="/position" element={<Navigate to="/positions" replace />} />
            <Route path="/position/:id" element={<PositionAlias />} />
            <Route path="/changes" element={snap(<ChangesPage />)} />
            <Route path="/replay" element={<ReplayPage />} />
            <Route path="/replay/:id" element={<ReplayPage />} />
            <Route path="/wallets" element={<WalletsPage />} />
            <Route path="/wallets/add" element={<AddWalletPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<ErrorScreen error={new Error(`No screen at ${pathname}`)} title="Not found" />} />
          </Routes>
        </Suspense>
      </Shell>
    </HelpProvider>
  );
}

export type RouterMode = "hash" | "browser";

/**
 * Hash URLs (`#/positions/aave-usdc`) in every production build: any plain file server, under any sub-path,
 * opens every deep link and reload without an SPA fallback. Clean URLs in `vite dev` (or `VITE_ROUTER=browser`
 * for a host that has a fallback).
 */
export function resolveRouterMode(env: { VITE_ROUTER?: string; DEV?: boolean } = import.meta.env): RouterMode {
  if (env.VITE_ROUTER === "hash" || env.VITE_ROUTER === "browser") return env.VITE_ROUTER;
  return env.DEV ? "browser" : "hash";
}

export function App({ clients, router = true }: { clients?: Clients; router?: boolean }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const [resolved] = useState(() => clients ?? createClients());
  const body = (
    <QueryClientProvider client={queryClient}>
      <ClientsContext.Provider value={resolved}>
        <Loaded />
      </ClientsContext.Provider>
    </QueryClientProvider>
  );
  if (!router) return body;
  return resolveRouterMode() === "hash" ? <HashRouter>{body}</HashRouter> : <BrowserRouter>{body}</BrowserRouter>;
}

export { SyntheticBanner };
