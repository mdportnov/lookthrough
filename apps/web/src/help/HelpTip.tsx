import { ArrowRight, CircleHelp } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Popover } from "../components/Popover.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { useMediaQuery } from "../lib/theme.ts";
import { HelpBody } from "./HelpBody.tsx";
import { useHelp } from "./HelpContext.tsx";
import { topic } from "./topics.ts";

type Props = {
  id: string;
  /** opens the receipt of the figure the tip sits next to */
  onSource?: () => void;
  className?: string;
  testId?: string;
};

const HOVER_OPEN = 350;
const HOVER_CLOSE = 200;

/** The "?" affordance (§4.1): click / Enter / Space pins it; hover peeks on fine pointers; bottom sheet under 768 px. */
export function HelpTip({ id, onSource, className = "", testId }: Props) {
  const t = topic(id);
  const help = useHelp();
  const key = useId();
  const popId = useId();
  const titleId = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const [pinned, setPinned] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const narrow = useMediaQuery("(max-width: 767px)");
  const fine = useMediaQuery("(hover: hover) and (pointer: fine)");
  const open = help.activeTip === key;

  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const close = useCallback(() => {
    clear();
    setPinned(false);
    help.setActiveTip(null);
  }, [help, clear]);
  useEffect(() => () => clear(), [clear]);
  useEffect(() => {
    if (!open) setPinned(false);
  }, [open]);

  if (!t) {
    if (import.meta.env.DEV) console.warn(`HelpTip: unknown topic ${id}`);
    return null;
  }

  const body = (
    <div className="flex flex-col">
      <div className="px-4 pt-3.5 pb-3">
        <h3 id={titleId} className="text-body font-semibold text-ink">
          {t.title}
        </h3>
        <div className="mt-2.5">
          <HelpBody topic={t} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-2.5">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-body-sm font-medium text-accent hover:underline"
          onClick={() => help.openPanel(id, ref.current)}
          data-testid="help-open-guide"
        >
          Open in guide <ArrowRight size={13} strokeWidth={1.75} aria-hidden="true" />
        </button>
        {onSource && (
          <button
            type="button"
            className="text-body-sm text-ink-2 hover:text-ink"
            onClick={() => {
              close();
              onSource();
            }}
          >
            See this number's source
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={`Help: ${t.title}`}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        data-testid={testId ?? `help-${id}`}
        data-help-id={id}
        className={`group/help relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full align-[-3px] text-ink-3 transition-colors duration-75 outline-none hover:text-accent focus-visible:text-accent focus-visible:ring-2 focus-visible:ring-accent aria-expanded:text-accent before:absolute before:-inset-1 before:content-[''] pointer-coarse:before:-inset-3.5 ${className}`}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          clear();
          if (open && pinned) {
            close();
            return;
          }
          setByKeyboard(e.detail === 0);
          setPinned(true);
          help.setActiveTip(key);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        onPointerEnter={() => {
          if (!fine || narrow || pinned) return;
          clear();
          timer.current = setTimeout(
            () => {
              setByKeyboard(false);
              help.setActiveTip(key);
            },
            open ? 0 : HOVER_OPEN,
          );
        }}
        onPointerLeave={() => {
          if (!fine || narrow || pinned) return;
          clear();
          timer.current = setTimeout(
            () => {
              if (help.activeTip === key || open) help.setActiveTip(null);
            },
            open ? HOVER_CLOSE : 0,
          );
        }}
      >
        <CircleHelp size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
      {narrow ? (
        <Sheet open={open} onClose={close} label={t.title} testId="help-popover" returnFocus={ref}>
          <div id={popId}>{body}</div>
        </Sheet>
      ) : (
        <Popover
          open={open}
          anchor={ref}
          onClose={close}
          width={340}
          label={t.title}
          labelledBy={titleId}
          id={popId}
          testId="help-popover"
          focusOnOpen={pinned && byKeyboard}
          onPointerEnter={() => {
            if (!pinned) clear();
          }}
          onPointerLeave={() => {
            if (pinned) return;
            clear();
            timer.current = setTimeout(close, HOVER_CLOSE);
          }}
        >
          {body}
        </Popover>
      )}
    </>
  );
}

/** Label + "?" with the fixed 6 px gap; never after a number. */
export function Labelled({
  children,
  help,
  className = "",
}: {
  children: React.ReactNode;
  help: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}>
      <span>{children}</span>
      <HelpTip id={help} />
    </span>
  );
}
