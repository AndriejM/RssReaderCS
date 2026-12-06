/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Base URL of the backend API, compiled into the bundle at build time.
   * Optional: when unset, `shared/config.ts` falls back to http://localhost:8080.
   */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
