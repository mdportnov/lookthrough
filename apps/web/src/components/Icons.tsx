type P = { className?: string };
const base = {
  width: 18,
  height: 18,
  viewBox: "0 0 18 18",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

export function LensGlyph({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="8.5" cy="11" r="6" fill="none" stroke="var(--lt-accent)" strokeWidth="1.8" />
      <circle cx="13.5" cy="11" r="6" fill="none" stroke="var(--lt-accent)" strokeOpacity="0.5" strokeWidth="1.8" />
      <path d="M11 6.6a6 6 0 0 1 0 8.8 6 6 0 0 1 0-8.8z" fill="var(--lt-accent)" fillOpacity="0.35" />
    </svg>
  );
}

export function IconOverview({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" className={className}>
      <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1" />
      <rect x="10" y="2.5" width="5.5" height="8" rx="1" />
      <rect x="2.5" y="10" width="5.5" height="5.5" rx="1" />
      <rect x="10" y="12.5" width="5.5" height="3" rx="1" />
    </svg>
  );
}

export function IconMap({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" className={className}>
      <path d="M2.5 4.5c4 0 4.5 4.5 8 4.5h5" />
      <path d="M2.5 13.5c4 0 4.5-4.5 8-4.5" />
      <path d="M10.5 9c2 0 2.5-4.5 5-4.5" />
      <circle cx="2.5" cy="9" r="0.8" fill="currentColor" />
    </svg>
  );
}

export function IconStress({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" className={className}>
      <path d="M2 9h3l2-5 3.5 10L13 7l1 2h2" />
    </svg>
  );
}

export function IconPosition({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" className={className}>
      <path d="M3.5 15.5V9.5M7.2 15.5V6M10.8 15.5V8M14.5 15.5V3" />
    </svg>
  );
}

export function IconSun({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" width={14} height={14} className={className}>
      <circle cx="9" cy="9" r="3.2" />
      <path d="M9 1.8v1.6M9 14.6v1.6M1.8 9h1.6M14.6 9h1.6M3.9 3.9 5 5M13 13l1.1 1.1M3.9 14.1 5 13M13 5l1.1-1.1" />
    </svg>
  );
}

export function IconMoon({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" width={14} height={14} className={className}>
      <path d="M14.8 11.2A6.2 6.2 0 0 1 6.8 3.2a6.2 6.2 0 1 0 8 8z" />
    </svg>
  );
}

export function IconClose({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" width={16} height={16} className={className}>
      <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
    </svg>
  );
}

export function IconExternal({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" width={12} height={12} className={className}>
      <path d="M7 3H3.5v11.5H15V11M10.5 3H15v4.5M15 3 8.5 9.5" />
    </svg>
  );
}

export function IconReplay({ className }: P) {
  return (
    <svg {...base} aria-hidden="true" width={14} height={14} className={className}>
      <path d="M3 9a6 6 0 1 0 1.8-4.3M3 3v3.2h3.2" />
    </svg>
  );
}
