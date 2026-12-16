import type { StressResult, TraceStep } from "@lookthrough/schema";
import type { InlineProvenance } from "../components/Figure.tsx";
import { formatNumber } from "../lib/format.ts";

export const RULE_LABELS: Record<TraceStep["rule"], string> = {
  shock_origin: "Shock origin",
  backing_passthrough: "Backing pass-through",
  market_bad_debt: "Market bad debt",
  market_drain_bound: "Market drain bound",
  vault_socialization: "Vault socialization",
  direct_revaluation: "Direct revaluation",
  venue_failure: "Venue failure",
  position_loss: "Position loss",
};

function inputsText(inputs: Record<string, number>) {
  const entries = Object.entries(inputs);
  if (entries.length === 0) return <span className="text-ink-3">none</span>;
  return (
    <span className="font-mono">
      {entries.map(([k, v]) => (
        <span key={k} className="mr-2 inline-block whitespace-nowrap">
          {k} = {formatNumber(v)}
        </span>
      ))}
    </span>
  );
}

export function traceProvenance(step: TraceStep): InlineProvenance {
  return {
    kind: "stress trace",
    title: `${RULE_LABELS[step.rule]} at wave step ${step.step}`,
    rows: [
      [
        "Formula",
        <span key="v" className="font-mono">
          {step.formula}
        </span>,
      ],
      ["Inputs", inputsText(step.inputs)],
      [
        "Via edge",
        <span key="v" className="font-mono break-all text-ink-2">
          {step.viaEdgeId ?? "origin"}
        </span>,
      ],
    ],
    note: "Scenario output of the stress engine, not a forecast.",
  };
}

export function stressProvenance(
  result: StressResult & { approximate?: boolean; basedOnPreset?: string },
  what: string,
): InlineProvenance {
  return {
    kind: "stress",
    title: what,
    confidence: result.approximate ? "estimate" : "exact",
    rows: [
      [
        "Snapshot",
        <span key="v" className="font-mono">
          {result.snapshotId}
        </span>,
      ],
      [
        "Assumptions",
        <span key="v" className="font-mono">
          η = {result.assumptions.liquidationEfficiency}, {result.assumptions.ltvProfile}
        </span>,
      ],
      [
        "Trace steps",
        <span key="v" className="font-mono">
          {result.trace.length}
        </span>,
      ],
      ...(result.basedOnPreset
        ? ([
            [
              "Preset",
              <span key="v" className="font-mono">
                {result.basedOnPreset}
              </span>,
            ],
          ] as [string, React.ReactNode][])
        : []),
    ],
    note: result.approximate
      ? "Approximate: the fixture source returned the nearest preset result for this request."
      : "Scenario output of the stress engine, not a forecast.",
  };
}
