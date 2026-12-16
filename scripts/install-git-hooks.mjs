#!/usr/bin/env node
// Opt-in: installs a git pre-commit hook that runs `pnpm check:privacy` before every commit.
// Nothing installs it automatically. Run `node scripts/install-git-hooks.mjs` once per clone; pass --force to
// replace an existing pre-commit hook. Remove .git/hooks/pre-commit (or the worktree's hooks dir) to uninstall.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MARKER = "# lookthrough: check:privacy pre-commit hook";
const hooksDir = resolve(execFileSync("git", ["rev-parse", "--git-path", "hooks"], { encoding: "utf8" }).trim());
const hook = join(hooksDir, "pre-commit");

if (existsSync(hook) && !readFileSync(hook, "utf8").includes(MARKER) && !process.argv.includes("--force")) {
  console.error(`install-git-hooks: ${hook} already exists and is not ours; rerun with --force to replace it`);
  process.exit(1);
}
mkdirSync(hooksDir, { recursive: true });
writeFileSync(
  hook,
  `#!/bin/sh\n${MARKER}\n# staged files are included: check-privacy scans tracked and about-to-be-tracked files\nexec pnpm --silent check:privacy\n`,
);
chmodSync(hook, 0o755);
console.log(`install-git-hooks: installed ${hook}`);
