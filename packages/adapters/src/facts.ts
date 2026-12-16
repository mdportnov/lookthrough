import { FactStore, round12 } from "@lookthrough/core";
import type { ChainId, Confidence, Fact, FactId, FactUnit, IsoTime, Num } from "@lookthrough/schema";

export type RpcRef = { chainId: ChainId; block: number; to: string; fn: string; selector: string; args?: string[] };

/** Facts emitted by adapters: raw reads carry rpc/http provenance, combinations are `derived`. */
export class FactBook {
  readonly store: FactStore;

  constructor(asOf: IsoTime) {
    this.store = new FactStore(asOf, false);
  }

  get facts(): Record<FactId, Fact> {
    return this.store.facts;
  }

  private put(
    id: FactId,
    value: number | string | boolean | null,
    unit: FactUnit,
    confidence: Confidence,
    source: Fact["source"],
  ): Num {
    const v = typeof value === "number" ? (Number.isFinite(value) ? round12(value) : null) : null;
    this.store.facts[id] = {
      id,
      value: typeof value === "number" ? v : value,
      unit,
      asOf: this.store.asOf,
      confidence: value === null ? "unknown" : confidence,
      source,
    };
    return { v, f: id };
  }

  rpc(id: FactId, value: number | null, unit: FactUnit, ref: RpcRef, confidence: Confidence = "exact"): Num {
    return this.put(id, value, unit, confidence, { kind: "rpc", ...ref, to: ref.to.toLowerCase() });
  }

  http(
    id: FactId,
    value: number | null,
    unit: FactUnit,
    src: { url: string; fetchedAt: IsoTime },
    jsonPath: string,
    confidence: Confidence = "exact",
  ): Num {
    return this.put(id, value, unit, confidence, { kind: "http", url: src.url, jsonPath, fetchedAt: src.fetchedAt });
  }

  assumption(id: FactId, value: number, unit: FactUnit, name: string, note: string): Num {
    return this.put(id, value, unit, "estimate", { kind: "assumption", name, note });
  }

  derive(id: FactId, value: number | null, unit: FactUnit, formula: string, inputs: (FactId | undefined)[]): Num {
    return this.store.derive(
      id,
      value,
      unit,
      formula,
      inputs.filter((x): x is FactId => !!x),
    );
  }

  /** A null fact for a value the source could not give. */
  missing(id: FactId, unit: FactUnit, note: string): Num {
    return this.put(id, null, unit, "unknown", { kind: "assumption", name: "missing", note });
  }
}
