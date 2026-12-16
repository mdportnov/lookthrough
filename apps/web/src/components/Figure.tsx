import type { Confidence, Fact, Num } from "@lookthrough/schema";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { HelpFooterLink } from "../help/HelpLinks.tsx";
import { EM_DASH, type FigureFormat, formatValue } from "../lib/format.ts";
import { useOptionalSnapshotIndex } from "../lib/snapshot-index.ts";
import { Popover } from "./Popover.tsx";
import { FactDetails, InlineDetails } from "./ProvenanceDetails.tsx";

/** Provenance for numbers that are not snapshot facts (stress results): what produced them. */
export type InlineProvenance = {
  kind: string;
  title: string;
  confidence?: Confidence;
  rows: [string, ReactNode][];
  note?: string;
};

type BaseProps = {
  format?: FigureFormat;
  className?: string;
  /** shown instead of the formatted value (the popover still shows the value) */
  children?: ReactNode;
  /** reason shown when the value is null */
  nullReason?: string;
  /** accessible context, e.g. "Total value" */
  label?: string;
  testId?: string;
  /** prefix such as "−" for losses */
  sign?: string;
  /** shown confidence when it is known better than the fact's own (see lib/confidence.ts) */
  confidence?: Confidence;
  /** -1 keeps the figure out of the tab order (when its container is the keyboard stop, e.g. a map node) */
  tabIndex?: number;
  /** headline figures are never marked; the qualifying sentence sits on the next line */
  plain?: boolean;
  /** help topic linked from the receipt ("What does this mean?") */
  helpId?: string;
};

type FactProps = BaseProps & { num: Num | null | undefined; value?: never; provenance?: never };
type InlineProps = BaseProps & { value: number | null; provenance: InlineProvenance; num?: never };

export type FigureProps = FactProps | InlineProps;

/** Every number on screen goes through Figure: it formats, encodes confidence and opens its provenance. */
export function Figure(props: FigureProps) {
  const index = useOptionalSnapshotIndex();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const popId = useId();
  const close = useCallback(() => setOpen(false), []);
  const format = props.format ?? "number";

  let value: number | null;
  let fact: Fact | undefined;
  let confidence: Confidence;
  if (props.provenance) {
    value = props.value;
    confidence = props.provenance.confidence ?? "exact";
  } else {
    const num = props.num;
    value = num?.v ?? null;
    fact = num ? index?.fact(num.f) : undefined;
    confidence = props.confidence ?? fact?.confidence ?? "unknown";
  }

  const isNull = value === null || Number.isNaN(value);
  const text = isNull ? EM_DASH : `${props.sign ?? ""}${formatValue(value as number, format)}`;
  const shownConfidence: Confidence = isNull ? "unknown" : props.plain ? "exact" : confidence;
  const nullReason =
    props.nullReason ??
    (props.num === null || props.num === undefined
      ? "Not reported for this item."
      : "The source returned no value for this figure.");

  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`lt-figure tnum ${props.className ?? ""}`}
        data-confidence={shownConfidence}
        data-null={isNull ? "true" : undefined}
        data-testid={props.testId}
        tabIndex={props.tabIndex}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popId : undefined}
        aria-label={
          props.label ? `${props.label}: ${shownConfidence === "bound" ? "up to " : ""}${text}. Show source` : undefined
        }
        title={isNull ? nullReason : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {shownConfidence === "bound" && !props.children && <span className="mr-1 font-normal text-ink-2">up to</span>}
        {props.children ?? text}
      </button>
      {open && (
        <Popover open={open} anchor={ref} onClose={close} label="Source of this figure" testId="provenance-popover">
          <div id={popId}>
            {props.provenance ? (
              <InlineDetails provenance={props.provenance} valueText={text} isNull={isNull} nullReason={nullReason} />
            ) : (
              <FactDetails
                fact={fact}
                factId={props.num?.f ?? null}
                valueText={text}
                isNull={isNull}
                nullReason={nullReason}
                confidence={confidence}
              />
            )}
            {props.helpId && <HelpFooterLink id={props.helpId} onOpen={close} />}
          </div>
        </Popover>
      )}
    </>
  );
}
