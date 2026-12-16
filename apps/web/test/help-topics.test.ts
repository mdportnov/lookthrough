import { describe, expect, it } from "vitest";
import { GLOSSARY, popoverParts, TOPIC_LIST, TOPICS, topic, wordCount } from "../src/help/topics.ts";

const SPEC_GLOSSARY_TERMS = [
  "Allocation",
  "Bad debt",
  "Backing",
  "Bound",
  "Collateral",
  "Composite oracle",
  "Curator",
  "Denomination",
  "Dependency",
  "Effective number (N_eff)",
  "Estimate",
  "Fact",
  "Fixed oracle",
  "Free liquidity",
  "HHI",
  "Idle",
  "Issuer",
  "Liquidation",
  "Liquidation efficiency (η)",
  "LLTV",
  "Look-through",
  "Loop",
  "Market",
  "NAV oracle",
  "Not mapped",
  "Opaque / unknown backing",
  "Oracle",
  "Position",
  "Price group",
  "Pro-rata",
  "Receipt",
  "Registry",
  "Shared pool",
  "Share price",
  "Snapshot",
  "Socialisation",
  "Utilisation",
  "Venue",
];

const SPEC_IDS = [
  "snapshot",
  "data-health",
  "provenance",
  "confidence",
  "demo",
  "privacy-rpc",
  "total-value",
  "withdrawable-now",
  "stated-apy",
  "signals",
  "coverage",
  "scenario-teaser",
  "stands-on",
  "overlap-vs-partition",
  "n-eff",
  "top1-share",
  "exit-now",
  "map-guide",
  "pooled-group",
  "flag-unmapped",
  "flag-unknown-backing",
  "stress-guide",
  "stress-range",
  "stress-not-modelled",
  "ctl-eta",
  "ctl-ltv-profile",
  "rule-shock-origin",
  "rule-market-bad-debt",
  "rule-vault-socialization",
  "rule-position-loss",
  "exit",
  "composition",
  "wallet-add",
  "wallet-remove",
];

const EXTRA_IDS = [
  "overview-guide",
  "positions-guide",
  "position-guide",
  "wallets-guide",
  "help-guide",
  "map-detail",
  "map-focus",
  "map-view",
  "stress-builder",
  "stress-result-kind",
  "wallet-scope",
  "data-status",
];

describe("help topics", () => {
  it("has unique ids equal to their keys", () => {
    const ids = TOPIC_LIST.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [key, t] of Object.entries(TOPICS)) expect(t.id).toBe(key);
  });

  it("links only to existing topics other than itself", () => {
    for (const t of TOPIC_LIST) {
      expect(t.related.length, t.id).toBeGreaterThan(0);
      for (const r of t.related) {
        expect(TOPICS[r], `${t.id} → ${r}`).toBeDefined();
        expect(r).not.toBe(t.id);
      }
    }
  });

  it("has a title and a what for every topic", () => {
    for (const t of TOPIC_LIST) {
      expect(t.title.trim(), t.id).not.toBe("");
      expect(t.what.trim(), t.id).not.toBe("");
    }
  });

  it("keeps every popover within 110 words", () => {
    for (const t of TOPIC_LIST) {
      const p = popoverParts(t);
      const text = [p.what, p.how, p.use, p.caveats].filter(Boolean).join(" ");
      expect(wordCount(text), t.id).toBeLessThanOrEqual(110);
      expect(p.what).toBe(t.what);
    }
  });

  it("uses howShort only where what + how is long", () => {
    for (const t of TOPIC_LIST) {
      if (t.howShort === undefined) continue;
      expect(wordCount(`${t.what} ${t.how ?? ""}`), t.id).toBeGreaterThan(85);
      expect(popoverParts(t).how).toBe(t.howShort);
    }
  });

  it("drops caveats before use", () => {
    const p = popoverParts({
      id: "x",
      title: "X",
      what: "a ".repeat(60),
      how: "b ".repeat(40),
      use: "c ".repeat(5),
      caveats: "d ".repeat(20),
      related: [],
      screen: "global",
      section: "metric",
    });
    expect(p.caveats).toBeUndefined();
    expect(p.use).toBeDefined();
  });

  it("contains the spec-listed and added ids", () => {
    for (const id of [...SPEC_IDS, ...EXTRA_IDS]) expect(topic(id), id).toBeDefined();
    expect(topic("map-unmapped")).toBeUndefined();
    expect(topic("toString")).toBeUndefined();
  });

  it("counts words on whitespace", () => {
    expect(wordCount("  one two\tthree\nfour  ")).toBe(4);
    expect(wordCount("")).toBe(0);
  });
});

