import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "../src/styles/theme.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--lt-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1] as string] = m[2] as string;
  return out;
}

function lum(hex: string): number {
  const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const TEXT = [
  "text",
  "text-2",
  "text-3",
  "accent",
  "loss",
  "warn",
  "ok",
  "info",
  "sev-0",
  "sev-1",
  "sev-2",
  "sev-3",
  "sev-4",
];

describe.each([
  ["dark", ':root,\n[data-theme="dark"]', ["canvas", "surface-1", "surface-2", "surface-3"]],
  ["light", '[data-theme="light"]', ["canvas", "surface-1", "surface-2"]],
])("%s theme contrast (WCAG AA)", (_name, selector, surfaces) => {
  const t = block(selector);
  it.each(TEXT)("%s is ≥ 4.5:1 on every surface", (token) => {
    for (const s of surfaces) {
      expect(ratio(t[token] as string, t[s] as string), `${token} on ${s}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("text on the accent fill is ≥ 4.5:1", () => {
    expect(ratio(t["on-accent"] as string, t.accent as string)).toBeGreaterThanOrEqual(4.5);
  });
});
