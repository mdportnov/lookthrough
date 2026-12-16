import type { ReactNode } from "react";

export type SegmentOption<T extends string> = { value: T; label: ReactNode; testId?: string; title?: string };

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
  fill = false,
}: {
  value: T;
  options: SegmentOption<T>[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
  /** stretch to the container: equal columns, labels never overflow it */
  fill?: boolean;
}) {
  return (
    <fieldset
      aria-label={label}
      className={`${fill ? "grid w-full auto-cols-fr grid-flow-col" : "inline-flex"} min-w-0 rounded-sm border border-line bg-surface-1 p-0.5`}
      onKeyDown={(e) => {
        const i = options.findIndex((o) => o.value === value);
        let next = -1;
        if (e.key === "ArrowRight") next = (i + 1) % options.length;
        if (e.key === "ArrowLeft") next = (i - 1 + options.length) % options.length;
        const opt = next >= 0 ? options[next] : undefined;
        if (opt) {
          e.preventDefault();
          onChange(opt.value);
          const el = e.currentTarget.querySelectorAll<HTMLButtonElement>("button")[next];
          el?.focus();
        }
      }}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        const anyOn = options.some((x) => x.value === value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            tabIndex={on || (!anyOn && i === 0) ? 0 : -1}
            data-testid={o.testId}
            title={o.title}
            aria-label={o.title}
            onClick={() => onChange(o.value)}
            className={`min-w-0 truncate rounded-xs font-medium whitespace-nowrap transition-colors duration-75 ${
              size === "sm" ? "px-2 py-0.5 text-label" : "px-2.5 py-1 text-body-sm"
            } ${on ? "bg-surface-3 text-ink shadow-[inset_0_0_0_1px_var(--lt-line-strong)]" : "text-ink-2 hover:text-ink"}`}
          >
            {o.label}
          </button>
        );
      })}
    </fieldset>
  );
}
