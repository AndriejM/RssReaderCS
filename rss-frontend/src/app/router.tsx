import { ROUTES } from "../shared/model/routes.ts";
import { createBrowserRouter, redirect, type RouteObject } from "react-router-dom";
import { App } from "./app";
import { AppLoadingView, RouteErrorView } from "./route-error.tsx";

const errorElement = <RouteErrorView />;

/** Exported for the catch-all test (DEF-7); `router` is what the app mounts. */
export const routes: RouteObject[] = [
  {
    element: <App />,
    errorElement,
    children: [
      {
        path: ROUTES.RSS_LIST,
        lazy: () => import("@/features/rss-list/rss-list.page"),
        errorElement,
      },
      {
        path: ROUTES.SETTINGS,
        lazy: () => import("@/features/settings/settings.page"),
        errorElement,
      },
      {
        path: ROUTES.HOME,
        loader: () => redirect(ROUTES.RSS_LIST),
        // DEF-2: the loader redirects before anything paints, but react-router still
        // renders this leaf while the redirect is in flight. With no element the
        // leaf-route warning fires; with no HydrateFallback the initial-hydration
        // fallback warning fires. AppLoadingView is what the shell already shows while
        // a query is pending (main.tsx), so the split second before the redirect reads
        // as "loading" instead of an empty page. The element is a safety net only — the
        // redirect always wins, so it never actually paints.
        element: <AppLoadingView />,
        HydrateFallback: AppLoadingView,
      },
      {
        // Catch-all (DEF-7). Without it react-router throws a 404 ErrorResponse, the nearest
        // errorElement is the root one, and that replaces <App/> — the header, the profile
        // selector and every link disappear, so the only way back is editing the URL by hand.
        // Redirecting as a CHILD route keeps the shell: the broken address never reaches the
        // history (the navigation is still pending), so the reader opens in its place.
        path: "*",
        loader: () => redirect(ROUTES.RSS_LIST),
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
