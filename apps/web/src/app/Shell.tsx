import type { Snapshot } from "@lookthrough/schema";
import {
  Activity,
  CircleHelp,
  History,
  Layers,
  LayoutDashboard,
  Moon,
  Rewind,
  Sun,
  Wallet,
  Waypoints,
} from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { Link, NavLink, useLocation } from "react-router";
import { LensGlyph } from "../components/Icons.tsx";
import { useClients } from "../data/index.ts";
import { useHealthQuery, useWalletsQuery } from "../data/queries.ts";
import { useHelp } from "../help/HelpContext.tsx";
import { HelpPanel } from "../help/HelpPanel.tsx";
import { useMediaQuery, useTheme } from "../lib/theme.ts";
import { DataStatus, RefreshButton } from "./DataHealth.tsx";

export function SyntheticBanner() {
  return (
    <div
      data-testid="synthetic-banner"
      className="fixed inset-x-0 top-0 z-50 flex h-8 items-center justify-center gap-2 bg-[color-mix(in_oklab,var(--lt-warn)_14%,var(--lt-canvas))] px-4 text-label font-medium whitespace-nowrap text-warn"
      role="note"
    >
      <span>
        Demo <span className="max-[479px]:hidden">— a fictional $100,000 portfolio.</span>
        <span className="min-[480px]:hidden">· fictional $100,000</span>
      </span>
      <Link to="/wallets" className="underline underline-offset-2 hover:no-underline">
        <span className="max-[479px]:hidden">Use your own wallet →</span>
        <span className="min-[480px]:hidden">Use yours →</span>
      </Link>
    </div>
  );
}

type NavItem = { to: string; label: string; icon: typeof Activity; match: (p: string) => boolean };

const NAV: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, match: (p) => p === "/" },
  {
    to: "/exposure",
    label: "Exposure",
    icon: Waypoints,
    match: (p) => p.startsWith("/exposure") || p.startsWith("/map"),
  },
  { to: "/stress", label: "Stress", icon: Activity, match: (p) => p.startsWith("/stress") },
  { to: "/positions", label: "Positions", icon: Layers, match: (p) => p.startsWith("/position") },
  { to: "/changes", label: "Changes", icon: History, match: (p) => p.startsWith("/changes") },
  { to: "/replay", label: "Replay", icon: Rewind, match: (p) => p.startsWith("/replay") },
];
const WALLETS: NavItem = { to: "/wallets", label: "Wallets", icon: Wallet, match: (p) => p.startsWith("/wallets") };

export function ThemeToggle({ testId = "theme-toggle" }: { testId?: string }) {
  const [theme, setTheme] = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 transition-colors duration-75 hover:bg-surface-2 hover:text-ink"
      aria-label={`Switch to ${next} theme`}
      data-testid={testId}
    >
      {theme === "dark" ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />}
    </button>
  );
}

function DemoTag() {
  return (
    <span className="ml-auto rounded-full bg-warn/12 px-1.5 text-[10px] leading-4 font-medium text-warn xl:ml-auto">
      demo
    </span>
  );
}

function Wordmark({ short = false }: { short?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2 rounded-sm" aria-label="Lookthrough, overview">
      <LensGlyph size={22} />
      {!short && <span className="text-[16px] font-semibold tracking-[-0.02em] text-ink">Lookthrough</span>}
    </Link>
  );
}

function Rail({ demo }: { demo: boolean }) {
  const { pathname } = useLocation();
  const item = (n: NavItem) => {
    const active = n.match(pathname);
    const Icon = n.icon;
    return (
      <NavLink
        key={n.to}
        to={n.to}
        aria-current={active ? "page" : undefined}
        className={`flex h-9 items-center gap-2.5 rounded-sm px-2.5 text-body font-medium transition-colors duration-75 ${
          active ? "bg-[var(--lt-nav-active)] text-accent" : "text-ink-2 hover:bg-surface-2 hover:text-ink"
        }`}
      >
        <Icon size={16} strokeWidth={1.5} className={active ? "text-accent" : "text-ink-3"} aria-hidden="true" />
        <span>{n.label}</span>
        {n === WALLETS && demo && <DemoTag />}
      </NavLink>
    );
  };
  return (
    // In the page flow (not fixed): the rail's surface stretches with the page however long it is; its content
    // sticks under the banner while the page scrolls.
    <aside
      className="relative z-30 hidden w-[216px] shrink-0 border-r border-line bg-surface-1 xl:block"
      style={{ paddingTop: "var(--lt-banner-h)" }}
      data-testid="rail"
    >
      <div className="sticky flex flex-col" style={{ top: "var(--lt-banner-h)" }}>
        <div className="flex h-14 shrink-0 items-center px-5">
          <Wordmark />
        </div>
        <nav className="flex flex-col gap-0.5 px-3 pt-2" aria-label="Main">
          {NAV.map(item)}
          <div className="mx-2.5 my-2 h-px bg-line" />
          {item(WALLETS)}
        </nav>
      </div>
    </aside>
  );
}

