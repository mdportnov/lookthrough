import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@lookthrough/schema";
import { describe, expect, it } from "vitest";
import { loadDemoSnapshot } from "../src/demo.ts";
import { openStore } from "../src/store.ts";

const at = (s: Snapshot, iso: string): Snapshot => ({ ...s, id: iso.replace(/:/g, ""), asOf: iso });

describe("sqlite store", () => {
  it("persists snapshots in table snapshots(id, as_of, value_usd, body_json)", () => {
    const path = join(mkdtempSync(join(tmpdir(), "lookthrough-")), "test.db");
    const demo = loadDemoSnapshot();
    const store = openStore(path);
    expect(store.latest()).toBeNull();
    store.save(at(demo, "2026-12-01T12:00:00Z"));
    store.save(at(demo, "2026-12-03T12:00:00Z"));
    store.save(at(demo, "2026-12-02T12:00:00Z"));
    store.close();

    const again = openStore(path);
    expect(again.list()).toEqual([
      { id: "2026-12-03T120000Z", asOf: "2026-12-03T12:00:00Z", valueUsd: 100_000 },
      { id: "2026-12-02T120000Z", asOf: "2026-12-02T12:00:00Z", valueUsd: 100_000 },
      { id: "2026-12-01T120000Z", asOf: "2026-12-01T12:00:00Z", valueUsd: 100_000 },
    ]);
    expect(again.latest()?.id).toBe("2026-12-03T120000Z");
    expect(again.get("2026-12-02T120000Z")).toEqual(at(demo, "2026-12-02T12:00:00Z"));
    expect(again.get("missing")).toBeNull();
    expect(again.list(1)).toHaveLength(1);
    again.close();
  });
});
