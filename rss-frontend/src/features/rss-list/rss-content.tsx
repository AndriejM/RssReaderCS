import {useCallback, useEffect, useMemo} from "react";
import {ErrorBoundary} from 'react-error-boundary';
import parse from "html-react-parser";
import DOMPurify from "dompurify";
import {CheckCheck, CircleDot, FileText, Trash2} from "lucide-react";
import {Button} from "@/shared/ui/kit/button.tsx";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/shared/ui/kit/tooltip.tsx";
import {useRssContentStore, useRssContentStoreValue} from "@/shared/storage/rss-content-store.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import type {RssFullText, RssItem} from "@/shared/model/types.ts";

// DEF-18: DOMPurify не добавляет rel/target — ссылка из HTML-описания открывалась
// в той же вкладке, и целевая страница получала window.opener (ссылка источника
// RssLink оба атрибута всегда имела — эталон). Хук — штатный механизм пост-обработки
// DOMPurify: атрибуты, выставленные в afterSanitizeAttributes, сохраняются.
DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.nodeName === "A") {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
    }
});

export type RssContentProps = {
    rssId: number | null
    item: RssItem | null
    fullText: RssFullText | null
    fullTextLoading: boolean
    fullTextError: string | null
    onFullText: (item: RssItem) => void
    onMarkRead: (item: RssItem) => void
    onMarkUnread: (item: RssItem) => void
    onDelete: (item: RssItem) => void
}

export function RssContent(props: RssContentProps) {
    const {t} = useI18n();
    const updateRssId = useRssContentStore((state) => state.updateRssId);
    // Non-suspense read: a failed GET /rss/rss/{id} must only fail this panel — the
    // headline list next to it has to stay alive (DEF-40).
    const {value: rss, error: rssError} = useRssContentStoreValue((state) => state.rss);

    // trigger() rejects once the retries are exhausted; the error is already on the
    // query for the UI, so the rejection itself must not escape.
    const reloadRss = useCallback(() => {
        void useRssContentStore.getState().rss.trigger().catch(() => undefined);
    }, []);

    useEffect(() => {
        updateRssId(props.rssId);
    }, [props.rssId, updateRssId]);

    // A malformed answer — an empty body reads as `""` — used to win here, because
    // `??` does not drop an empty string. `"".link` is String.prototype.link, a
    // function, and it ended up as <a href> (DEF-58).
    // DEF-81: fetched item whose id no longer matches the selection is stale. After a
    // render crash RssContent is unmounted, so its updateRssId effect never runs and the
    // store keeps the crashed item's value; rendering it again would re-crash the boundary
    // right after a reset. Fall back to the list item in that case.
    const display = rss && typeof rss === "object" && rss.id === props.rssId ? rss : props.item;
    const isRead = display?.status === 'READ';
    const link = typeof display?.link === "string" && display.link ? display.link : null;

    // DEF-17: плейсхолдер noDescription раньше рендерился лишь когда запись вообще
    // не выбрана (display === null) — у записи с пустым описанием панель молчала.
    // Пустота проверяется по очищенной строке: описание, которое DOMPurify вырезает
    // целиком (например, <script>), — это тоже «описания нет».
    const sanitizedDescription = useMemo(
        () => DOMPurify.sanitize(display?.itemPayload?.description || display?.description || ""),
        [display]
    );
    const description = useMemo(() => parse(sanitizedDescription), [sanitizedDescription]);
    const hasDescription = sanitizedDescription.trim() !== "";

    if (props.rssId === null) {
        return <div>{t("reader.noRss")}</div>;
    }

    if (rssError) {
        return (
            <div className="flex flex-col items-start gap-2" role="alert">
                <span className="text-sm text-destructive">{t("reader.errorLoading")}</span>
                <Button size="sm" variant="outline" onClick={reloadRss}>{t("common.retry")}</Button>
            </div>
        );
    }

    return (
        <ErrorBoundary
            resetKeys={[props.rssId]}
            fallbackRender={({ resetErrorBoundary }) => (
                <div className="flex flex-col items-start gap-2" role="alert">
                    <span className="text-sm text-destructive">{t("reader.errorLoading")}</span>
                    <Button size="sm" variant="outline" onClick={() => resetErrorBoundary()}>{t("common.retry")}</Button>
                </div>
            )}
        >
            <div className="space-y-4">
                {/* DEF-60: содержимое панели менялось молча — скринригер объявлял только
                    счётчик в колонке заголовков. aria-live висит на этой невидимой строке,
                    а не на <main>: сделай мы живым регионом всю панель, каждое перемещение
                    стрелкой озвучивало бы весь текст статьи. */}
                <div className="sr-only" aria-live="polite">
                    {display?.title ? `${t("reader.opened")}: ${display.title}` : t("reader.noRss")}
                </div>
                <div className="flex flex-wrap gap-2">
                    {display && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button size="icon-sm" variant="outline" aria-label={t("reader.fullText")} onClick={() => props.onFullText(display)}>
                                    <FileText/>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                <p>{t("reader.fullText")}</p>
                            </TooltipContent>
                        </Tooltip>
                    )}
                    {display && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button
                                    size="icon-sm"
                                    variant="outline"
                                    aria-label={isRead ? t("reader.markUnread") : t("reader.markRead")}
                                    onClick={() => isRead ? props.onMarkUnread(display) : props.onMarkRead(display)}
                                >
                                    {isRead ? <CircleDot/> : <CheckCheck/>}
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                <p>{isRead ? t("reader.markUnread") : t("reader.markRead")}</p>
                            </TooltipContent>
                        </Tooltip>
                    )}
                    {display && (
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <Button size="icon-sm" variant="destructive" aria-label={t("common.delete")} onClick={() => props.onDelete(display)}>
                                    <Trash2/>
                                </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                                <p>{t("common.delete")}</p>
                            </TooltipContent>
                        </Tooltip>
                    )}
                </div>
                {/* DEF-22: заголовок был виден лишь в колонке заголовков и в sr-only
                    aria-live строке — при длинном описании читатель не видел, какую
                    запись открывает. Эталон (titleHeading) держит заголовок heading'ом
                    в самой панели. */}
                {display?.title && (
                    <h2 className="text-lg font-semibold leading-snug break-words">{display.title}</h2>
                )}
                <div>
                    {link ? (
                        <RssLink link={link}/>
                    ) : (
                        <span>{t("reader.linkNotAvailable")}</span>
                    )}
                </div>
                {props.fullTextLoading && <div>{t("reader.loadingFullText")}</div>}
                {props.fullTextError && <div className="text-destructive">{props.fullTextError}</div>}
                {props.fullText && (
                    <div className="space-y-2">
                        <div className="whitespace-pre-wrap">{props.fullText.text}</div>
                        {props.fullText.truncated && (
                            <p className="text-xs text-muted-foreground">{t("reader.fullTextTruncated")}</p>
                        )}
                    </div>
                )}
                <div>
                    {hasDescription ? description : <span>{t("reader.noDescription")}</span>}
                </div>
            </div>
        </ErrorBoundary>
    );
}

function RssLink({link}: { link: string }) {
    return (
        <Button variant="link" asChild>
            <a href={link} target="_blank" rel="noopener noreferrer">
                {link}
            </a>
        </Button>
    );
}
