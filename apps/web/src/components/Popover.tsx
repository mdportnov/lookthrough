import { type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Props = {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  width?: number;
  label: string;
  children: ReactNode;
  testId?: string;
  /** move focus into the popover on open (keyboard and click); hover-opened help keeps focus where it is */
  focusOnOpen?: boolean;
  /** align to the anchor's right edge instead of its left */
  align?: "start" | "end";
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  id?: string;
  labelledBy?: string;
};

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Floating panel anchored to a trigger: Tab cycles inside, Esc / outside click closes, focus returns to the trigger. */
export function Popover({
  open,
  anchor,
  onClose,
  width = 320,
  label,
  children,
  testId,
  focusOnOpen = true,
  align = "start",
  onPointerEnter,
  onPointerLeave,
  id,
  labelledBy,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const w = typeof window === "undefined" ? width : Math.min(width, window.innerWidth - 16);

  const place = useCallback(() => {
    const a = anchor.current;
    if (!a) return;
    const r = a.getBoundingClientRect();
    const h = ref.current?.offsetHeight ?? 240;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const above = r.bottom + 8 + h > vh && r.top - 8 - h > 0;
    const top = above ? r.top - 8 - h : r.bottom + 8;
    const start = align === "end" ? r.right - w : r.left;
    const left = Math.max(8, Math.min(start, vw - w - 8));
    setPos({ top, left, above });
  }, [anchor, w, align]);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const trigger = anchor.current;
    if (focusOnOpen) ref.current?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        trigger?.focus();
        return;
      }
      if (e.key === "Tab" && ref.current?.contains(document.activeElement)) {
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === ref.current)) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, onClose, anchor, place, focusOnOpen]);

  if (!open) return null;
  return createPortal(
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-modal="false"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      tabIndex={-1}
      data-testid={testId}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      style={{
        top: pos?.top ?? -9999,
        left: pos?.left ?? -9999,
        width: w,
        visibility: pos ? "visible" : "hidden",
        ["--lt-pop-from" as string]: pos?.above ? "4px" : "-4px",
      }}
      className="fixed z-[60] animate-pop-in rounded-md border border-line-strong bg-surface-3 text-ink shadow-pop outline-none"
    >
      {children}
    </div>,
    document.body,
  );
}
