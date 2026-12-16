import { describe, expect, it } from "vitest";
import { type LabelInput, layoutLabels } from "../src/viz/labelLayout.ts";

const label = (id: string, y0: number, y1: number, extra: Partial<LabelInput> = {}): LabelInput => ({
  id,
  col: 1,
  y0,
  y1,
  name: id,
  maxWidth: 160,
  weight: y1 - y0,
  ...extra,
});

describe("layoutLabels", () => {
  it("never lets two visible labels of a column overlap", () => {
    const inputs = Array.from({ length: 12 }, (_, i) => label(`n${i}`, 40 + i * 12, 46 + i * 12, { weight: i }));
    const out = layoutLabels(inputs, { top: 40, bottom: 300 });
    const shown = [...out.values()].filter((p) => p.visible).sort((a, b) => a.top - b.top);
    for (let i = 1; i < shown.length; i++) {
      const prev = shown[i - 1];
      const cur = shown[i];
      if (prev && cur) expect(cur.top).toBeGreaterThanOrEqual(prev.top + prev.height);
    }
    expect(shown.length).toBeLessThan(inputs.length);
    // the heaviest label always wins its slot
    expect(out.get("n11")?.visible).toBe(true);
  });

  it("keeps pinned labels and wraps long names onto two lines when there is room", () => {
    const out = layoutLabels(
      [label("Aave v3 USDC pool · wstETH collateral", 40, 140), label("tiny", 141, 143, { pinned: true, weight: 0 })],
      { top: 40, bottom: 400 },
    );
    expect(out.get("Aave v3 USDC pool · wstETH collateral")?.lines).toBe(2);
    expect(out.get("tiny")?.visible).toBe(true);
  });
});
