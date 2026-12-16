import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli.ts";
import { parseConfig, rpcEnvName } from "../src/config.ts";

describe("cli args", () => {
  it("parses serve and collect", () => {
    expect(parseArgs(["serve", "--demo", "--port", "9000"])).toMatchObject({
      command: "serve",
      demo: true,
      port: 9000,
    });
    expect(parseArgs(["collect", "--config", "/x.json"])).toMatchObject({ command: "collect", config: "/x.json" });
    expect(parseArgs([]).command).toBe("help");
    expect(() => parseArgs(["serve", "--port", "nope"])).toThrow(/port/);
    expect(() => parseArgs(["collect", "--demo"])).toThrow(/demo/);
    expect(() => parseArgs(["deploy"])).toThrow(/unknown command/);
    expect(parseArgs(["serve", "--allow-origin", "http://localhost:5173"]).allowedOrigins).toContain(
      "http://localhost:5173",
    );
    expect(() => parseArgs(["serve", "--allow-origin", "javascript:alert(1)"])).toThrow(/origin/);
  });
});

describe("cli wallets", () => {
  it("parses wallets list, add and remove", () => {
    expect(parseArgs(["wallets", "list"])).toMatchObject({ command: "wallets", walletsAction: "list" });
    expect(
      parseArgs(["wallets", "add", "0x1111111111111111111111111111111111111111", "--label", "Main", "--config", "/c"]),
    ).toMatchObject({
      walletsAction: "add",
      target: "0x1111111111111111111111111111111111111111",
      label: "Main",
      config: "/c",
    });
    expect(parseArgs(["wallets", "remove", "main"])).toMatchObject({ walletsAction: "remove", target: "main" });
    expect(() => parseArgs(["wallets"])).toThrow(/list, add/);
    expect(() => parseArgs(["wallets", "add"])).toThrow(/address/);
    expect(() => parseArgs(["wallets", "list", "--demo"])).toThrow(/demo/);
    expect(() => parseArgs(["serve", "--label", "x"])).toThrow(/unknown option/);
  });

  it("a config may list no wallets (a live server starts empty)", () => {
    expect(parseConfig({ wallets: [], positions: [] }).wallets).toEqual([]);
  });
});

describe("config", () => {
  const wallet = { id: "main", label: "Main", address: "0x1111111111111111111111111111111111111111" };
  const position = {
    protocol: "erc20",
    id: "usdc",
    wallet: "main",
    chainId: 1,
    token: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  };

  it("validates wallets and positions; RPC URLs come from env names only", () => {
    const cfg = parseConfig({ wallets: [wallet], positions: [position], rpcEnv: { "1": "MY_ETH_RPC" } });
    expect(rpcEnvName(cfg, 1)).toBe("MY_ETH_RPC");
    expect(rpcEnvName(cfg, 8453)).toBe("LOOKTHROUGH_RPC_8453");
    expect(cfg.db).toMatch(/lookthrough\.db$/);
  });

  it("rejects unknown wallets, duplicate ids and bad addresses", () => {
    expect(() => parseConfig({ wallets: [wallet], positions: [{ ...position, wallet: "other" }] })).toThrow(
      /unknown wallet/,
    );
    expect(() => parseConfig({ wallets: [wallet], positions: [position, position] })).toThrow(/duplicate/);
    expect(() => parseConfig({ wallets: [{ ...wallet, address: "0x12" }], positions: [position] })).toThrow();
    expect(() => parseConfig({ wallets: [wallet], positions: [position], rpcEnv: { "1": "https://key" } })).toThrow();
  });
});
