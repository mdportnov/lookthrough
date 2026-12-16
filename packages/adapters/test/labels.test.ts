import { describe, expect, it } from "vitest";
import { MORPHO_API } from "../src/addresses.ts";
import { erc20Adapter } from "../src/erc20.ts";
import { erc4626Adapter } from "../src/erc4626.ts";
import { createHttpClient, replayFetch } from "../src/http.ts";
import { morphoAdapter, resolveCurator } from "../src/morpho.ts";
import { replayContext, value } from "./context.ts";
import { STEAKHOUSE_USDC, SUSDS, WSTETH } from "./recorded-specs.ts";

const RLO = "‮";
const CYRILLIC_ES = "С";
/** printable ASCII plus the two marks the engine itself writes (… in masked addresses, · in pooled labels) */
const SAFE = /^[\x20-\x7e…·]+$/;

const steakhouse = { protocol: "morpho-vault-v1", id: "steakhouse-usdc", wallet: "demo", chainId: 1 } as const;

describe("untrusted labels at the adapter boundary (M-1)", () => {
  it("an unregistered collateral named USDC cannot make a market read USDC / USDC", async () => {
    const plain = await morphoAdapter({ ...steakhouse, vault: STEAKHOUSE_USDC }, await replayContext());
    const target = plain.markets[0];
    if (!target) throw new Error("no market");
    const coll = target.collateralAssetAddress;
    const ctx = await replayContext({
      registry: (r) => ({ ...r, assets: r.assets.filter((a) => a.address !== coll) }),
      override: (call, r) =>
        call.functionName === "symbol" && call.address.toLowerCase() === coll ? value(r, "USDC") : r,
    });
    const out = await morphoAdapter({ ...steakhouse, vault: STEAKHOUSE_USDC }, ctx);
    const label = out.markets.find((m) => m.key === target.key)?.label ?? "";
    expect(label).not.toMatch(/^USDC \/ USDC/);
    expect(label).toMatch(/^Unknown token \/ USDC \(/);
    expect(ctx.tokens.has(`1:${coll}`)).toBe(false);
  });

  it("Morpho REST vault names with RLO or homoglyphs are cleaned or replaced", async () => {
    const ctx = await replayContext({
      http: (url, body) =>
        url.endsWith(`vaults-v1/1:${STEAKHOUSE_USDC}`)
          ? { data: { ...(body as { data: object }).data, name: `Steak${RLO}house ${"Y".repeat(300)}` } }
          : body,
    });
    const out = await morphoAdapter({ ...steakhouse, vault: STEAKHOUSE_USDC }, ctx);
    expect(out.venue?.label).toMatch(SAFE);
    expect(out.venue?.label.startsWith("Steakhouse Y")).toBe(true);
    expect(out.venue?.label.length).toBeLessThanOrEqual(64);
    expect(out.position.label).toBe(out.venue?.label);

    const spoof = await replayContext({
      http: (url, body) =>
        url.endsWith(`vaults-v1/1:${STEAKHOUSE_USDC}`)
          ? { data: { ...(body as { data: object }).data, name: `Steakhouse U${CYRILLIC_ES}DC` } }
          : body,
    });
    const out2 = await morphoAdapter({ ...steakhouse, vault: STEAKHOUSE_USDC }, spoof);
    expect(out2.venue?.label).toBe("Morpho vault 0xbeef…64cb");
  });

  it("an ERC-4626 name() with a homoglyph falls back to a neutral label", async () => {
    const ctx = await replayContext({
      registry: (r) => ({
        ...r,
        assets: r.assets.filter((a) => a.address !== SUSDS),
        venues: (r.venues ?? []).filter((v) => v.address !== SUSDS),
      }),
      override: (call, r) => (call.functionName === "name" ? value(r, `Savings U${CYRILLIC_ES}DS`) : r),
    });
    const out = await erc4626Adapter(
      { protocol: "erc4626", id: "sky-susds", wallet: "demo", chainId: 1, vault: SUSDS, protocolSlug: "erc4626" },
      ctx,
    );
    expect(out.venue?.label).toBe("ERC-4626 vault 0xa393…7fbd");
    expect(out.position.label).toBe(out.venue?.label);
  });

  it("a 309-char on-chain symbol of an unregistered token is capped and marked", async () => {
    const long = `WST${"E".repeat(306)}`;
    const ctx = await replayContext({
      registry: (r) => ({ ...r, assets: r.assets.filter((a) => a.address !== WSTETH) }),
      override: (call, r) => (call.functionName === "symbol" ? value(r, long) : r),
    });
    const out = await erc20Adapter({ protocol: "erc20", id: "wsteth", wallet: "demo", chainId: 1, token: WSTETH }, ctx);
    expect(out.position.label).toBe(long.slice(0, 16));
    expect(out.sources[0]?.label).toMatch(SAFE);
    expect(ctx.tokens.get(`1:${WSTETH}`)?.symbol).toBe(long.slice(0, 16));
  });
});

describe("curator names from the Morpho API (C-22)", () => {
  const CURATOR = "0x00000000000000000000000000000000000000c1";
  const withCurators = async (list: unknown) => {
    const ctx = await replayContext();
    ctx.http = createHttpClient({ fetch: replayFetch({ [`${MORPHO_API}/curators`]: { data: list } }), retries: 0 });
    return ctx;
  };
  const entry = (name: string, extra: object = {}) => ({
    curator_id: "acme-risk",
    name,
    verified: true,
    addresses: [{ chain_id: 1, curator_address: CURATOR.toUpperCase().replace("0X", "0x") }],
    ...extra,
  });

  it("a verified curator gets its sanitized name; bidi characters are stripped", async () => {
    const ctx = await withCurators([entry(`Acme${RLO} Risk`)]);
    expect(await resolveCurator(ctx, 1, CURATOR)).toEqual({ slug: "acme-risk", name: "Acme Risk" });
    expect(ctx.curators?.get(`1:${CURATOR}`)?.name).toBe("Acme Risk");
  });

  it("homoglyph names, unverified entries, other chains and a failing request give no name", async () => {
    expect(await resolveCurator(await withCurators([entry(`Ste${CYRILLIC_ES}khouse`)]), 1, CURATOR)).toBeNull();
    expect(await resolveCurator(await withCurators([entry("Acme", { verified: false })]), 1, CURATOR)).toBeNull();
    expect(await resolveCurator(await withCurators([entry("Acme")]), 8453, CURATOR)).toBeNull();
    const ctx = await replayContext();
    ctx.http = createHttpClient({ fetch: replayFetch({}), retries: 0 });
    expect(await resolveCurator(ctx, 1, CURATOR)).toBeNull();
  });

  it("a name equal to a registry curator keeps the registry slug, so one curator is one node", async () => {
    const ctx = await withCurators([entry("steakhouse financial")]);
    expect(await resolveCurator(ctx, 1, CURATOR)).toEqual({ slug: "steakhouse", name: "Steakhouse Financial" });
  });
});