describe("glossary", () => {
  it("is sorted A–Z case-insensitively", () => {
    const terms = GLOSSARY.map((g) => g.term.toLowerCase());
    expect(terms).toEqual([...terms].sort());
  });

  it("has every term of the spec table", () => {
    expect(GLOSSARY.length).toBe(SPEC_GLOSSARY_TERMS.length);
    expect(GLOSSARY.map((g) => g.term).sort()).toEqual([...SPEC_GLOSSARY_TERMS].sort());
    for (const g of GLOSSARY) expect(g.definition.trim(), g.term).not.toBe("");
  });

  it("links only to existing topics", () => {
    for (const g of GLOSSARY) if (g.topicId !== undefined) expect(topic(g.topicId), g.term).toBeDefined();
  });
});

describe("every help reference resolves", () => {
  it("covers every literal help id used in components", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
      });
    const used = new Set<string>();
    const re = /(?:\bhelp|\bhelpId|HelpTip id|\bid)=\{?"([a-z0-9-]+)"/g;
    for (const file of walk(join(__dirname, "../src"))) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(re)) {
        if (/HelpTip id|help=|helpId=/.test(m[0])) used.add(m[1] as string);
      }
    }
    expect(used.size).toBeGreaterThan(40);
    const missing = [...used].filter((id) => !TOPICS[id]);
    expect(missing).toEqual([]);
  });

  it("gives every titled panel, page header and popover section a ? (coverage)", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join, relative } = await import("node:path");
    const root = join(__dirname, "../src");
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(f) ? [p] : [];
      });
    // state panels (error, empty) and the node panel's own sub-sections sit under a header that already has a ?
    const EXEMPT = new Set([
      "This scenario could not be computed",
      "No positions",
      "Empty",
      "Wallets@app/DataHealth.tsx",
      "Exposure rows@viz/NodePanel.tsx",
      "Edges@viz/NodePanel.tsx",
      "Links@viz/NodePanel.tsx",
    ]);
    const missing: string[] = [];
    let checked = 0;
    for (const file of walk(root)) {
      const src = readFileSync(file, "utf8");
      const rel = relative(root, file);
      for (const m of src.matchAll(/<(Panel|PageHeader|Section)\s/g)) {
        let depth = 0;
        let end = m.index ?? 0;
        for (let i = end; i < src.length; i++) {
          const c = src[i];
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === ">" && depth === 0) {
            end = i;
            break;
          }
        }
        const tag = src.slice(m.index, end);
        if (!/\btitle=/.test(tag)) continue;
        checked++;
        if (/\bhelp=|HelpTip/.test(tag)) continue;
        const title = tag.match(/title="([^"]+)"/)?.[1] ?? "";
        if (EXEMPT.has(title) || EXEMPT.has(`${title}@${rel}`)) continue;
        missing.push(`${rel}: <${m[1]} title="${title}">`);
      }
    }
    expect(checked).toBeGreaterThan(30);
    expect(missing).toEqual([]);
  });

  it("covers flag, signal and scenario-family help maps", async () => {
    const { FLAG_HELP } = await import("../src/components/Severity.tsx");
    const { SIGNAL_HELP } = await import("../src/lib/portfolio.ts");
    const { FAMILY_HELP } = await import("../src/lib/scenarios.ts");
    const ids = [...Object.values(FLAG_HELP), ...Object.values(SIGNAL_HELP), ...Object.values(FAMILY_HELP)];
    expect(ids.filter((id) => !TOPICS[id])).toEqual([]);
  });
});
