import type { Confidence, Fact, FactId, FactUnit, IsoTime, Num } from "@lookthrough/schema";

const RANK: Record<Confidence, number> = { exact: 0, estimate: 1, bound: 2, unknown: 3 };

/** Round to 12 significant digits: stable output across platforms, no float noise in fixtures. */
export function round12(x: number): number {
  if (!Number.isFinite(x) || x === 0) return x === 0 ? 0 : x;
  return Number(x.toPrecision(12));
}

export function worst(a: Confidence, b: Confidence): Confidence {
  return RANK[a] >= RANK[b] ? a : b;
}

export type DeriveOptions = {
  /** true → at least `estimate` (pooled pro-rata dollars flow into this number) */
  estimate?: boolean;
  /** explicit confidence, overrides propagation */
  confidence?: Confidence;
};

/**
 * Fact registry of one snapshot. Derived numbers get `kind: "derived"` with their formula and inputs,
 * or `kind: "fixture"` with `derived: <formula>` when the snapshot is synthetic (C-10).
 */
export class FactStore {
  readonly facts: Record<FactId, Fact>;
  readonly asOf: IsoTime;
  readonly synthetic: boolean;

  constructor(asOf: IsoTime, synthetic: boolean, initial: Record<FactId, Fact> = {}) {
    this.asOf = asOf;
    this.synthetic = synthetic;
    this.facts = { ...initial };
  }

  confidenceOf(id: FactId | null | undefined): Confidence {
    if (!id) return "exact";
    return this.facts[id]?.confidence ?? "exact";
  }

  derive(
    id: FactId,
    value: number | null,
    unit: FactUnit,
    formula: string,
    inputs: FactId[],
    opts: DeriveOptions = {},
  ): Num {
    const v = value === null || !Number.isFinite(value) ? null : round12(value);
    let confidence: Confidence = opts.estimate ? "estimate" : "exact";
    for (const input of inputs) confidence = worst(confidence, this.confidenceOf(input));
    if (opts.confidence) confidence = opts.confidence;
    if (v === null) confidence = "unknown";
    this.facts[id] = {
      id,
      value: v,
      unit,
      asOf: this.asOf,
      confidence,
      source: this.synthetic
        ? { kind: "fixture", note: `derived: ${formula}` }
        : { kind: "derived", formula, inputs: [...new Set(inputs)] },
    };
    return { v, f: id };
  }

  /** A fact copied from the registry (backing shares). */
  registry(id: FactId, value: number, file: string, key: string, reviewedAt: string): Num {
    const v = round12(value);
    this.facts[id] = {
      id,
      value: v,
      unit: "ratio",
      asOf: this.asOf,
      confidence: "exact",
      source: this.synthetic
        ? { kind: "fixture", note: "registry backing share" }
        : { kind: "registry", file, key, reviewedAt },
    };
    return { v, f: id };
  }

  sorted(): Record<FactId, Fact> {
    const out: Record<FactId, Fact> = {};
    for (const key of Object.keys(this.facts).sort()) {
      const fact = this.facts[key];
      if (fact) out[key] = fact;
    }
    return out;
  }
}
