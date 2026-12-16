import { describe, expect, it } from "vitest";
import {
  GraphNodeSchema,
  HttpsUrlSchema,
  RegistryCuratorSchema,
  SourceSchema,
  VenueInputSchema,
} from "../src/index.ts";

const BAD = [
  "javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "data:text/html,<b>x</b>",
  "vbscript:x",
  "file:///etc/passwd",
  "http://example.org",
  "https://",
];

describe("URL fields are https-only (L-1)", () => {
  it("HttpsUrlSchema", () => {
    expect(HttpsUrlSchema.safeParse("https://app.morpho.org/ethereum/vault/0x1").success).toBe(true);
    for (const u of BAD) expect(HttpsUrlSchema.safeParse(u).success, u).toBe(false);
  });

  it("graph node attrs.url and llamaRiskUrl", () => {
    const node = { id: "venue:1:x", type: "venue", label: "V", usd: { v: 1, f: "x" }, depth: 2, flags: [] };
    for (const u of BAD) {
      expect(GraphNodeSchema.safeParse({ ...node, attrs: { url: u } }).success, u).toBe(false);
      expect(GraphNodeSchema.safeParse({ ...node, attrs: { llamaRiskUrl: u } }).success, u).toBe(false);
    }
    expect(GraphNodeSchema.safeParse({ ...node, attrs: { url: "https://x.org/a" } }).success).toBe(true);
  });

  it("venue inputs, http provenance and registry sources", () => {
    expect(VenueInputSchema.shape.url.safeParse("javascript:alert(1)").success).toBe(false);
    expect(
      SourceSchema.safeParse({ kind: "http", url: "data:text/html,x", fetchedAt: "2026-12-01T12:00:00Z" }).success,
    ).toBe(false);
    const curator = { chainId: 1, address: `0x${"1".repeat(40)}`, slug: "c", name: "C", reviewedAt: "2026-12-01" };
    expect(RegistryCuratorSchema.safeParse({ ...curator, source: "https://ok.example/doc" }).success).toBe(true);
    expect(RegistryCuratorSchema.safeParse({ ...curator, source: "synthetic:demo record" }).success).toBe(true);
    expect(RegistryCuratorSchema.safeParse({ ...curator, source: "https://" }).success).toBe(false);
    expect(RegistryCuratorSchema.safeParse({ ...curator, source: "javascript:alert(1)" }).success).toBe(false);
  });
});
