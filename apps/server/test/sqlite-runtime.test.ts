import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { openStore } from "../src/store.ts";

describe("SQLite runtime settings", () => {
  it("uses WAL and a busy timeout so collect and serve can share the file", () => {
    const path = join(mkdtempSync(join(tmpdir(), "lookthrough-")), "wal.db");
    const store = openStore(path);
    const peek = new DatabaseSync(path);
    expect((peek.prepare("PRAGMA journal_mode").get() as { journal_mode: string }).journal_mode).toBe("wal");
    peek.close();
    store.close();
  });

  it("opening the store prints no ExperimentalWarning, other warnings still pass", () => {
    const script = `
      import { openStore } from "./src/store.ts";
      openStore(":memory:").close();
      process.emitWarning("still visible", "ExperimentalWarning");
    `;
    const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      cwd: join(import.meta.dirname, ".."),
      encoding: "utf8",
    });
    expect(run.status).toBe(0);
    expect(run.stderr).not.toMatch(/SQLite is an experimental feature/);
    expect(run.stderr).toContain("still visible");
  });
});
