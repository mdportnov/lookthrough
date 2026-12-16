// Pure scanner behind check-privacy.mjs (no I/O), so it can be tested without a git repository.

const ZERO_PAD = "0".repeat(24);

/**
 * 40-hex address candidates of one line, in every form we know of:
 * `0x` + 40 hex, a bare 40-hex run, and a 32-byte ABI word (24 zero nibbles + 40 hex) inside calldata or a
 * longer hex run. A word whose 40-hex tail starts with 8 zero nibbles is a small number, not an address.
 */
export function addressCandidates(line) {
  const out = [];
  for (const m of line.matchAll(/[0-9a-fA-F]{40,}/g)) {
    const run = m[0];
    if (run.length === 40) {
      out.push(run);
      continue;
    }
    for (let i = 0; i + 64 <= run.length; i++) {
      if (!run.startsWith(ZERO_PAD, i)) continue;
      const tail = run.slice(i + 24, i + 64);
      if (!/^0{8}/.test(tail)) out.push(tail);
      i += 63;
    }
  }
  return out;
}

/** UTF-8 text as is; anything with NUL bytes (UTF-16, binaries, SQLite) as latin1 with the NULs dropped. */
export function decodeForScan(buf) {
  return buf.includes(0) ? buf.toString("latin1").replaceAll("\0", "") : buf.toString("utf8");
}

/**
 * Findings for one file. Denylist entries are reported by index only, never by content.
 * `allow` holds lowercase `0x` addresses; `deny` lowercase entries or null.
 */
export function scanText(file, text, { allow, deny }) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const lower = line.toLowerCase();
    if (deny) {
      deny.forEach((entry, n) => {
        if (lower.includes(entry)) findings.push(`${file}:${i + 1}: matches .private-denylist entry #${n + 1}`);
      });
    }
    for (const hex of new Set(addressCandidates(line).map((h) => h.toLowerCase()))) {
      const address = `0x${hex}`;
      if (!allow.has(address)) {
        findings.push(`${file}:${i + 1}: address ${address} is not in fixtures/allowlist-addresses.txt`);
      }
    }
  });
  return findings;
}
