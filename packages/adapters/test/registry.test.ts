import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CollectInputs, Registry } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { loadRegistry, RegistryError, validateRegistry } from "../src/registry.ts";
import { ROOT } from "./replay.ts";

const repo = () => loadRegistry(join(ROOT, "registry"));
const clone = (r: Registry): Registry => JSON.parse(JSON.stringify(r)) as Registry;

describe("registry", () => {
  it("loads and validates registry/*.yaml", () => {
    const reg = repo();
    expect(reg.assets.length).toBeGreaterThanOrEqual(10);
    const symbols = new Set(reg.assets.map((a) => a.symbol));
    for (const s of ["USDC", "USDT", "USDS", "sUSDS", "DAI", "wstETH", "stETH", "WETH", "cbBTC", "WBTC"]) {
      expect(symbols.has(s), s).toBe(true);
    }
    for (const r of [...reg.assets, ...reg.oracles, ...reg.curators]) {
      expect(r.source).toMatch(/^https:\/\//);
      expect(r.reviewedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("accepts the demo registry", () => {
    const demo = JSON.parse(readFileSync(join(ROOT, "fixtures", "demo", "inputs.json"), "utf8")) as CollectInputs;
    expect(() => validateRegistry(demo.registry)).not.toThrow();
  });

  it("rejects schema errors, duplicates, over-allocated backing and dangling targets", () => {
    const bad = clone(repo());
    (bad.assets[0] as { address: string }).address = "0xNOPE";
    expect(() => validateRegistry(bad)).toThrow(RegistryError);

    const dup = clone(repo());
    dup.assets.push(dup.assets[0] as Registry["assets"][number]);
    expect(() => validateRegistry(dup)).toThrow(/duplicate/);

    const over = clone(repo());
    const susds = over.assets.find((a) => a.symbol === "sUSDS");
    susds?.backing.push({
      target: { kind: "opaque", slug: "x", label: "x" },
      share: 0.5,
      source: "https://example.org",
    });
    expect(() => validateRegistry(over)).toThrow(/sum to 1.5/);

    const dangling = clone(repo());
    const wsteth = dangling.assets.find((a) => a.symbol === "wstETH");
    if (wsteth?.backing[0])
      wsteth.backing[0].target = { kind: "asset", address: "0x1111111111111111111111111111111111111111" };
    expect(() => validateRegistry(dangling)).toThrow(/has no record/);
  });

  it("requires each file to be a list", () => {
    const dir = mkdtempSync(join(tmpdir(), "registry-"));
    writeFileSync(join(dir, "assets.yaml"), "assets: []\n");
    writeFileSync(join(dir, "oracles.yaml"), "[]\n");
    writeFileSync(join(dir, "curators.yaml"), "");
    expect(() => loadRegistry(dir)).toThrow(/expected a list/);
    writeFileSync(join(dir, "assets.yaml"), "[]\n");
    expect(loadRegistry(dir)).toEqual({ assets: [], oracles: [], curators: [], venues: [] });
  });
});
