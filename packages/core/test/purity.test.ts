import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const FORBIDDEN = [
  /^node:/,
  /^(fs|path|os|http|https|net|child_process|url|crypto)$/,
  /^viem/,
  /^@lookthrough\/adapters/,
  /^hono/,
  /^undici/,
  /^axios/,
];

describe("@lookthrough/core purity", () => {
  it("src imports nothing with I/O (node:*, viem, network clients)", () => {
    const offenders: string[] = [];
    for (const file of readdirSync(SRC)) {
      const text = readFileSync(join(SRC, file), "utf8");
      for (const m of text.matchAll(
        /(?:import|export)[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g,
      )) {
        const spec = m[1] ?? m[2] ?? "";
        if (FORBIDDEN.some((re) => re.test(spec))) offenders.push(`${file}: ${spec}`);
      }
      if (/\b(fetch|XMLHttpRequest|WebSocket|process\.env)\b/.test(text)) offenders.push(`${file}: global I/O`);
    }
    expect(offenders).toEqual([]);
  });
});
