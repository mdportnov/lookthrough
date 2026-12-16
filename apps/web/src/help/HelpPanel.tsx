import { ArrowLeft, ArrowRight, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Sheet } from "../components/Sheet.tsx";
import { useMediaQuery } from "../lib/theme.ts";
import { HelpBody } from "./HelpBody.tsx";
import { SCREEN_GUIDE, useHelp } from "./HelpContext.tsx";
import { type HelpTopic, TOPIC_LIST, topic } from "./topics.ts";

export function searchTopics(q: string): HelpTopic[] {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  return TOPIC_LIST.map((t) => {
    const title = t.title.toLowerCase();
    const body = `${t.what} ${t.how ?? ""} ${t.use ?? ""} ${t.caveats ?? ""} ${t.id}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (title.includes(term)) score += 3;
      else if (body.includes(term)) score += 1;
      else return { t, score: 0 };
    }
    return { t, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.t);
}

function PanelContent({ onClose }: { onClose: () => void }) {
  const help = useHelp();
  const [history, setHistory] = useState<string[]>([]);
  const explicit = help.panel?.topicId ?? null;
  const [current, setCurrent] = useState<string>(explicit ?? SCREEN_GUIDE[help.screen]);
  const [q, setQ] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== search.current) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    el.addEventListener("keydown", onKey);
    return () => el.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (explicit) setCurrent(explicit);
  }, [explicit]);
  useEffect(() => {
    if (!explicit && history.length === 0) setCurrent(SCREEN_GUIDE[help.screen]);
  }, [help.screen, explicit, history.length]);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const t = topic(current);
  const results = useMemo(() => searchTopics(q).slice(0, 12), [q]);
  const go = (id: string) => {
    setHistory((h) => [...h, current]);
    setCurrent(id);
    setQ("");
    heading.current?.focus();
  };

  return (
    <div ref={root} className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-4">
        {history.length > 0 && (
          <button
            type="button"
            aria-label="Back"
            className="flex h-8 w-8 items-center justify-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
            onClick={() => {
              const prev = history[history.length - 1];
              setHistory((h) => h.slice(0, -1));
              if (prev) setCurrent(prev);
            }}
          >
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        )}
        <span className="text-body font-semibold text-ink">Guide</span>
        <Link to={`/help#${current}`} onClick={onClose} className="ml-auto text-body-sm text-ink-2 hover:text-accent">
          All topics
        </Link>
        <button
          type="button"
          aria-label="Close guide"
          onClick={onClose}
          className="hidden h-8 w-8 items-center justify-center rounded-sm text-ink-2 hover:bg-surface-2 hover:text-ink md:flex"
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {t ? (
          <article>
            <h2 ref={heading} tabIndex={-1} className="text-h3 font-semibold text-ink outline-none">
              {t.title}
            </h2>
            <div className="mt-4">
              <HelpBody topic={t} full />
            </div>
            {t.related.length > 0 && (
              <div className="mt-6 border-t border-line pt-4">
                <h3 className="text-label font-medium text-ink-3">Related</h3>
                <ul className="mt-2 flex flex-col">
                  {t.related.map((r) => {
                    const rt = topic(r);
                    return rt ? (
                      <li key={r}>
                        <button
                          type="button"
                          onClick={() => go(r)}
                          className="group flex w-full items-center justify-between gap-2 rounded-sm py-1.5 text-left text-body-sm text-ink-2 hover:text-accent"
                        >
                          {rt.title}
                          <ArrowRight size={13} strokeWidth={1.5} className="opacity-0 group-hover:opacity-100" />
                        </button>
                      </li>
                    ) : null;
                  })}
                </ul>
              </div>
            )}
          </article>
        ) : (
          <p className="text-body text-ink-2">This topic does not exist.</p>
        )}
      </div>
      <div className="shrink-0 border-t border-line p-3">
        <label className="flex h-9 items-center gap-2 rounded-sm border border-line-strong bg-surface-2 px-2.5 focus-within:border-accent">
          <Search size={14} strokeWidth={1.5} className="text-ink-3" aria-hidden="true" />
          <input
            ref={search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search all topics"
            aria-label="Search help topics"
            className="min-w-0 flex-1 bg-transparent text-body-sm text-ink outline-none placeholder:text-ink-3"
          />
          <kbd className="rounded-xs border border-line px-1 font-mono text-micro text-ink-3">/</kbd>
        </label>
        {q && (
          <ul className="mt-2 max-h-56 overflow-y-auto" data-testid="help-search-results">
            {results.length === 0 && <li className="px-1 py-2 text-body-sm text-ink-3">No topic matches.</li>}
            {results.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => go(r.id)}
                  className="w-full rounded-sm px-2 py-1.5 text-left text-body-sm text-ink hover:bg-surface-2"
                >
                  {r.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Right drawer, 420 px (§4.1). Pushes the page at ≥ 1440 (the shell reserves the width), overlays below. */
export function HelpPanel() {
  const help = useHelp();
  const narrow = useMediaQuery("(max-width: 767px)");
  useEffect(() => {
    if (!help.panel || narrow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) help.closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [help, narrow]);
  if (!help.panel) return null;
  if (narrow) {
    return (
      <Sheet open onClose={help.closePanel} label="Guide" tall testId="help-panel">
        <PanelContent onClose={help.closePanel} />
      </Sheet>
    );
  }
  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label="Guide"
      data-testid="help-panel"
      className="lt-drawer fixed right-0 bottom-0 z-40 w-[420px] border-l border-line bg-surface-1 shadow-pop min-[1440px]:shadow-none"
      style={{ top: "calc(var(--lt-banner-h) + var(--lt-header-h))" }}
    >
      <PanelContent onClose={help.closePanel} />
    </aside>
  );
}
