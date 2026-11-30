import {useRouteError} from "react-router-dom";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import {Button} from "@/shared/ui/kit/button.tsx";

const describeError = (error: unknown): string => {
    if (error instanceof Error) {
        return error.message;
    }
    if (typeof error === "string") {
        return error;
    }
    const response = error as Response | null;
    if (response && typeof response.status === "number") {
        return `${response.status} ${response.statusText ?? ""}`.trim();
    }
    return "";
};

/**
 * Shown in place of a page that failed to render, so the rest of the app stays usable
 * and one failing request does not blank the whole window.
 */
export function AppErrorView({error}: { error?: unknown }) {
    const {t} = useI18n();
    const message = describeError(error);

    // Reload instead of useNavigate: this view is also rendered above the router,
    // where navigation hooks are not available.
    return (
        <div className="space-y-3 p-6" role="alert">
            <h2 className="text-lg font-medium">{t("routeError.title")}</h2>
            {message && <p className="break-words text-sm text-muted-foreground">{message}</p>}
            <Button onClick={() => window.location.reload()}>{t("routeError.retry")}</Button>
        </div>
    );
}

export function RouteErrorView() {
    return <AppErrorView error={useRouteError()}/>;
}

/**
 * Fallback for the shell itself. The header and the pages read their data through leo-query's
 * suspense hook, so a pending query suspends above every route; without this the browser shows
 * an empty white document until the query settles — for a failing backend that is the whole
 * retry window, which reads as a hung tab.
 */
export function AppLoadingView() {
    const {t} = useI18n();

    return (
        <div className="flex min-h-screen items-center justify-center p-6" role="status">
            <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        </div>
    );
}
