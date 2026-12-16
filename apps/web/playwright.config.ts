import { defineConfig, devices } from "@playwright/test";

/**
 * One config, three data sources (LT_E2E_SOURCE):
 * - local (default): the static build (core in a Web Worker) served by a plain file server, no backend;
 * - fixture: the static build answering from frozen fixture results;
 * - http: the build pointed at `serve --demo` on its own port, called cross-origin (--allow-origin).
 * Playwright starts and stops every server itself.
 */
const SOURCE = (process.env.LT_E2E_SOURCE ?? "local") as "local" | "fixture" | "http";
const PORTS = { local: 4318, fixture: 4320, http: 4319 } as const;
const PORT = PORTS[SOURCE];
const API_PORT = 8788;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const OUT = `dist-e2e-${SOURCE}`;

const web = {
  command: `vite build --outDir ${OUT} --emptyOutDir && node scripts/static-serve.mjs ${OUT} ${PORT}`,
  url: ORIGIN,
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    VITE_DATA_SOURCE: SOURCE,
    ...(SOURCE === "http" ? { VITE_API_URL: `http://127.0.0.1:${API_PORT}` } : {}),
  },
};

const api = {
  command: `pnpm --filter @lookthrough/server exec tsx src/cli.ts serve --demo --port ${API_PORT} --allow-origin ${ORIGIN}`,
  url: `http://127.0.0.1:${API_PORT}/api/health`,
  reuseExistingServer: false,
  timeout: 60_000,
};

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: ORIGIN, trace: "off" },
  metadata: { source: SOURCE },
  projects: [
    { name: `chromium-${SOURCE}`, use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: SOURCE === "http" ? [api, web] : [web],
});
