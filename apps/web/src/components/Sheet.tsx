import { X } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/** Bottom sheet under 768 px: auto height (popover) or 92% (panel). Swipe down, scrim tap, ✕ or Esc dismisses. */
export function Sheet({
  open,
  onClose,
  label,
  children,
  tall = false,
  testId,
  returnFocus,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  tall?: boolean;
  testId?: string;
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const startY = useRef<number | null>(null);
  const dy = useRef(0);

  useEffect(() => {
    if (!open) return;
    const trigger = returnFocus?.current ?? (document.activeElement as HTMLElement | null);
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
      trigger?.focus?.();
    };
  }, [open, onClose, returnFocus]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 h-full w-full cursor-default bg-black/40"
        onClick={onClose}
      />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        data-testid={testId}
        className={`lt-sheet absolute inset-x-0 bottom-0 flex flex-col rounded-t-xl border-t border-line-strong bg-surface-1 pb-[env(safe-area-inset-bottom)] shadow-pop outline-none ${
          tall ? "h-[92dvh]" : "max-h-[60dvh]"
        }`}
        onTouchStart={(e) => {
          startY.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchMove={(e) => {
          if (startY.current === null || !ref.current) return;
          dy.current = Math.max(0, (e.touches[0]?.clientY ?? 0) - startY.current);
          if (ref.current.scrollTop <= 0) ref.current.style.transform = `translateY(${dy.current}px)`;
        }}
        onTouchEnd={() => {
          if (ref.current) ref.current.style.transform = "";
          if (dy.current > 80) onClose();
          startY.current = null;
          dy.current = 0;
        }}
      >
        <div className="flex shrink-0 items-center justify-between px-4 pt-2">
          <span className="mx-auto h-1 w-10 rounded-full bg-line-strong" aria-hidden="true" />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink"
        >
          <X size={18} strokeWidth={1.5} aria-hidden="true" />
        </button>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
