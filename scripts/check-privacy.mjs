#!/usr/bin/env node
// Fails if a tracked (or about-to-be-tracked) file contains a line of the local .private-denylist,
// or a 40-hex address that is not in fixtures/allowlist-addresses.txt: with or without 0x, in any case, and inside
// ABI calldata (32-byte words). The scanner itself is scripts/privacy-scan.mjs.
// The denylist content is never printed: findings name the file, line and entry number only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeForScan, scanText } from "./privacy-scan.mjs";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const DENYLIST = join(root, ".private-denylist");
const ALLOWLIST = join(root, "fixtures", "allowlist-addresses.txt");

const parseList = (path) =>
  readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean);

const deny = existsSync(DENYLIST) ? parseList(DENYLIST).map((s) => s.toLowerCase()) : null;
const allow = new Set(existsSync(ALLOWLIST) ? parseList(ALLOWLIST).map((s) => s.toLowerCase()) : []);
// addresses seen in recorded on-chain data (scripts/allowlist-recorded.mjs): valid inside fixtures/recorded/** only
const RECORDED = join(root, "fixtures", "allowlist-recorded.txt");
const allowRecorded = new Set([
  ...allow,
  ...(existsSync(RECORDED) ? parseList(RECORDED).map((s) => s.toLowerCase()) : []),
]);

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
  cwd: root,
  encoding: "utf8",
})
  .split("\0")
  .filter(Boolean)
  .filter((f) => f !== ".private-denylist");

const findings = [];
for (const file of files) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  // files with NUL bytes (UTF-16 text, SQLite, images) are scanned as latin1, never skipped
  findings.push(
    ...scanText(file, decodeForScan(readFileSync(path)), {
      allow:
        file.startsWith("fixtures/recorded/") || file === "fixtures/allowlist-recorded.txt" ? allowRecorded : allow,
      deny,
    }),
  );
}

if (!deny) console.warn("check:privacy: no .private-denylist found, only the address allowlist is enforced");
if (findings.length > 0) {
  console.error(`check:privacy: ${findings.length} finding(s)`);
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(
  `check:privacy: ok (${files.length} files, ${deny ? deny.length : 0} denylist entries, ${allow.size} allowed addresses)`,
);
