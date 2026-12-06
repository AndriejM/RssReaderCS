// The API base URL is compiled into the bundle at build time. When
// VITE_API_BASE_URL is not set (no .env file, plain `npm run dev`), the local
// backend default is used. An explicitly empty value makes every request
// relative (same origin) — that is what a reverse-proxy deployment wants.
const DEFAULT_API_BASE_URL = "http://localhost:8080";

export const CONFIG = {
  API_BASE_URL: import.meta.env.VITE_API_BASE_URL ?? DEFAULT_API_BASE_URL,
};
