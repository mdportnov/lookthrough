import type { Position } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { FixtureSnapshotClient } from "../src/data/fixture.ts";
import { exitHeadline, factName, lltvLabel, pendingWhen, toFreeLine } from "../src/routes/PositionPage.tsx";

const snapshot = await new FixtureSnapshotClient().latest();
const hightide = snapshot.positions.find((p) => p.id === "hightide-usdc") as Position;

describe("position page copy", () => {
  it("answers the exit question in words", () => {
    expect(exitHeadline(hightide)).toBe("All $20,000 can be withdrawn now.");
    const part: Position = {
      ...hightide,
      exit: {
        ...hightide.exit,
        steps: hightide.exit.steps.map((s) => ({ ...s, usd: { ...s.usd, v: 6000 }, share: { ...s.share, v: 0.3 } })),
      },
    };
    expect(exitHeadline(part)).toBe("$6,000 of $20,000 (30%) can be withdrawn now.");
    const none: Position = {
      ...hightide,
      exit: {
        ...hightide.exit,
        steps: hightide.exit.steps.map((s) => ({ ...s, usd: { ...s.usd, v: 0 }, share: { ...s.share, v: 0 } })),
      },
    };
    expect(exitHeadline(none)).toBe("$0 of $20,000 can be withdrawn now.");
    expect(exitHeadline({ ...hightide, exit: { ...hightide.exit, steps: [] } })).toBe(
      "Not known: the vault does not report it.",
    );
  });

  it("states position-to-free in words, never as a multiple of the pool", () => {
    expect(toFreeLine(0.00001)).toBe("You are 0.001% of the pool's free liquidity.");
    expect(toFreeLine(3.2)).toBe("Your position is 3.2× the free liquidity. You cannot fully exit now.");
    expect(toFreeLine(null)).toBeNull();
  });

  it("names facts for people and LLTVs explicitly", () => {
    const pre = ["pos:aave-usdc.", "venue:1:0xabc."];
    expect(factName("pos:aave-usdc.exit.24h.share", pre)).toBe("Exit share, 24h");
    expect(factName("pos:aave-usdc.apy.stated", pre)).toBe("Stated APY");
    expect(factName("venue:1:0xabc.alloc.aave-v3-usdc-wsteth.usd", pre)).toBe("Allocation · aave-v3-usdc-wsteth");
    expect(lltvLabel("yUSD-demo / USDC (91.5%)")).toBe("yUSD-demo / USDC · LLTV 91.5%");
  });

  it("says when a pending change executes", () => {
    const asOf = "2026-12-01T12:00:00Z";
    expect(pendingWhen("2026-12-04T12:00:00Z", asOf, new Date("2026-12-10T00:00:00Z"))).toBe("executable now");
    expect(pendingWhen("2026-12-04T12:00:00Z", asOf, new Date("2026-12-01T12:00:00Z"))).toBe("in 3 days");
  });
});
