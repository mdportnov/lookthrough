import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import type { HelpScreen } from "./topics.ts";

export type HelpState = {
  /** null: closed */
  panel: { topicId: string | null } | null;
  screen: HelpScreen;
  openPanel: (topicId?: string | null, opener?: HTMLElement | null) => void;
  closePanel: () => void;
  togglePanel: () => void;
  /** only one popover at a time */
  activeTip: string | null;
  setActiveTip: (key: string | null) => void;
};

const Ctx = createContext<HelpState | null>(null);

export const SCREEN_GUIDE: Record<HelpScreen, string> = {
  global: "help-guide",
  overview: "overview-guide",
  exposure: "map-guide",
  stress: "stress-guide",
  position: "position-guide",
  wallets: "wallets-guide",
  changes: "changes-guide",
  replay: "replay-guide",
};

export function screenFor(pathname: string): HelpScreen {
  if (pathname.startsWith("/exposure") || pathname.startsWith("/map")) return "exposure";
  if (pathname.startsWith("/stress")) return "stress";
  if (pathname.startsWith("/position")) return "position";
  if (pathname.startsWith("/wallets")) return "wallets";
  if (pathname.startsWith("/changes")) return "changes";
  if (pathname.startsWith("/replay")) return "replay";
  if (pathname === "/") return "overview";
  return "global";
}

function typing(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

export function HelpProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const screen = screenFor(pathname);
  const [panel, setPanel] = useState<{ topicId: string | null } | null>(null);
  const [activeTip, setActiveTip] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);

  const openPanel = useCallback((topicId?: string | null, from?: HTMLElement | null) => {
    opener.current = from ?? (document.activeElement as HTMLElement | null);
    setActiveTip(null);
    setPanel({ topicId: topicId ?? null });
  }, []);
  const closePanel = useCallback(() => {
    setPanel(null);
    const o = opener.current;
    opener.current = null;
    if (o?.isConnected) o.focus();
  }, []);
  const togglePanel = useCallback(() => {
    if (panel) closePanel();
    else openPanel(null);
  }, [panel, closePanel, openPanel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.metaKey || e.ctrlKey || e.altKey || typing(document.activeElement)) return;
      e.preventDefault();
      togglePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePanel]);

  const value = useMemo(
    () => ({ panel, screen, openPanel, closePanel, togglePanel, activeTip, setActiveTip }),
    [panel, screen, openPanel, closePanel, togglePanel, activeTip],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const NOOP: HelpState = {
  panel: null,
  screen: "global",
  openPanel: () => {},
  closePanel: () => {},
  togglePanel: () => {},
  activeTip: null,
  setActiveTip: () => {},
};

export function useHelp(): HelpState {
  return useContext(Ctx) ?? NOOP;
}
