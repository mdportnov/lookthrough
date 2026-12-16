import type { Flag } from "@lookthrough/schema";

export type Severity = 0 | 1 | 2 | 3 | 4;

const SEV_TEXT: Record<Severity, string> = {
  0: "text-sev-0",
  1: "text-sev-1",
  2: "text-sev-2",
  3: "text-sev-3",
  4: "text-sev-4",
};
const SEV_BG: Record<Severity, string> = {
  0: "bg-sev-0/12",
  1: "bg-sev-1/12",
  2: "bg-sev-2/12",
  3: "bg-sev-3/12",
  4: "bg-sev-4/12",
};

export type FlagLike = Flag | "opaque" | "unmapped";

export const FLAG_HELP: Record<FlagLike, string> = {
  loop: "flag-loop",
  "unknown-backing": "flag-unknown-backing",
  "stale-registry": "flag-stale-registry",
  "fixed-oracle": "flag-fixed-oracle",
  "nav-oracle": "flag-nav-oracle",
  paused: "flag-paused",
  frozen: "flag-paused",
  "pending-change": "flag-pending-change",
  "source-error": "flag-source-error",
  "pooled-estimate": "pooled-group",
  opaque: "flag-unknown-backing",
  unmapped: "flag-unmapped",
};

export const FLAG_META: Record<FlagLike, { sev: Severity; label: string; hint: string }> = {
  loop: { sev: 3, label: "loop", hint: "Part of a backing loop: the asset is, through others, backed by itself." },
  "unknown-backing": {
    sev: 1,
    label: "unknown backing",
    hint: "No registry record: what backs this asset is unknown.",
  },
  "stale-registry": {
    sev: 2,
    label: "stale registry",
    hint: "The registry record was reviewed more than 90 days ago.",
  },
  "fixed-oracle": {
    sev: 3,
    label: "fixed oracle",
    hint: "Priced by a fixed oracle: a depeg triggers no liquidations.",
  },
  "nav-oracle": { sev: 1, label: "NAV oracle", hint: "Priced by a NAV oracle that does not follow the market price." },
  paused: { sev: 4, label: "paused", hint: "The reserve or vault is paused." },
  frozen: { sev: 2, label: "frozen", hint: "The reserve is frozen." },
  "pending-change": { sev: 2, label: "pending change", hint: "A curator change is queued behind a timelock." },
  "source-error": { sev: 2, label: "source error", hint: "A data source failed for this item." },
  "pooled-estimate": { sev: 0, label: "pro-rata estimate", hint: "Shared pool: figures are a pro-rata estimate." },
  opaque: { sev: 1, label: "off-chain backing", hint: "Backing is off-chain or unknown." },
  unmapped: { sev: 1, label: "not mapped", hint: "Vault internals are not read." },
};

export const SEV_NAME: Record<Severity, string> = { 0: "info", 1: "note", 2: "watch", 3: "high", 4: "critical" };

export function SeverityGlyph({ sev, size = 10, tone }: { sev: Severity; size?: number; tone?: "coverage" }) {
  const s = size;
  const cls = tone === "coverage" ? (sev === 0 ? "text-ink-3" : "text-info") : SEV_TEXT[sev];
  const common = { width: s, height: s, viewBox: "0 0 10 10", "aria-hidden": true as const, className: cls };
  if (sev === 0)
    return (
      <svg {...common} aria-hidden="true">
        <circle cx="5" cy="5" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  if (sev === 1)
    return (
      <svg {...common} aria-hidden="true">
        <circle cx="5" cy="5" r="3.4" fill="currentColor" />
      </svg>
    );
  if (sev === 2)
    return (
      <svg {...common} aria-hidden="true">
        <path d="M5 1.2 9 8.6H1z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  if (sev === 3)
    return (
      <svg {...common} aria-hidden="true">
        <path d="M5 1 9.2 8.8H.8z" fill="currentColor" />
      </svg>
    );
  return (
    <svg {...common} aria-hidden="true">
      <path d="M3.3 .8h3.4l2.5 2.5v3.4L6.7 9.2H3.3L.8 6.7V3.3z" fill="currentColor" />
    </svg>
  );
}

export function SeverityBadge({ sev, children, title }: { sev: Severity; children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-label font-medium whitespace-nowrap ${SEV_TEXT[sev]} ${SEV_BG[sev]}`}
    >
      <SeverityGlyph sev={sev} />
      {children}
    </span>
  );
}

export function FlagBadge({ flag }: { flag: FlagLike }) {
  const meta = FLAG_META[flag];
  return (
    <SeverityBadge sev={meta.sev} title={meta.hint}>
      <span data-flag={flag}>{meta.label}</span>
    </SeverityBadge>
  );
}

export function worstSeverity(flags: readonly FlagLike[]): Severity | null {
  let worst: Severity | null = null;
  for (const f of flags) {
    const s = FLAG_META[f].sev;
    if (worst === null || s > worst) worst = s;
  }
  return worst;
}
