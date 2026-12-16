import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type CollectInputs,
  CollectInputsSchema,
  type Snapshot,
  SnapshotSchema,
  type StressPreset,
  StressPresetSchema,
} from "@lookthrough/schema";
import { z } from "zod";
import { DEMO_DIR } from "./paths.ts";

const readJson = (file: string): unknown => JSON.parse(readFileSync(join(DEMO_DIR, file), "utf8"));

export function loadDemoSnapshot(): Snapshot {
  return SnapshotSchema.parse(readJson("snapshot.json"));
}

export function loadPresets(): StressPreset[] {
  return z.array(StressPresetSchema).parse(readJson("presets.json"));
}

/** The inputs the demo snapshot is built from (future graph, spec §4.3). */
export function loadDemoInputs(): CollectInputs {
  return CollectInputsSchema.parse(readJson("inputs.json"));
}

/** Seven synthetic daily snapshots ending at the demo snapshot (spec §10.1); the last equals the demo itself. */
export function loadDemoHistory(): Snapshot[] {
  const out: Snapshot[] = [];
  for (let day = 1; day <= 7; day++) out.push(SnapshotSchema.parse(readJson(`history/day-${day}.json`)));
  return out;
}

/** Demo store: the demo snapshot as latest, days 1–6 as history (day 7 is the demo snapshot again). */
export function demoStoreParts(): { snapshot: Snapshot; history: Snapshot[]; inputs: CollectInputs } {
  const snapshot = loadDemoSnapshot();
  const history = loadDemoHistory().filter((s) => s.asOf < snapshot.asOf);
  return { snapshot, history, inputs: loadDemoInputs() };
}
