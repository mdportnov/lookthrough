import { describe, expect, it } from "vitest";
import { entityLabel, sanitizeLabel, sanitizeText, tokenLabel, untrustedSymbol } from "../src/index.ts";

const REG = new Set(["usdc", "weth"]);
const ADDR = `0x4c9e${"5".repeat(32)}68b3`;

describe("untrusted label sanitizer (M-1)", () => {
  it("drops a label with a Cyrillic homoglyph", () => {
    expect(sanitizeLabel("USDС", 64)).toBeNull();
    expect(untrustedSymbol("USDС", REG)).toBeNull();
  });

  it("strips bidi and control characters", () => {
    expect(sanitizeLabel("evil‮cod.exe", 64)).toBe("evilcod.exe");
    expect(sanitizeLabel("a\u0000b‏c⁦d\nnext", 64)).toBe("abcd next");
    expect(sanitizeLabel("‮‬", 64)).toBeNull();
  });

  it("caps the length (309-char symbol)", () => {
    const long = `USDX${"X".repeat(305)}`;
    expect(long).toHaveLength(309);
    expect(untrustedSymbol(long, REG)).toHaveLength(16);
    expect(sanitizeLabel(long, 64)).toHaveLength(64);
  });

  it("rejects non-strings and blank strings", () => {
    expect(sanitizeLabel(42, 64)).toBeNull();
    expect(sanitizeLabel("   ", 64)).toBeNull();
  });

  it('a symbol colliding with the registry becomes "Unknown token"; others stay bare (C-24)', () => {
    expect(untrustedSymbol("usdc", REG)).toBeNull();
    expect(tokenLabel(null, "USDC", ADDR, REG)).toBe("Unknown token");
    expect(tokenLabel(null, "FOO", ADDR, REG)).toBe("FOO");
    expect(tokenLabel(null, null, ADDR, REG)).toBe("Unknown token");
    expect(tokenLabel("USDC", "anything", ADDR, REG)).toBe("USDC");
  });
});

describe("sanitizeText (L-5)", () => {
  it("keeps the text, marks non-ASCII, strips control and bidi characters, caps length", () => {
    expect(sanitizeText("rate‮ limit: café\n", 200)).toBe("rate limit: caf?");
    expect(sanitizeText("x".repeat(500), 200)).toHaveLength(200);
  });
});

describe("entityLabel: one naming rule for positions and venues (C-24)", () => {
  it("prefers registry symbols over token names and names the chain only off Ethereum", () => {
    expect(
      entityLabel({ kind: "erc4626", chainId: 1, assetSymbol: "USDC", protocolSlug: "fluid", name: "Fluid USD Coin" }),
    ).toBe("Fluid USDC");
    expect(
      entityLabel({
        kind: "erc4626",
        chainId: 1,
        assetSymbol: "USDC",
        protocolSlug: "maple",
        shareSymbol: "syrupUSDC",
      }),
    ).toBe("Maple syrupUSDC");
    expect(entityLabel({ kind: "aave-reserve", chainId: 8453, assetSymbol: "USDC" })).toBe("Aave v3 USDC (Base)");
    expect(entityLabel({ kind: "aave-reserve", chainId: 1, assetSymbol: "USDC" })).toBe("Aave v3 USDC");
    expect(entityLabel({ kind: "erc20", chainId: 1, assetSymbol: "stETH" })).toBe("stETH");
  });

  it("keeps curated vault names, falls back to neutral labels", () => {
    expect(entityLabel({ kind: "morpho-vault", chainId: 1, assetSymbol: "USDC", name: "Steakhouse USDC" })).toBe(
      "Steakhouse USDC",
    );
    expect(entityLabel({ kind: "morpho-vault", chainId: 1, assetSymbol: "USDT", name: null })).toBe(
      "Morpho USDT vault",
    );
    expect(entityLabel({ kind: "erc4626", chainId: 1, assetSymbol: "USDC", name: "Some Vault" })).toBe("Some Vault");
    expect(entityLabel({ kind: "erc4626", chainId: 1, assetSymbol: "USDC", name: null })).toBe("ERC-4626 USDC vault");
  });
});
