import { ROUTES } from "../shared/model/routes.ts";
import { createBrowserRouter, redirect } from "react-router-dom";
import { App } from "./app";
import { RouteErrorView } from "./route-error.tsx";
import { NotFoundView } from "./not-found.tsx";

const errorElement = <RouteErrorView />;

export const router = createBrowserRouter([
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
      },
      {
        // Catch-all (DEF-7): without it react-router throws a 404 ErrorResponse, the nearest
        // errorElement is the root one, and that replaces <App/> — the header and every link
        // disappear, so the only way back is editing the URL by hand. As a child route it keeps
        // the shell and shows where to go instead.
        path: "*",
        element: <NotFoundView />,
      },
    ],
  },
]);
