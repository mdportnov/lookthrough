import { describe, expect, it } from "vitest";
import { decodeForScan, scanText } from "../../../scripts/privacy-scan.mjs";

const WALLET = "ab12cd34ef56".repeat(4).slice(0, 40);
const allow = new Set(["0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"]);
const scan = (text) => scanText("f.txt", text, { allow, deny: null });

describe("check:privacy scanner (L-2)", () => {
  it("finds 0x addresses and bare 40-hex", () => {
    expect(scan(`to 0x${WALLET}`)).toHaveLength(1);
    expect(scan(`wallet ${WALLET} end`)).toHaveLength(1);
    expect(scan(`WALLET=${WALLET.toUpperCase()}`)).toHaveLength(1);
  });

  it("finds an address inside ABI calldata (balanceOf(wallet))", () => {
    const calldata = `0x70a08231${"0".repeat(24)}${WALLET}`;
    const findings = scan(`"eth_call ${calldata}"`);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(`0x${WALLET}`);
    expect(scan(`0x${"0".repeat(64)}`)).toEqual([]);
    expect(scan(`0x${"0".repeat(56)}000f4240`)).toEqual([]);
  });

  it("does not flag hashes or allowlisted addresses", () => {
    expect(scan(`market 0x${"b1".repeat(32)}`)).toEqual([]);
    expect(
      scan(
        `usdc 0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48 and ${"0".repeat(24)}a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48`,
      ),
    ).toEqual([]);
  });

  it("matches denylist entries without printing them", () => {
    const findings = scanText("f.txt", "my name is Secret Person", { allow, deny: ["secret person"] });
    expect(findings).toEqual(["f.txt:1: matches .private-denylist entry #1"]);
  });

  it("scans files with NUL bytes (UTF-16 and binaries) instead of skipping them", () => {
    const utf16 = Buffer.from(`addr 0x${WALLET}`, "utf16le");
    expect(scan(decodeForScan(utf16))).toHaveLength(1);
    const binary = Buffer.concat([Buffer.from([0, 1, 2, 255]), Buffer.from(`..${WALLET}..`, "latin1")]);
    expect(scan(decodeForScan(binary))).toHaveLength(1);
  });
});
