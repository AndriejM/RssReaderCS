import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "react-error-boundary";
import "./index.css";
import {RouterProvider} from "react-router-dom";
import {router} from "@/app/router.tsx";
import {AppErrorView, AppLoadingView} from "@/app/route-error.tsx";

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
