import { describe, expect, it } from "vitest";
import { safeHref } from "../src/lib/url.ts";

describe("safeHref", () => {
  it("passes https URLs only", () => {
    expect(safeHref("https://app.morpho.org/x")).toBe("https://app.morpho.org/x");
    for (const bad of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "http://x.org",
      "file:///etc/passwd",
      "/relative",
      "",
      null,
      undefined,
    ]) {
      expect(safeHref(bad)).toBeNull();
    }
  });
});
