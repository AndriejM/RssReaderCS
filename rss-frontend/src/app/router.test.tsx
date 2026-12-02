import { describe, expect, it } from "vitest";
import type { RouteObject } from "react-router-dom";
import { routes } from "@/app/router.tsx";
import { ROUTES } from "@/shared/model/routes.ts";

/** Catch-all — последний ребёнок layout-маршрута (DEF-7). */
function catchAll(): RouteObject {
  const child = (routes[0].children ?? []).find((r) => r.path === "*");
  if (!child) {
    throw new Error("catch-all route is missing — an unknown address will hit the root errorElement");
  }
  return child;
}

describe("catch-all route", () => {
  it("is a child of the layout route, so the root errorElement never replaces the shell", () => {
    expect(routes[0].element).toBeDefined();
    expect((routes[0].children ?? []).map((r) => r.path)).toContain("*");
  });

  it("redirects an unknown address to the reader", async () => {
    const loader = catchAll().loader;
    if (typeof loader !== "function") {
      throw new Error("catch-all route must redirect through a loader");
    }

    const response = (await loader({
      request: new Request("http://localhost:5173/nope"),
      params: {},
    } as never)) as Response;

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(ROUTES.RSS_LIST);
  });
});
