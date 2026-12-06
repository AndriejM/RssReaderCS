import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The API base URL is compiled into the bundle at build time: VITE_API_BASE_URL
 * when set, the local backend default otherwise. The fallback keeps `npm run dev`
 * working without a .env file, and the Docker build bakes in the same default
 * unless a build argument overrides it.
 */
describe("CONFIG.API_BASE_URL", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("falls back to the local backend when the variable is not set", async () => {
    const { CONFIG } = await import("@/shared/config.ts");
    expect(CONFIG.API_BASE_URL).toBe("http://localhost:8080");
  });

  it("uses VITE_API_BASE_URL when it is set", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.test");
    vi.resetModules();
    const { CONFIG } = await import("@/shared/config.ts");
    expect(CONFIG.API_BASE_URL).toBe("https://api.example.test");
  });

  it("keeps an explicitly empty value (same-origin requests)", async () => {
    vi.stubEnv("VITE_API_BASE_URL", "");
    vi.resetModules();
    const { CONFIG } = await import("@/shared/config.ts");
    expect(CONFIG.API_BASE_URL).toBe("");
  });
});
