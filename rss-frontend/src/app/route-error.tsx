import {useRouteError} from "react-router-dom";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import {ApiError} from "@/shared/api/api.ts";
import {Button} from "@/shared/ui/kit/button.tsx";

type Translate = (key: string, params?: Record<string, string | number>) => string;

/**
 * The visible text is chosen from `ApiError.kind`, because the raw axios summary
 * ("Request failed with status code 500", "Network Error") explains nothing to a
 * user. The original message is kept as a tooltip so it is still one hover away
 * for support (DEF-59).
 */
const describeError = (error: unknown, t: Translate): { message: string; detail: string } => {
    const detail = error instanceof Error
        ? error.message
        : typeof error === "string"
            ? error
            : error && typeof (error as Response).status === "number"
                ? `${(error as Response).status} ${(error as Response).statusText ?? ""}`.trim()
                : "";

    if (error instanceof ApiError) {
        const key = error.kind === "http" ? "routeError.http"
            : error.kind === "timeout" ? "routeError.timeout"
                : error.kind === "network" ? "routeError.network"
                    : "routeError.unknown";
        return {message: t(key, {status: error.status ?? ""}), detail};
    }

    return {message: detail, detail};
};

/**
 * Shown in place of a page that failed to render, so the rest of the app stays usable
 * and one failing request does not blank the whole window.
 */
export function AppErrorView({error}: { error?: unknown }) {
    const {t} = useI18n();
    const {message, detail} = describeError(error, t);

    // Reload instead of useNavigate: this view is also rendered above the router,
    // where navigation hooks are not available.
    return (
        <div className="space-y-3 p-6" role="alert">
            <h2 className="text-lg font-medium">{t("routeError.title")}</h2>
            {message && (
                <p
                    className="break-words text-sm text-muted-foreground"
                    title={detail && detail !== message ? detail : undefined}
                >
                    {message}
                </p>
            )}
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
