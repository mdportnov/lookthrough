import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Registry, RegistrySchema } from "@lookthrough/schema";
import { parse } from "yaml";

export const REGISTRY_FILES = {
  assets: "assets.yaml",
  oracles: "oracles.yaml",
  curators: "curators.yaml",
  venues: "venues.yaml",
} as const;

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RegistryError";
  }
}

/**
 * Validate a registry beyond its schema: unique records per chain, backing shares ≤ 1, asset backing targets
 * that point at a listed asset, no self-backing.
 */
export function validateRegistry(input: unknown): Registry {
  const parsed = RegistrySchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new RegistryError(`registry: ${issue?.path.join(".") ?? ""}: ${issue?.message ?? "invalid"}`);
  }
  const reg = parsed.data;
  const problems: string[] = [];
  const uniq = (kind: string, rows: { chainId: number; address: string }[]) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const k = `${r.chainId}:${r.address}`;
      if (seen.has(k)) problems.push(`${kind}: duplicate record ${k}`);
      seen.add(k);
    }
    return seen;
  };
  const assets = uniq("assets", reg.assets);
  uniq("oracles", reg.oracles);
  uniq("curators", reg.curators);
  uniq("venues", reg.venues ?? []);
  for (const a of reg.assets) {
    const total = a.backing.reduce((s, b) => s + b.share, 0);
    if (total > 1 + 1e-9) problems.push(`assets: ${a.chainId}:${a.address} backing shares sum to ${total} > 1`);
    for (const b of a.backing) {
      if (b.target.kind !== "asset") continue;
      if (b.target.address === a.address) problems.push(`assets: ${a.chainId}:${a.address} is backed by itself`);
      else if (!assets.has(`${a.chainId}:${b.target.address}`)) {
        problems.push(`assets: ${a.chainId}:${a.address} is backed by ${b.target.address}, which has no record`);
      }
    }
  }
  if (problems.length > 0) throw new RegistryError(problems.join("\n"));
  return reg;
}

/** Load and validate registry/{assets,oracles,curators}.yaml. */
export function loadRegistry(dir: string): Registry {
  const read = (file: string, optional = false): unknown => {
    if (optional && !existsSync(join(dir, file))) return [];
    const doc = parse(readFileSync(join(dir, file), "utf8")) as unknown;
    if (doc !== null && !Array.isArray(doc)) throw new RegistryError(`${file}: expected a list of records`);
    return doc ?? [];
  };
  return validateRegistry({
    assets: read(REGISTRY_FILES.assets),
    oracles: read(REGISTRY_FILES.oracles),
    curators: read(REGISTRY_FILES.curators),
    venues: read(REGISTRY_FILES.venues, true),
  });
}
