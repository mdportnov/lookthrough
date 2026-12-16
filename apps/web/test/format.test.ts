import { describe, expect, it } from "vitest";
import {
  formatDateTime,
  formatNumber,
  formatPct,
  formatRange,
  formatToken,
  formatUsd,
  formatUsdCompact,
  formatUsdWhole,
  MINUS,
  relativeTime,
  shortAddress,
  USD_MIN_SHOWN,
} from "../src/lib/format.ts";

describe("format", () => {
  it("formats full dollars like the design doc", () => {
    expect(formatUsd(100000)).toBe("$100,000");
    expect(formatUsd(5536)).toBe("$5,536");
    expect(formatUsd(8000)).toBe("$8,000");
    expect(formatUsd(-1200)).toBe(`${MINUS}$1,200`);
    expect(formatUsd(12.5)).toBe("$12.50");
  });

  it("formats compact dollars with three significant digits and lowercase k", () => {
    expect(formatUsdCompact(5536)).toBe("$5.54k");
    expect(formatUsdCompact(1_200_000)).toBe("$1.2M");
    expect(formatUsdCompact(3_000_000_000)).toBe("$3B");
    expect(formatUsdCompact(33_250)).toBe("$33.3k");
    expect(formatUsdCompact(999_999)).toBe("$1M");
  });

  it("formats percentages: one decimal, two below 1%", () => {
    expect(formatPct(0.124)).toBe("12.4%");
    expect(formatPct(0.0042)).toBe("0.42%");
    expect(formatPct(0.45)).toBe("45%");
    expect(formatPct(0)).toBe("0%");
    expect(formatPct(0.0000454)).toBe("<0.01%");
  });

  it("formats ranges with an en dash and thin spaces", () => {
    expect(formatRange(5536, 8000)).toBe("$5,536 – $8,000");
  });

  it("shortens addresses 4+4", () => {
    expect(shortAddress(`0x${"ab".repeat(20)}`)).toBe("0xabab…abab");
  });
});

describe("format thresholds (bug 7)", () => {
  it("never prints a signed zero or $0.00", () => {
    expect(formatUsd(0)).toBe("$0");
    expect(formatUsd(-0)).toBe("$0");
    expect(formatUsd(0.004)).toBe("<$0.01");
    expect(formatUsd(-0.004)).toBe(`${MINUS}<$0.01`);
    // USD_MIN_SHOWN is the threshold: 0.005 is the first amount printed as cents
    expect(formatUsd(USD_MIN_SHOWN)).toBe("$0.01");
    expect(formatUsd(99.994)).toBe("$99.99");
    expect(formatUsd(100.4)).toBe("$100");
    expect(formatNumber(-0.001)).toBe("0");
  });

  it("rolls counters in whole dollars", () => {
    expect(formatUsdWhole(5321.7)).toBe("$5,322");
    expect(formatUsdWhole(0.01)).toBe("$0");
    expect(formatUsdWhole(-0.4)).toBe("$0");
    expect(formatUsdWhole(-12.6)).toBe(`${MINUS}$13`);
  });

  it("does not round a share just under 1 up to 100%", () => {
    expect(formatPct(1)).toBe("100%");
    expect(formatPct(0.9996)).toBe(">99.9%");
    // 99.95% is the threshold: everything in [99.95%, 100%) prints >99.9%
    expect(formatPct(0.99949)).toBe("99.9%");
    expect(formatPct(0.9995)).toBe(">99.9%");
    expect(formatPct(-0)).toBe("0%");
  });

  it("shows tiny token balances instead of 0", () => {
    expect(formatToken(0.00004)).toBe("<0.0001");
    expect(formatToken(0.00012)).toBe("0.0001");
    expect(formatToken(0)).toBe("0");
  });

  it("survives malformed timestamps", () => {
    expect(relativeTime("garbage")).toBe("—");
    expect(formatDateTime("garbage")).toBe("—");
  });
});
