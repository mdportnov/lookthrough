export function MapLegend({ stress }: { stress?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line px-4 py-2.5 text-label text-ink-3 xl:px-6">
      <span className="inline-flex items-center gap-2">
        <svg width="28" height="10" aria-hidden="true">
          <path d="M0 5C14 5 14 5 28 5" stroke="var(--lt-text-3)" strokeWidth="8" opacity="0.5" />
        </svg>
        ribbon width = portfolio dollars
      </span>
      <span className="inline-flex items-center gap-2">
        <svg width="18" height="10" aria-hidden="true">
          <rect width="18" height="10" rx="2" fill="var(--lt-text-3)" opacity="0.35" />
          <path d="M0 10 10 0M5 10 15 0M10 10 20 0" stroke="var(--lt-text)" strokeOpacity="0.4" />
        </svg>
        hatched = estimate
      </span>
      <span className="inline-flex items-center gap-2">
        <svg width="22" height="10" aria-hidden="true">
          <path d="M1 9C1 1 21 1 21 9" fill="none" stroke="var(--lt-text-3)" strokeDasharray="3 3" />
        </svg>
        dashed arc = backing outside the layout (↺ loop)
      </span>
      <span className="inline-flex items-center gap-2">
        <span className="hatch-loss inline-block h-2.5 w-2.5 rounded-xs" aria-hidden="true" />
        unknown backing
      </span>
      {stress && (
        <span className="inline-flex items-center gap-2">
          <span className="inline-block h-1.5 w-5 rounded-full bg-loss-4" aria-hidden="true" />
          dollars lost, travelling towards the wallet
        </span>
      )}
    </div>
  );
}