function TopTabs({ demo }: { demo: boolean }) {
  const { pathname } = useLocation();
  return (
    <nav className="flex min-w-0 items-center gap-0.5" aria-label="Main">
      {[...NAV, WALLETS].map((n) => {
        const active = n.match(pathname);
        return (
          <NavLink
            key={n.to}
            to={n.to}
            aria-current={active ? "page" : undefined}
            className={`flex h-8 items-center gap-1.5 rounded-sm px-2.5 text-body-sm font-medium whitespace-nowrap transition-colors duration-75 ${
              active ? "bg-[var(--lt-nav-active)] text-accent" : "text-ink-2 hover:bg-surface-2 hover:text-ink"
            } ${n === WALLETS ? "ml-2" : ""}`}
          >
            {n.label}
            {n === WALLETS && demo && <DemoTag />}
          </NavLink>
        );
      })}
    </nav>
  );
}

function BottomBar({ demo }: { demo: boolean }) {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-7 border-t border-line bg-surface-1 pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {[...NAV, WALLETS].map((n) => {
        const active = n.match(pathname);
        const Icon = n.icon;
        return (
          <NavLink
            key={n.to}
            to={n.to}
            aria-current={active ? "page" : undefined}
            className={`relative flex h-14 flex-col items-center justify-center gap-1 text-[10px] font-medium ${active ? "text-accent" : "text-ink-3"}`}
          >
            <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
            {n.label}
            {n === WALLETS && demo && (
              <span
                className="absolute top-2 right-[calc(50%-18px)] h-1.5 w-1.5 rounded-full bg-warn"
                aria-hidden="true"
              />
            )}
          </NavLink>
        );
      })}
    </nav>
  );
}

function WalletScope({ snapshot }: { snapshot: Snapshot | null }) {
  const wallets = useWalletsQuery();
  const list = wallets.data?.items.map((w) => w.label) ?? snapshot?.wallets.map((w) => w.label) ?? [];
  const label = list.length > 1 ? "All wallets" : (list[0] ?? (snapshot?.synthetic ? "Demo wallet" : "Wallet"));
  return (
    <Link
      to="/wallets"
      className="flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-body-sm font-medium whitespace-nowrap text-ink hover:bg-surface-2"
      title={list.length > 1 ? `${list.length} wallets: ${list.join(", ")}` : label}
      data-testid="wallet-scope"
    >
      <Wallet size={15} strokeWidth={1.5} className="shrink-0 text-ink-3" aria-hidden="true" />
      <span className="truncate">{label}</span>
      {list.length > 1 && <span className="text-ink-3 tnum">{list.length}</span>}
    </Link>
  );
}

function HelpButton() {
  const help = useHelp();
  return (
    <button
      type="button"
      onClick={() => help.togglePanel()}
      aria-label="Guide for this screen"
      aria-expanded={help.panel !== null}
      data-testid="help-button"
      className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 transition-colors duration-75 hover:bg-surface-2 hover:text-ink aria-expanded:text-accent"
    >
      <CircleHelp size={17} strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}

function Header({ snapshot, offline }: { snapshot: Snapshot | null; offline: boolean }) {
  const { admin } = useClients();
  const xl = useMediaQuery("(min-width: 1280px)");
  const md = useMediaQuery("(min-width: 768px)");
  const demo = snapshot?.synthetic ?? !admin.live;
  const health = useHealthQuery();
  const canRefresh = admin.live && !snapshot?.synthetic && health.data?.wallets !== 0;
  return (
    <header
      className="fixed right-0 z-30 flex items-center gap-3 border-b border-line bg-surface-1 px-3 whitespace-nowrap md:px-4 xl:left-[216px] xl:px-6"
      style={{ top: "var(--lt-banner-h)", height: "var(--lt-header-h)", left: xl ? undefined : 0 }}
      data-testid="app-header"
    >
      {xl ? (
        <WalletScope snapshot={snapshot} />
      ) : md ? (
        <>
          <Wordmark />
          <div className="mx-2 h-5 w-px bg-line" />
          <TopTabs demo={demo} />
        </>
      ) : (
        <>
          <Wordmark short />
          <WalletScope snapshot={snapshot} />
        </>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <DataStatus snapshot={snapshot} offline={offline} compact={!md} />
        {md && canRefresh && <RefreshButton iconOnly={!xl} />}
        <HelpButton />
        {md && <ThemeToggle />}
      </div>
    </header>
  );
}

export function Shell({
  snapshot,
  offline = false,
  children,
}: {
  snapshot: Snapshot | null;
  offline?: boolean;
  children: ReactNode;
}) {
  const { admin } = useClients();
  const help = useHelp();
  const demo = snapshot?.synthetic ?? false;
  useEffect(() => {
    document.documentElement.setAttribute("data-demo", demo ? "true" : "false");
  }, [demo]);
  const push = help.panel !== null;
  return (
    <div className="flex min-h-dvh items-stretch">
      {demo && <SyntheticBanner />}
      <Rail demo={demo || !admin.live} />
      <Header snapshot={snapshot} offline={offline} />
      <main
        id="main"
        className={`min-w-0 flex-1 pb-24 md:pb-12 ${push ? "min-[1440px]:pr-[420px]" : ""}`}
        style={{ paddingTop: "calc(var(--lt-banner-h) + var(--lt-header-h))" }}
      >
        <div className="mx-auto w-full max-w-[1360px] px-4 pt-6 md:px-6 md:pt-8 xl:px-8">{children}</div>
      </main>
      <BottomBar demo={demo || !admin.live} />
      <HelpPanel />
    </div>
  );
}
