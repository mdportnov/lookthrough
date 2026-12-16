import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toJsonSchemas } from "../src/json-schema.ts";

const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "json-schema");
mkdirSync(outDir, { recursive: true });
for (const [name, schema] of Object.entries(toJsonSchemas())) {
  writeFileSync(join(outDir, `${name}.schema.json`), `${JSON.stringify(schema, null, 2)}\n`);
}
console.log(`wrote JSON Schemas to ${outDir}`);
