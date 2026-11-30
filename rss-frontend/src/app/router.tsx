import { ROUTES } from "../shared/model/routes.ts";
import { createBrowserRouter, redirect } from "react-router-dom";
import { App } from "./app";
import { RouteErrorView } from "./route-error.tsx";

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
    ],
  },
]);
