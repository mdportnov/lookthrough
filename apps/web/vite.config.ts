import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const API_TARGET = process.env.LOOKTHROUGH_API ?? "http://127.0.0.1:8787";
/** Clean top-level paths from older links: each gets a tiny page that forwards to the hash route. */
const ROUTES = ["map", "exposure", "stress", "position", "positions", "changes", "replay", "wallets", "help"];

export function redirectStub(route: string): string {
  const target = `../#/${route}`;
  return `<!doctype html><meta charset="utf-8"><title>Lookthrough</title><meta http-equiv="refresh" content="0;url=${target}"><script>location.replace(${JSON.stringify(target)}+location.search)</script><a href="${target}">Open Lookthrough</a>\n`;
}

function staticRoutes(): Plugin {
  let outDir = "dist";
  return {
    name: "lookthrough-static-routes",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    closeBundle() {
      for (const route of ROUTES) {
        mkdirSync(join(outDir, route), { recursive: true });
        writeFileSync(join(outDir, route, "index.html"), redirectStub(route));
      }
    },
  };
}

// The API checks Host (DNS-rebinding guard), so the dev proxy rewrites it to the API's own host.
// LOOKTHROUGH_PROXY_ORIGIN lets a second dev server on another port pass the API's Origin check (dev only).
const PROXY_ORIGIN = process.env.LOOKTHROUGH_PROXY_ORIGIN;
const proxy = {
  "/api": {
    target: API_TARGET,
    changeOrigin: true,
    ...(PROXY_ORIGIN
      ? {
          configure: (p: { on(ev: "proxyReq", cb: (req: { setHeader(k: string, v: string): void }) => void): void }) =>
            p.on("proxyReq", (req) => req.setHeader("origin", PROXY_ORIGIN)),
        }
      : {}),
  },
};

export default defineConfig(({ command }) => ({
  // relative asset URLs: the static build works from any directory of any file host (hash routing, see App.tsx)
  base: command === "build" ? "./" : "/",
  plugins: [react(), tailwindcss(), staticRoutes()],
  server: { port: 5173, proxy },
  preview: { port: 4317, proxy },
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 300,
    rolldownOptions: {
      output: {
        // long-lived vendor chunks; route chunks (map, stress, position) are split by lazy() in App.tsx
        advancedChunks: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]|preload-helper/ },
            { name: "router", test: /node_modules[\\/]react-router[\\/]/ },
            { name: "zod", test: /node_modules[\\/]zod[\\/]/ },
            { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/setup.ts"],
    css: false,
  },
}));
