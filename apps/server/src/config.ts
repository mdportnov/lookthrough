import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { PositionSpecSchema, WalletSpecSchema } from "@lookthrough/adapters";
import { z } from "zod";
import { DEFAULT_DB, REGISTRY_DIR } from "./paths.ts";

/**
 * lookthrough.config.json (git-ignored). RPC URLs are never stored here: `rpcEnv` names the environment variable
 * that holds the URL of each chain (default LOOKTHROUGH_RPC_<chainId>).
 */
export const ConfigSchema = z.object({
  wallets: z.array(WalletSpecSchema),
  positions: z.array(PositionSpecSchema),
  rpcEnv: z.partialRecord(z.enum(["1", "8453"]), z.string().regex(/^[A-Z_][A-Z0-9_]*$/)).optional(),
  db: z.string().optional(),
  registryDir: z.string().optional(),
  /** C-30: reference APY override for break-even (else Aave v3 USDC on the position's chain) */
  apyRef: z.number().min(0).max(1).optional(),
  /** spec §5.1: scheduled refresh; off (null or absent) by default */
  schedule: z.object({ everyMinutes: z.number().int().min(30).max(1440).nullable() }).optional(),
});
export type ConfigFile = z.infer<typeof ConfigSchema>;
export type Config = ConfigFile & { db: string; registryDir: string; file: ConfigFile };

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function parseConfig(raw: unknown): Config {
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) throw new ConfigError(`lookthrough.config.json: ${z.prettifyError(parsed.error)}`);
  const cfg = parsed.data;
  const walletIds = new Set(cfg.wallets.map((w) => w.id));
  if (walletIds.size !== cfg.wallets.length) throw new ConfigError("duplicate wallet id");
  const addresses = new Set(cfg.wallets.map((w) => w.address.toLowerCase()));
  if (addresses.size !== cfg.wallets.length) throw new ConfigError("the same address is listed twice");
  for (const p of cfg.positions) {
    if (!walletIds.has(p.wallet)) throw new ConfigError(`position "${p.id}" names unknown wallet "${p.wallet}"`);
  }
  const ids = cfg.positions.map((p) => p.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new ConfigError(`duplicate position id "${dup}"`);
  return { ...cfg, db: cfg.db ?? DEFAULT_DB, registryDir: cfg.registryDir ?? REGISTRY_DIR, file: cfg };
}

/** A live server may start without a config: wallets are then added from the app (C-21). */
export const emptyConfig = (): Config => parseConfig({ wallets: [], positions: [] });

/**
 * Write the config atomically (temp file + rename) with mode 0600: it lists wallet addresses. Only the fields read
 * from the file are written back; defaults stay implicit.
 */
export function saveConfig(path: string, file: ConfigFile): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
  if (process.platform !== "win32") chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function loadConfig(path: string, opts: { log?: (line: string) => void } = {}): Config {
  if (!existsSync(path)) {
    throw new ConfigError(`no config at ${path}: copy lookthrough.config.example.json to lookthrough.config.json`);
  }
  // L-4: the config lists wallet addresses; it should be readable by its owner only
  if (process.platform !== "win32" && (statSync(path).mode & 0o077) !== 0) {
    (opts.log ?? ((l: string) => console.error(l)))(
      `config: ${path} is readable by other users; run chmod 600 on it (it lists your wallet addresses)`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new ConfigError(`lookthrough.config.json is not valid JSON: ${(e as Error).message}`);
  }
  return parseConfig(raw);
}

export const rpcEnvName = (cfg: Pick<Config, "rpcEnv">, chainId: number) =>
  cfg.rpcEnv?.[String(chainId) as "1" | "8453"] ?? `LOOKTHROUGH_RPC_${chainId}`;
