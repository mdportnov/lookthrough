import { AlertTriangle, Info } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router";
import { HelpTip } from "../help/HelpTip.tsx";

/** Page title with the one-line answer under it (§3 shared rules). */
export function PageHeader({
  title,
  help,
  answer,
  back,
  actions,
}: {
  title: ReactNode;
  help?: string;
  answer?: ReactNode;
  back?: { to: string; label: string };
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {back && (
          <Link to={back.to} className="mb-3 inline-flex items-center gap-1 text-body-sm text-ink-2 hover:text-accent">
            <span aria-hidden="true">←</span> {back.label}
          </Link>
        )}
        <div className="flex items-center gap-2">
          <h1 className="text-h1 font-semibold text-balance text-ink">{title}</h1>
          {help && <HelpTip id={help} />}
        </div>
        {answer && <p className="mt-2 max-w-[70ch] text-body text-pretty text-ink-2">{answer}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  help,
  aside,
  children,
  className = "",
  bodyClassName = "",
  testId,
  id,
  flush = false,
  as: As = "section",
}: {
  title?: ReactNode;
  help?: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  testId?: string;
  id?: string;
  /** body without padding (tables run edge to edge inside the panel) */
  flush?: boolean;
  as?: "section" | "div" | "article";
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <As className={`panel flex flex-col ${className}`} data-testid={testId} aria-labelledby={headingId} id={id}>
      {title !== undefined && (
        <div className="flex min-h-12 items-center justify-between gap-3 px-4 pt-4 md:px-5 xl:px-6 xl:pt-5">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 id={headingId} className="text-h3 font-semibold text-ink">
              {title}
            </h2>
            {help && <HelpTip id={help} />}
          </div>
          {aside && <div className="flex shrink-0 items-center gap-2 text-body-sm text-ink-2">{aside}</div>}
        </div>
      )}
      <div
        className={`${flush ? "pt-3" : "px-4 pt-3 pb-4 md:px-5 md:pb-5 xl:px-6 xl:pb-6"} min-w-0 flex-1 ${bodyClassName}`}
      >
        {children}
      </div>
    </As>
  );
}

type Variant = "primary" | "secondary" | "ghost";

const VARIANT: Record<Variant, string> = {
  primary:
    "bg-accent text-on-accent hover:bg-[color-mix(in_oklab,var(--lt-accent)_88%,var(--lt-text))] disabled:bg-surface-2 disabled:text-ink-3",
  secondary: "border border-line-strong bg-surface-1 text-ink hover:bg-surface-2 disabled:text-ink-3",
  ghost: "text-ink-2 hover:bg-surface-2 hover:text-ink disabled:text-ink-3",
};

export function Button({
  variant = "secondary",
  size = "md",
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  const sz =
    size === "sm" ? "h-8 px-2.5 text-body-sm" : size === "lg" ? "h-11 px-5 text-body" : "h-9 px-3.5 text-body-sm";
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-sm font-medium whitespace-nowrap transition-colors duration-75 disabled:cursor-not-allowed ${sz} ${VARIANT[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton ${className}`} aria-hidden="true" />;
}

/** One-line notice inside a panel: amber for data gaps, neutral for information. Never a global red banner. */
export function Notice({
  tone = "warn",
  children,
  testId,
  className = "",
}: {
  tone?: "warn" | "info" | "loss";
  children: ReactNode;
  testId?: string;
  className?: string;
}) {
  const Icon = tone === "info" ? Info : AlertTriangle;
  const color =
    tone === "warn" ? "text-warn bg-warn/10" : tone === "loss" ? "text-loss bg-loss/10" : "text-ink-2 bg-surface-2";
  return (
    <div
      className={`flex items-start gap-2 rounded-sm px-3 py-2 text-body-sm ${color} ${className}`}
      data-testid={testId}
      role="note"
    >
      <Icon size={14} strokeWidth={1.75} className="mt-[3px] shrink-0" aria-hidden="true" />
      <div className="min-w-0 text-pretty [&_a]:underline">{children}</div>
    </div>
  );
}

export function Chip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "warn" | "accent" }) {
  const c =
    tone === "warn"
      ? "bg-warn/12 text-warn"
      : tone === "accent"
        ? "bg-accent/12 text-accent"
        : "bg-surface-2 text-ink-2";
  return (
    <span className={`inline-flex h-5 items-center rounded-full px-2 text-label font-medium whitespace-nowrap ${c}`}>
      {children}
    </span>
  );
}

/** A share bar: track + fill, never thinner than 2 px when non-zero. */
export function ShareBar({
  share,
  width = 48,
  tone = "accent",
  hatchTo,
}: {
  share: number | null;
  width?: number;
  tone?: "accent" | "ink" | "ok" | "warn" | "loss";
  /** optional upper end drawn hatched (stress high) */
  hatchTo?: number | null;
}) {
  const s = Math.max(0, Math.min(1, share ?? 0));
  const h = hatchTo != null ? Math.max(s, Math.min(1, hatchTo)) : null;
  const color = {
    accent: "var(--lt-accent)",
    ink: "var(--lt-text-2)",
    ok: "var(--lt-ok)",
    warn: "var(--lt-warn)",
    loss: "var(--lt-loss)",
  }[tone];
  return (
    <span
      className="relative inline-block h-1.5 shrink-0 overflow-hidden rounded-full bg-surface-2 align-middle"
      style={{ width }}
      aria-hidden="true"
    >
      {h !== null && h > s && (
        <span
          className="absolute inset-y-0 left-0"
          style={{
            width: `${h * 100}%`,
            backgroundImage: `repeating-linear-gradient(45deg, ${color} 0 1px, transparent 1px 3px)`,
            opacity: 0.7,
          }}
        />
      )}
      {s > 0 && (
        <span
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `max(2px, ${s * 100}%)`, background: color }}
        />
      )}
    </span>
  );
}
