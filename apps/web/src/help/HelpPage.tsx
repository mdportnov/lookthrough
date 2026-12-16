import { Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { HelpBody, RichText } from "./HelpBody.tsx";
import { searchTopics } from "./HelpPanel.tsx";
import { GLOSSARY, type HelpSection, type HelpTopic, TOPIC_LIST, topic } from "./topics.ts";

const SECTIONS: { id: HelpSection; title: string }[] = [
  { id: "guide", title: "How to read each screen" },
  { id: "metric", title: "Metrics" },
  { id: "signal", title: "Signals and flags" },
  { id: "stress", title: "Stress scenarios and rules" },
];

function Anchor({ to, className, children }: { to: string; className?: string; children: React.ReactNode }) {
  return (
    <a
      href={`#${to}`}
      className={className}
      onClick={(e) => {
        e.preventDefault();
        document.getElementById(to)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
    >
      {children}
    </a>
  );
}

function TopicBlock({ t }: { t: HelpTopic }) {
  return (
    <article id={t.id} className="scroll-mt-32 border-t border-line py-6 first:border-t-0" data-testid="help-topic">
      <h3 className="text-h3 font-semibold text-ink">
        <Anchor to={t.id} className="hover:text-accent">
          {t.title}
        </Anchor>
      </h3>
      <div className="mt-3 max-w-[68ch]">
        <HelpBody topic={t} full />
      </div>
      {t.related.length > 0 && (
        <p className="mt-3 text-body-sm text-ink-3">
          Related:{" "}
          {t.related
            .map((r) => topic(r))
            .filter((r): r is HelpTopic => !!r)
            .map((r, i) => (
              <span key={r.id}>
                {i > 0 && " · "}
                <Anchor to={r.id} className="text-ink-2 hover:text-accent">
                  {r.title}
                </Anchor>
              </span>
            ))}
        </p>
      )}
    </article>
  );
}

export function HelpPage() {
  const [q, setQ] = useState("");
  const { hash } = useLocation();
  const matches = useMemo(() => (q.trim() ? new Set(searchTopics(q).map((t) => t.id)) : null), [q]);
  const glossary = useMemo(() => {
    const list = [...GLOSSARY].sort((a, b) => a.term.localeCompare(b.term));
    if (!q.trim()) return list;
    const s = q.toLowerCase();
    return list.filter((g) => g.term.toLowerCase().includes(s) || g.definition.toLowerCase().includes(s));
  }, [q]);
  useEffect(() => {
    const id = decodeURIComponent((hash || window.location.hash.split("#")[2] || "").replace(/^#/, ""));
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }));
  }, [hash]);
  return (
    <div className="grid gap-8 xl:grid-cols-[200px_minmax(0,1fr)]">
      <nav className="hidden xl:block" aria-label="Help sections">
        <ul className="sticky top-[calc(var(--lt-banner-h)+var(--lt-header-h)+32px)] flex flex-col gap-1 text-body-sm">
          {[...SECTIONS, { id: "glossary", title: "Glossary A–Z" }].map((s) => (
            <li key={s.id}>
              <Anchor
                to={`section-${s.id}`}
                className="block rounded-sm px-2 py-1 text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                {s.title}
              </Anchor>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 max-w-[860px]">
        <h1 className="text-h1 font-semibold text-ink">Guide</h1>
        <p className="mt-2 text-body text-ink-2">
          What each number means, how it is computed and how to use it. Every "?" in the app opens one of these topics.
        </p>
        <div className="sticky top-[calc(var(--lt-banner-h)+var(--lt-header-h))] z-10 -mx-1 mt-5 bg-canvas px-1 py-3">
          <label className="flex h-10 items-center gap-2 rounded-sm border border-line-strong bg-surface-1 px-3 focus-within:border-accent">
            <Search size={15} strokeWidth={1.5} className="text-ink-3" aria-hidden="true" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search topics and glossary"
              aria-label="Search help"
              className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-3"
              data-testid="help-page-search"
            />
          </label>
        </div>
        {SECTIONS.map((s) => {
          const list = TOPIC_LIST.filter((t) => t.section === s.id && (!matches || matches.has(t.id)));
          if (list.length === 0) return null;
          return (
            <section key={s.id} id={`section-${s.id}`} className="mt-8 scroll-mt-32">
              <h2 className="text-h2 font-semibold text-ink">{s.title}</h2>
              <div className="panel mt-3 px-5 md:px-6">
                {list.map((t) => (
                  <TopicBlock key={t.id} t={t} />
                ))}
              </div>
            </section>
          );
        })}
        {glossary.length > 0 && (
          <section id="section-glossary" className="mt-8 scroll-mt-32">
            <h2 className="text-h2 font-semibold text-ink">Glossary A–Z</h2>
            <dl className="panel mt-3 px-5 md:px-6">
              {glossary.map((g) => (
                <div
                  key={g.term}
                  id={`term-${g.term.toLowerCase().replace(/\W+/g, "-")}`}
                  className="grid gap-1 border-t border-line py-3 first:border-t-0 md:grid-cols-[200px_minmax(0,1fr)] md:gap-6"
                >
                  <dt className="text-body font-medium text-ink">
                    {g.topicId ? (
                      <Anchor to={g.topicId} className="hover:text-accent">
                        {g.term}
                      </Anchor>
                    ) : (
                      g.term
                    )}
                  </dt>
                  <dd className="text-body text-ink-2">
                    <RichText text={g.definition} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {matches && matches.size === 0 && glossary.length === 0 && (
          <p className="mt-8 text-body text-ink-2">Nothing matches "{q}".</p>
        )}
      </div>
    </div>
  );
}
