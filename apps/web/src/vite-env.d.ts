/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DATA_SOURCE?: "local" | "fixture" | "http";
  readonly VITE_API_URL?: string;
  readonly VITE_ROUTER?: "hash" | "browser";
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
