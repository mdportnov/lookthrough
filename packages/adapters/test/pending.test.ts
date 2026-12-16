import type { CollectInputs, Fact, Num } from "@lookthrough/schema";
import { CollectInputsSchema } from "@lookthrough/schema";
import { beforeAll, describe, expect, it } from "vitest";
import { HYPERITHM_USDC, STEAKHOUSE_USDC } from "./recorded-specs.ts";
import { recorded, replayCollect } from "./replay.ts";

const V1_ALLOC = `https://api.morpho.org/v0/vaults-v1/1:${STEAKHOUSE_USDC}/allocations`;
type Row = {
  market_id: string;
  supply_assets: string;
  supply_cap?: string;
  pending: { supply_cap: unknown; removal: unknown };
};

let v2: CollectInputs;
let v1: CollectInputs;
let raw: Row[];
beforeAll(async () => {
  v2 = await replayCollect();
  const http = structuredClone(recorded().http);
  const body = http[V1_ALLOC] as { data: { allocations: Row[] } };
  raw = body.data.allocations;
  // two allocated markets get a pending cap raise and a removal (synthetic, on the recorded body)
  const withMoney = raw.map((r, i) => ({ r, i })).filter(({ r }) => Number(r.supply_assets) > 1e9);
  const [a, b] = withMoney;
  if (!a || !b) throw new Error("recording has fewer than two allocated markets");
  a.r.supply_cap = "40000000000000";
  a.r.pending = { supply_cap: { value: "60000000000000", valid_at_timestamp: 1_800_000_000 }, removal: null };
  b.r.pending = { supply_cap: null, removal: { valid_at_timestamp: 1_800_000_000 } };
  v1 = await replayCollect({ http });
});

const fact = (x: CollectInputs, n: Num): Fact => x.facts[n.f] as Fact;

describe("C-28 pending effects (Morpho)", () => {
  it("V2 cap changes carry a structured effect, are revocable, keep their descriptions", () => {
    const venue = v2.venues.find((v) => v.address === HYPERITHM_USDC);
    expect(venue?.pending.length).toBe(2);
    for (const p of venue?.pending ?? []) {
      expect(p.revocable).toBe(true);
      expect(p.description).toMatch(/^(Absolute|Relative) cap of .+ changes from .+ to .+$/);
      const e = p.effect;
      expect(e && (e.kind === "supply-cap" || e.kind === "relative-cap")).toBe(true);
      if (e?.kind === "supply-cap") {
        expect(e.market).toBe(p.market);
        expect(fact(v2, e.toUsd).source.kind).toBe("http");
        expect(e.toUsd.f).toBe(`${p.f}.toUsd`);
        expect(e.fromUsd.v).not.toBeNull();
      }
      if (e?.kind === "relative-cap") {
        expect(e.to.v).toBeGreaterThanOrEqual(0);
        expect(e.to.v).toBeLessThanOrEqual(1);
        expect(e.from.f).toBe(`${p.f}.from`);
      }
    }
    expect(CollectInputsSchema.safeParse(v2).success).toBe(true);
  });

  it("V1 supply cap raise → supply-cap from the current cap; removal → market-removal", () => {
    const venue = v1.venues.find((v) => v.address === STEAKHOUSE_USDC);
    const cap = venue?.pending.find((p) => p.effect?.kind === "supply-cap");
    const removal = venue?.pending.find((p) => p.effect?.kind === "market-removal");
    expect(cap?.description).toMatch(/^Supply cap of .+ changes to \$/);
    expect(removal?.description).toMatch(/^Market .+ is scheduled for removal$/);
    if (cap?.effect?.kind !== "supply-cap") throw new Error("no cap effect");
    expect(cap.effect.fromUsd.v).toBeCloseTo(40e6, -3);
    expect(cap.effect.toUsd.v).toBeCloseTo(60e6, -3);
    expect(fact(v1, cap.effect.fromUsd).source).toMatchObject({
      kind: "http",
      jsonPath: expect.stringMatching(/\.supply_cap$/),
    });
    expect(cap.effect.market).toBe(cap.market);
    expect(removal?.effect?.kind === "market-removal" && removal.effect.market).toBe(removal?.market);
    expect(venue?.pending.every((p) => p.revocable === true)).toBe(true);
    expect(CollectInputsSchema.safeParse(v1).success).toBe(true);
  });
});
