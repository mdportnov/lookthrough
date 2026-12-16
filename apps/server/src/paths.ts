import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const DEMO_DIR = join(REPO_ROOT, "fixtures", "demo");
export const REGISTRY_DIR = join(REPO_ROOT, "registry");
export const DEFAULT_CONFIG = join(REPO_ROOT, "lookthrough.config.json");
export const DEFAULT_DB = join(REPO_ROOT, "lookthrough.db");
export const INCIDENTS_DIR = join(REPO_ROOT, "fixtures", "incidents");
