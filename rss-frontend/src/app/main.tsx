import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "react-error-boundary";
import "./index.css";
import {RouterProvider} from "react-router-dom";
import {router} from "@/app/router.tsx";
import {AppErrorView, AppLoadingView} from "@/app/route-error.tsx";
import {ApiError} from "@/shared/api/api.ts";

// leo-query's non-suspense hook (hook(store, false)) swallows the promise it throws while a
// query is loading, so a query that finally fails leaves that promise unhandled: the console
// fills with one "Uncaught (in promise)" per component that was reading the query (12 of them
// for a dead GET /app-config/get). Only our own ApiError is silenced, and nothing is hidden:
// `toApiError` already logs every failure with method, url and status, and the column or toast
// that owns the query shows it to the user. A real programming error is not an ApiError and
// still reaches the console.
window.addEventListener("unhandledrejection", (event) => {
  if (event.reason instanceof ApiError) {
    event.preventDefault();
  }
});

// Catches what no route boundary can: a failure or a pending query of the layout itself.
// Without them the first render error replaces the whole window with a blank page, and a
// query that is still loading leaves an empty document until it settles.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary fallbackRender={({ error }) => <AppErrorView error={error} />}>
      <Suspense fallback={<AppLoadingView/>}>
        <RouterProvider router={router}/>
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
