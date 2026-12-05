import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {ErrorBoundary} from "react-error-boundary";
import {toast} from "sonner";
import {useRssListAllStore, useRssListAllStoreValue} from "@/shared/storage/rss-list-all-store.ts";
import {useRssContentStore} from "@/shared/storage/rss-content-store.ts";
import {useAppConfigStoreValue} from "@/shared/storage/app-config-store.ts";
import {useSettingsStore, useSettingsStoreValue} from "@/shared/storage/settings-store.ts";
import {userConfigStore, userConfigStoreValue} from "@/shared/storage/user-config-store.ts";
import {Button} from "@/shared/ui/kit/button.tsx";
import {Input} from "@/shared/ui/kit/input.tsx";
import {Skeleton} from "@/shared/ui/kit/skeleton.tsx";
import {Tooltip, TooltipContent, TooltipTrigger} from "@/shared/ui/kit/tooltip.tsx";
import {RefreshCw} from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/shared/ui/kit/dialog.tsx";
import {RssContent} from "@/features/rss-list/rss-content.tsx";
import {FeedIcon} from "@/shared/ui/components/feed/feed-icon.tsx";
import {resolveLayout} from "@/shared/model/layout.ts";
import {cn} from "@/shared/lib/css";
import {resizeMax, SEPARATOR_PX, clampResize, useDragHeight, useDragWidth, useKeyboardResize} from "@/shared/lib/use-column-resize.ts";
import {applyRovingFocus} from "@/shared/lib/roving-focus.ts";
import {useUnreadBadge} from "@/shared/lib/use-unread-badge.ts";
import {
    deleteRssItem,
    getRssFullText,
    markRssRead,
    markRssUnread,
    refreshAllFeeds,
    restoreRssItem,
    setStatusRssRead,
} from "@/shared/api/api.ts";
import {useI18n} from "@/shared/i18n/use-i18n.ts";
import type {RssFullText, RssItem} from "@/shared/model/types.ts";

const ALL_FEEDS = "__all__";

// Минимумы колонок и id панелей. id нужны разделителям для aria-controls: без них
// splitter'у не на что ссылаться, и скринригер не говорит, что именно меняется.
// Минимумы — это и верхняя граница соседних колонок: resizeMax() вычитает их из
// вьюпорта, чтобы перетаскиванием нельзя было вытеснить панель контента (DEF-9).
const MIN_FEEDS_WIDTH = 160;
const MIN_HEADLINES_WIDTH = 240;
const MIN_CONTENT_WIDTH = 240;
const MIN_CONTENT_HEIGHT = 120;
const FEEDS_PANE_ID = "reader-feeds-pane";
const HEADLINES_PANE_ID = "reader-headlines-pane";
const CONTENT_PANE_ID = "reader-content-pane";

// DEF-11: содержимое поповера (селектор пользователя, диалог, меню) рендерится порталом
// Radix вне шелла, и цель keydown внутри такого контейнера означает «клавиатура у поповера».
// Собственный список читалки — role=listbox без data-state, поэтому он под селектор не
// попадает: стрелки продолжают работать, пока фокус в ленте.
const POPUP_SELECTOR = [
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="menu"]',
    '[role="listbox"][data-state="open"]',
    '[data-radix-select-viewport]',
    '[data-radix-popper-content-wrapper]',
].join(", ");

const SHORTCUTS: {keys: string; label: string}[] = [
    {keys: "/", label: "Focus search"},
    {keys: "↓ / j", label: "Next headline"},
    {keys: "↑ / k", label: "Previous headline"},
    {keys: "PgUp / PgDn", label: "Page through headlines"},
    {keys: "Home / End", label: "First / last headline"},
    {keys: "Enter", label: "Open original"},
    {keys: "f", label: "Full text"},
    {keys: "r", label: "Refresh all feeds"},
    {keys: "m", label: "Toggle read"},
    {keys: "d", label: "Delete"},
    {keys: "u", label: "Undo delete"},
    {keys: "Esc", label: "Clear search / close"},
    {keys: "?", label: "This help"},
];

function formatDate(value?: string) {
    if (!value) {
        return "";
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function freshness(item: RssItem) {
    const parsed = Date.parse(item.pubDate || item.fetchedAt || "");
    return Number.isNaN(parsed) ? 0 : parsed;
}

function matchesSearch(item: RssItem, query: string) {
    const haystack = [
        item.title,
        item.link,
        item.feedName,
        item.description,
        item.itemPayload?.description,
    ].join(" ").toLowerCase();
    return query.split(/\s+/).filter(Boolean).every((word) => haystack.includes(word));
}

function selectionKey(userId: number) {
    return `rss-reader:selection:${userId}`;
}

function readSelection(userId: number | null): {feed: string; rssId: number | null} | null {
    if (userId === null) {
        return null;
    }
    try {
        const raw = localStorage.getItem(selectionKey(userId));
        if (!raw) {
            return null;
        }
        const parsed = JSON.parse(raw) as {feed?: unknown; rssId?: unknown};
        return {
            feed: typeof parsed.feed === "string" ? parsed.feed : ALL_FEEDS,
            rssId: typeof parsed.rssId === "number" ? parsed.rssId : null,
        };
    } catch {
        return null;
    }
}

function RssListPage() {
    // Every read here is the non-suspense variant on purpose. The suspense hook throws a
    // failed query into this render, and one dead endpoint then replaced the whole reader
    // with the route error element (DEF-38, DEF-40). Here each column owns its error:
    // a failed list shows a message with a retry in the headlines column, while feeds —
    // loaded from a separate query — stay navigable (DEF-37, DEF-39).
    const {value: rssListValue, error: rssListError, isLoading: rssListLoading} = useRssListAllStoreValue((state) => state.getRssList);
    const {value: appConfig} = useAppConfigStoreValue((state) => state.appConfig);
    const {value: userConfig, error: userConfigError, isLoading: userConfigLoading} = userConfigStoreValue((state) => state.getUserConfig);
    const {value: settings} = useSettingsStoreValue((state) => state.getUserSettings);
    const saveSettings = useSettingsStore((state) => state.saveUserSettings.trigger);

    const updateUserId = useRssListAllStore((state) => state.updateUserId);
    const {t} = useI18n();

    // While the list query is loading or failed there is simply no array yet.
    const rssList = useMemo(() => rssListValue ?? [], [rssListValue]);

    // trigger() rejects once leo-query has exhausted its retries — the error is already
    // on the query for the UI to show, so the rejection itself must not escape.
    const reloadList = useCallback(() => {
        void useRssListAllStore.getState().getRssList.trigger().catch(() => undefined);
    }, []);
    const reloadUserConfig = useCallback(() => {
        void userConfigStore.getState().getUserConfig.trigger().catch(() => undefined);
    }, []);

    const [rssId, setRssId] = useState<number | null>(null);
    const [selectedFeed, setSelectedFeed] = useState<string>(ALL_FEEDS);
    const [search, setSearch] = useState("");
    const [refreshingAll, setRefreshingAll] = useState(false);
    const [fullText, setFullText] = useState<RssFullText | null>(null);
    const [fullTextLoading, setFullTextLoading] = useState(false);
    const [fullTextError, setFullTextError] = useState<string | null>(null);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const searchRef = useRef<HTMLInputElement>(null);
    const headlinesListRef = useRef<HTMLDivElement | null>(null);
    const feedsListRef = useRef<HTMLDivElement | null>(null);
    // DEF-60: the option the keyboard is pointing at, while focus should follow it.
    const focusHeadlineRef = useRef<{index: number} | null>(null);
    // DEF-10: «верни фокус на выбранную запись» — цель, которую индекс ещё не знает:
    // Esc чистит поиск, и позиция выбранной записи в отфильтрованном списке и в
    // полном разная, поэтому индекс считаем на следующем рендере.
    const focusSelectedRef = useRef(false);
    // DEF-53: the feeds column had the same problem and no keyboard path at all —
    // its options were 46+ tab stops with no way to walk them with the arrows.
    const focusFeedRef = useRef<{index: number} | null>(null);
    const refreshingAllRef = useRef(false);
    const lastDeleted = useRef<number | null>(null);
    // Full text is fetched per item, and the answers can arrive in any order: without
    // a guard the answer of the previously selected item overwrote the panel of the
    // one selected now (DEF-61). `shownIdRef` mirrors what the content panel shows.
    const fullTextRequest = useRef<AbortController | null>(null);
    const shownIdRef = useRef<number | null>(null);
    // DEF-23: второй клик двойного клика приходит до того, как invalidate() перечитает
    // ленту: в списке всё ещё старый NEW, и проверка status !== 'READ' пропускает его
    // мимо in-flight-защиты. Множество по id держит повтор до ответа PUT (тот же приём,
    // что refreshingAllRef у refreshAll, DEF-41); после ответа или ошибки id уходит,
    // поэтому повторный клик после неудачи — штатный retry.
    const markingReadRef = useRef<Set<number>>(new Set());

    const cancelFullText = useCallback(() => {
        if (!fullTextRequest.current) {
            return;
        }
        fullTextRequest.current.abort();
        fullTextRequest.current = null;
        setFullTextLoading(false);
    }, []);

    useEffect(() => () => fullTextRequest.current?.abort(), []);

    const userId = appConfig?.appConfigPayload?.defaultUserId ?? null;
    // DEF-43: опрос хука при внешнем изменении числа зовёт reloadList — колонка фидов
    // строится из GET /rss/list своего опроса не имеющего, без этого она отстаёт от
    // бейджа до следующего действия пользователя.
    const refreshUnread = useUnreadBadge(userId, reloadList);

    useEffect(() => {
        if (appConfig?.appConfigPayload) {
            updateUserId(appConfig.appConfigPayload.defaultUserId);
        }
    }, [appConfig, updateUserId]);

    const restoredFor = useRef<number | null>(null);
    useEffect(() => {
        if (userId === null || restoredFor.current === userId) {
            return;
        }
        queueMicrotask(() => {
            const saved = readSelection(userId);
            if (saved) {
                setSelectedFeed(saved.feed);
                setRssId(saved.rssId);
            }
            restoredFor.current = userId;
        });
    }, [userId]);

    const layout = resolveLayout(settings?.layout);
    const isOutlook = layout === "outlook";
    const showFeeds = layout === "three" || isOutlook;
    const fontScales = settings?.fontScales ?? {feeds: 100, headlines: 100, content: 100};
    const columnWidths = settings?.columnWidths ?? {feeds: 220, headlines: 420};
    const rowHeights = settings?.rowHeights ?? {headlines: 72, content: 320};

    // DEF-9: верхняя граница колонки — не ширина окна, а место, оставшееся после
    // соседей. Соседняя колонка при перетаскивании не сжимается (её ширина фиксирована
    // настройкой), поэтому резервируем её фактическую ширину, а не минимум, плюс
    // MIN_CONTENT_WIDTH панели контента. В outlook панель контента лежит под списком,
    // а не справа, поэтому по горизонтали там резервируется только колонка заголовков.
    // Без предела колонку растягивало на весь экран, панель контента схлопывалась
    // в десятки пикселей и уезжала за правый край, а перекошенная ширина ещё и
    // сохранялась в user_settings, то есть возвращала сломанную раскладку после
    // перезагрузки.
    const maxFeeds = useCallback(
        (headlines: number) => resizeMax("x", isOutlook
            ? MIN_HEADLINES_WIDTH + 2 * SEPARATOR_PX
            : headlines + MIN_CONTENT_WIDTH + 2 * SEPARATOR_PX),
        [isOutlook]
    );
    const maxHeadlines = useCallback(
        (feeds: number) => resizeMax("x",
            (showFeeds ? feeds + SEPARATOR_PX : 0) + MIN_CONTENT_WIDTH + SEPARATOR_PX),
        [showFeeds]
    );
    const contentMax = useCallback(() => resizeMax("y", MIN_CONTENT_HEIGHT + SEPARATOR_PX), []);

    const storedWidths = useMemo(() => {
        // Значения из настроек могли появиться до того, как у колонок появился верхний
        // предел, поэтому клампим и то, что уже сохранено. Порядок важен: вторую
        // колонку считаем уже по исправленной первой, иначе пара ширинок получилась бы
        // согласованной только по отдельности.
        const feeds = clampResize(columnWidths.feeds, MIN_FEEDS_WIDTH, () => maxFeeds(columnWidths.headlines));
        return {
            feeds,
            headlines: clampResize(columnWidths.headlines, MIN_HEADLINES_WIDTH, () => maxHeadlines(feeds)),
            content: clampResize(rowHeights.content, MIN_CONTENT_HEIGHT, contentMax),
        };
    }, [columnWidths.feeds, columnWidths.headlines, rowHeights.content, maxFeeds, maxHeadlines, contentMax]);

    const [widths, setWidths] = useState<{ feeds: number; headlines: number; content: number } | null>(null);
    if (widths === null && settings) {
        setWidths(storedWidths);
    }
    const effectiveWidths = useMemo(() => widths ?? storedWidths, [widths, storedWidths]);
    const widthsRef = useRef(effectiveWidths);
    useEffect(() => {
        widthsRef.current = effectiveWidths;
    }, [effectiveWidths]);

    // Границы для хуков ресайза и aria-valuemax считаются от текущих ширин: предельная
    // ширина колонки зависит от того, сколько уже занято соседями.
    const feedsMax = useCallback(() => maxFeeds(effectiveWidths.headlines), [maxFeeds, effectiveWidths]);
    const headlinesMax = useCallback(() => maxHeadlines(effectiveWidths.feeds), [maxHeadlines, effectiveWidths]);

    const persistWidths = useCallback((patch: Partial<{ feeds: number; headlines: number }>) => {
        if (!settings) {
            return;
        }
        const merged = {...widthsRef.current, ...patch};
        void saveSettings({...settings, columnWidths: {...settings.columnWidths, feeds: merged.feeds, headlines: merged.headlines}});
    }, [saveSettings, settings]);

    const persistContentHeight = useCallback((content: number) => {
        if (!settings) {
            return;
        }
        void saveSettings({...settings, rowHeights: {...settings.rowHeights, content}});
    }, [saveSettings, settings]);

    const getFeedsWidth = useCallback(() => widthsRef.current.feeds, []);
    const getHeadlinesWidth = useCallback(() => widthsRef.current.headlines, []);
    const getContentHeight = useCallback(() => widthsRef.current.content, []);
    const setFeedsWidth = useCallback((value: number) => setWidths((prev) => ({...(prev ?? widthsRef.current), feeds: value})), []);
    const setHeadlinesWidth = useCallback((value: number) => setWidths((prev) => ({...(prev ?? widthsRef.current), headlines: value})), []);
    const setContentHeight = useCallback((value: number) => setWidths((prev) => ({...(prev ?? widthsRef.current), content: value})), []);
    const commitFeedsWidth = useCallback((value: number) => persistWidths({feeds: value}), [persistWidths]);
    const commitHeadlinesWidth = useCallback((value: number) => persistWidths({headlines: value}), [persistWidths]);
    const commitContentHeight = useCallback((value: number) => persistContentHeight(value), [persistContentHeight]);

    const onFeedsResize = useDragWidth(getFeedsWidth, MIN_FEEDS_WIDTH, feedsMax, setFeedsWidth, commitFeedsWidth);
    const onHeadlinesResize = useDragWidth(getHeadlinesWidth, MIN_HEADLINES_WIDTH, headlinesMax, setHeadlinesWidth, commitHeadlinesWidth);
    const onContentResize = useDragHeight(getContentHeight, MIN_CONTENT_HEIGHT, contentMax, setContentHeight, commitContentHeight);
    const onFeedsResizeKey = useKeyboardResize("x", getFeedsWidth, MIN_FEEDS_WIDTH, feedsMax, setFeedsWidth, commitFeedsWidth);
    const onHeadlinesResizeKey = useKeyboardResize("x", getHeadlinesWidth, MIN_HEADLINES_WIDTH, headlinesMax, setHeadlinesWidth, commitHeadlinesWidth);
    const onContentResizeKey = useKeyboardResize("y", getContentHeight, MIN_CONTENT_HEIGHT, contentMax, setContentHeight, commitContentHeight);

    const invalidate = useCallback(() => {
        useRssListAllStore.getState().getRssList.markStale();
        useRssContentStore.getState().rss.markStale();
    }, []);

    const feeds = useMemo(() => {
        // A user config of `null` (no user selected) or a payload the server sent
        // without `groups` must not take the page down — the reader just shows no feeds.
        const list = userConfig?.userConfigPayload?.groups?.flatMap((group) => group.rssConfigs ?? []) ?? [];
        return list.map((feed) => ({
            uuid: feed.uuid,
            name: feed.name,
            icon: feed.icon,
            unread: rssList.filter((item) => item.rssUuid === feed.uuid).length,
        }));
    }, [userConfig, rssList]);

    const feedById = useMemo(() => {
        const map = new Map<string, { icon?: string; name: string }>();
        for (const feed of feeds) {
            map.set(feed.uuid, {icon: feed.icon, name: feed.name});
        }
        return map;
    }, [feeds]);

    const visibleFeed = showFeeds ? selectedFeed : ALL_FEEDS;

    const filtered = useMemo(() => {
        const query = search.trim().toLowerCase();
        return rssList
            .filter((item) => visibleFeed === ALL_FEEDS || item.rssUuid === visibleFeed)
            .filter((item) => !query || matchesSearch(item, query))
            .sort((a, b) => freshness(b) - freshness(a));
    }, [rssList, search, visibleFeed]);

    const activeId = useMemo(() => {
        if (rssId !== null && filtered.some((item) => item.id === rssId)) {
            return rssId;
        }
        return filtered[0]?.id ?? null;
    }, [filtered, rssId]);

    // DEF-36: while a column is still loading it has to say so — before this it simply
    // rendered empty and the reader looked broken. `isLoading` alone is not enough: both
    // queries have an `initialValue` (DEF-72), so the value is already `[]`/`null` before
    // the first answer arrives, and a background revalidation of a loaded list must not
    // flash placeholders over data that is on screen. Hence "loading AND nothing to show".
    const headlinesLoading = rssListLoading && !rssListError && filtered.length === 0;
    const feedsLoading = userConfigLoading && !userConfigError && !userConfig;

    useEffect(() => {
        if (userId === null || restoredFor.current !== userId) {
            return;
        }
        try {
            localStorage.setItem(selectionKey(userId), JSON.stringify({feed: selectedFeed, rssId: activeId}));
        } catch {
            // selection restore is best effort
        }
    }, [userId, selectedFeed, activeId]);

    const selected = useMemo(
        () => rssList.find((item) => item.id === activeId) ?? null,
        [rssList, activeId]
    );

    useEffect(() => {
        shownIdRef.current = activeId;
    }, [activeId]);

    const totalUnread = rssList.length;

    const select = useCallback(async (item: RssItem) => {
        // Switching to another item makes an in-flight full-text answer worthless,
        // so it is cancelled instead of being ignored only when it arrives.
        if (item.id !== shownIdRef.current) {
            cancelFullText();
        }
        shownIdRef.current = item.id;
        setRssId(item.id);
        setFullText(null);
        setFullTextError(null);

        if (item.id !== null && item.status !== 'READ' && appConfig?.appConfigPayload?.isSetClickedRssToRead
            && !markingReadRef.current.has(item.id)) {
            markingReadRef.current.add(item.id);
            try {
                await setStatusRssRead(item.id);
                invalidate();
                void refreshUnread();
            } catch {
                toast.error(t("reader.markReadError"));
            } finally {
                markingReadRef.current.delete(item.id);
            }
        }
    }, [appConfig, cancelFullText, invalidate, refreshUnread, t]);

    // DEF-21: Home/End/PageUp/PageDown прыгают по ленте — тем же путём, что и стрелки:
    // выбрать запись, а фокус перенести уже после рендера.
    const moveTo = useCallback((index: number) => {
        if (filtered.length === 0) {
            return;
        }
        const nextIndex = Math.min(Math.max(index, 0), filtered.length - 1);
        const nextItem = filtered[nextIndex];
        if (nextItem) {
            void select(nextItem);
            // DEF-60: selection moved, but focus stayed where it was — a screen reader
            // never announced the new item. Roving focus rather than aria-activedescendant:
            // the options are real <button role="option">, so focus costs nothing and the
            // list keeps working with clicks and Tab as before. The focusing itself is
            // done by the effect below: `select` can invalidate the list (marking the item
            // read drops it from the answer), and focusing here would be undone by the
            // re-render that follows.
            focusHeadlineRef.current = {index: nextIndex};
        }
    }, [filtered, select]);

    const move = useCallback((delta: number) => {
        const currentIndex = filtered.findIndex((item) => item.id === activeId);
        moveTo(currentIndex < 0 ? 0 : currentIndex + delta);
    }, [filtered, activeId, moveTo]);

    /** Сколько записей влезает в колонку: размер шага PageUp/PageDown (DEF-21). */
    const pageStep = useCallback(() => {
        const box = headlinesListRef.current;
        const rows = box && rowHeights.headlines > 0 ? Math.floor(box.clientHeight / rowHeights.headlines) : 0;
        return rows > 1 ? rows : 1;
    }, [rowHeights.headlines]);

    useEffect(() => {
        // DEF-10: цель «на выбранной записи» превращаем в индекс здесь, а не в
        // обработчике клавиш — к этому рендеру поиск уже применён и filtered актуален.
        if (focusSelectedRef.current) {
            focusSelectedRef.current = false;
            focusHeadlineRef.current = {index: Math.max(0, filtered.findIndex((item) => item.id === activeId))};
        }
        const pending = focusHeadlineRef.current;
        if (!pending) {
            return;
        }
        // Индекс не пересчитываем по activeId: если выбранная unread-запись выпала из
        // ответа бэкенда, на её место встала следующая — фокус уходит именно на неё.
        const result = applyRovingFocus(headlinesListRef.current, "data-rss-option-index", pending.index);
        if (result === "cancelled") {
            focusHeadlineRef.current = null;
        }
    }, [filtered, activeId, headlinesLoading]);

    // DEF-53: колонка фидов была проходом из Tab-остановок без единой стрелочной
    // навигации. Опции листаются стрелками/Home/End, как заголовки, и выбор фида
    // переносит фокус — список остаётся одной Tab-остановкой.
    const feedOptions = useMemo(() => [ALL_FEEDS, ...feeds.map((feed) => feed.uuid)], [feeds]);

    const moveFeed = useCallback((index: number) => {
        if (feedOptions.length === 0) {
            return;
        }
        const next = Math.min(Math.max(index, 0), feedOptions.length - 1);
        setSelectedFeed(feedOptions[next]);
        focusFeedRef.current = {index: next};
    }, [feedOptions]);

    const onFeedsKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        const current = Math.max(0, feedOptions.indexOf(selectedFeed));
        let index: number;
        switch (event.key) {
            case "ArrowDown":
                index = current + 1;
                break;
            case "ArrowUp":
                index = current - 1;
                break;
            case "Home":
                index = 0;
                break;
            case "End":
                index = feedOptions.length - 1;
                break;
            default:
                return;
        }
        // preventDefault обязателен: иначе эти клавиши уходят и глобальным хоткеям
        // читалки (проверка defaultPrevented в обработчике окна), и прокрутке страницы.
        event.preventDefault();
        moveFeed(index);
    }, [feedOptions, moveFeed, selectedFeed]);

    useEffect(() => {
        const pending = focusFeedRef.current;
        if (!pending) {
            return;
        }
        const result = applyRovingFocus(feedsListRef.current, "data-feed-option-index", pending.index);
        if (result === "cancelled") {
            focusFeedRef.current = null;
        }
    }, [feeds, selectedFeed]);

    // DEF-53: одна Tab-остановка на список — tabIndex 0 у выбранной опции (или у
    // первой, если выбора нет), у остальных -1.
    const headlineTabStop = Math.max(0, filtered.findIndex((item) => item.id === activeId));
    const feedTabStop = Math.max(0, feedOptions.indexOf(selectedFeed));

    const markRead = useCallback(async (item: RssItem) => {
        if (item.id === null) {
            return;
        }
        try {
            await markRssRead(item.id);
            invalidate();
            void refreshUnread();
        } catch {
            toast.error(t("reader.markReadError"));
        }
    }, [invalidate, refreshUnread, t]);

    const markUnread = useCallback(async (item: RssItem) => {
        if (item.id === null) {
            return;
        }
        try {
            await markRssUnread(item.id);
            invalidate();
            void refreshUnread();
        } catch {
            toast.error(t("reader.markUnreadError"));
        }
    }, [invalidate, refreshUnread, t]);

    const deleteItem = useCallback(async (item: RssItem) => {
        const itemId = item.id;
        if (itemId === null) {
            return;
        }
        try {
            await deleteRssItem(itemId);
            lastDeleted.current = itemId;
            if (rssId === itemId) {
                setRssId(null);
            }
            invalidate();
            void refreshUnread();
            toast(t("reader.deleted"), {
                action: {
                    label: t("reader.undo"),
                    onClick: async () => {
                        try {
                            await restoreRssItem(itemId);
                            lastDeleted.current = null;
                            invalidate();
                            void refreshUnread();
                            setRssId(itemId);
                        } catch {
                            toast.error(t("reader.restoreError"));
                        }
                    },
                },
            });
        } catch {
            toast.error(t("reader.deleteError"));
        }
    }, [invalidate, refreshUnread, rssId, t]);

    const undoDelete = useCallback(async () => {
        const itemId = lastDeleted.current;
        if (itemId === null) {
            return;
        }
        try {
            await restoreRssItem(itemId);
            lastDeleted.current = null;
            invalidate();
            void refreshUnread();
            setRssId(itemId);
        } catch {
            toast.error(t("reader.restoreError"));
        }
    }, [invalidate, refreshUnread, t]);

    const loadFullText = useCallback(async (item: RssItem) => {
        if (item.id === null) {
            return;
        }
        cancelFullText();
        const controller = new AbortController();
        fullTextRequest.current = controller;
        setFullTextLoading(true);
        setFullTextError(null);
        try {
            const result = await getRssFullText(item.id, {signal: controller.signal});
            // Either this request was cancelled by a newer one, or the panel moved on
            // to another item while it was in flight — in both cases the answer is stale.
            if (controller.signal.aborted || shownIdRef.current !== item.id) {
                return;
            }
            setFullText(result);
            if (result.error) {
                setFullTextError(result.error);
            }
        } catch {
            if (controller.signal.aborted || shownIdRef.current !== item.id) {
                return;
            }
            setFullText(null);
            setFullTextError(t("reader.fullTextError"));
        } finally {
            // Only the request that is still the current one may touch the indicator,
            // otherwise a late answer clears the spinner of the request that replaced it.
            if (fullTextRequest.current === controller) {
                fullTextRequest.current = null;
                setFullTextLoading(false);
            }
        }
    }, [cancelFullText, t]);

    const openOriginal = useCallback((item: RssItem) => {
        if (item.link) {
            window.open(item.link, "_blank", "noopener,noreferrer");
        }
    }, []);

    const refreshAll = useCallback(async () => {
        // A full refresh is expensive server-side and the button already disables
        // itself while one runs; without this guard the R hotkey could start several
        // at once, each of which invalidates and reloads every list.
        if (refreshingAllRef.current) {
            return;
        }
        refreshingAllRef.current = true;
        setRefreshingAll(true);
        try {
            const result = await refreshAllFeeds(() => ({userId}))();
            if (!result) {
                toast.warning(t("common.noUser"));
                return;
            }
            const added = result.results.reduce((sum, feed) => sum + feed.added, 0);
            if (result.failed > 0) {
                toast.warning(t("reader.refreshSummaryFailed", {added, failed: result.failed}));
            } else {
                toast.success(t("reader.refreshSummary", {added}));
            }
            invalidate();
            void refreshUnread();
        } catch {
            toast.error(t("reader.refreshError"));
        } finally {
            refreshingAllRef.current = false;
            setRefreshingAll(false);
        }
    }, [invalidate, refreshUnread, userId, t]);

    // DEF-10: Esc из поиска должен возвращать клавиатуру в ленту, а не в <body>.
    // Ручной focus() выбора не меняет (стрелки всегда идут от activeId), поэтому цель —
    // выбранная опция: она и есть точка входа в список с клавиатуры (DEF-53).
    const focusActiveHeadline = useCallback(() => {
        const list = headlinesListRef.current;
        if (!list) {
            return;
        }
        const index = Math.max(0, filtered.findIndex((item) => item.id === activeId));
        focusHeadlineRef.current = {index};
        applyRovingFocus(list, "data-rss-option-index", index);
    }, [filtered, activeId]);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

            // DEF-11: пока клавиатура у поповера, читалка молчит целиком — и в Escape тоже:
            // её собственный blur() снимал фокус с опции Radix, и селектор не закрывался.
            if (target instanceof Element && target.closest(POPUP_SELECTOR)) {
                return;
            }

            if (event.key === 'Escape') {
                const active = document.activeElement as HTMLElement | null;
                const fromSearch = active === searchRef.current;
                if (shortcutsOpen) {
                    setShortcutsOpen(false);
                } else if (search) {
                    setSearch("");
                    // DEF-10: позиция выбранной записи в отфильтрованном списке — не та,
                    // что в полном, поэтому цель ищем по activeId на следующем рендере,
                    // когда поиск уже применится.
                    if (fromSearch) {
                        focusSelectedRef.current = true;
                    }
                }
                active?.blur?.();
                if (fromSearch && !search) {
                    focusActiveHeadline();
                }
                return;
            }
            // Разделители колонок (DEF-6, DEF-50) и колонка фидов (DEF-53) забирают
            // стрелки, Home и End себе и зовут preventDefault. Без этой проверки
            // глобальный хоткеи отрабатывал бы поверх: колонка растёт И выделение
            // ленты скачет.
            if (event.defaultPrevented) {
                return;
            }
            if (typing) {
                return;
            }
            if (event.ctrlKey || event.metaKey || event.altKey) {
                return;
            }
            if (event.key === '/') {
                event.preventDefault();
                searchRef.current?.focus();
                return;
            }
            if (event.key === '?') {
                event.preventDefault();
                setShortcutsOpen((open) => !open);
                return;
            }

            switch (event.code) {
                case 'ArrowDown':
                case 'KeyJ':
                    event.preventDefault();
                    move(1);
                    break;
                case 'ArrowUp':
                case 'KeyK':
                    event.preventDefault();
                    move(-1);
                    break;
                // DEF-21: эти четыре клавиши раньше вообще не были обработаны, хотя
                // список горячих клавиш обещал навигацию по ленте.
                case 'Home':
                    event.preventDefault();
                    moveTo(0);
                    break;
                case 'End':
                    event.preventDefault();
                    moveTo(filtered.length - 1);
                    break;
                case 'PageUp':
                    event.preventDefault();
                    move(-pageStep());
                    break;
                case 'PageDown':
                    event.preventDefault();
                    move(pageStep());
                    break;
                case 'Enter':
                    if (selected) {
                        event.preventDefault();
                        openOriginal(selected);
                    }
                    break;
                case 'KeyM':
                    event.preventDefault();
                    if (selected) {
                        void (selected.status === 'READ' ? markUnread(selected) : markRead(selected));
                    }
                    break;
                case 'KeyF':
                    event.preventDefault();
                    if (selected) {
                        void loadFullText(selected);
                    }
                    break;
                case 'KeyR':
                    event.preventDefault();
                    void refreshAll();
                    break;
                case 'KeyD':
                case 'Delete':
                    event.preventDefault();
                    if (selected) {
                        void deleteItem(selected);
                    }
                    break;
                case 'KeyU':
                    event.preventDefault();
                    void undoDelete();
                    break;
            }
        };

        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [deleteItem, filtered, focusActiveHeadline, loadFullText, markRead, markUnread, move, moveTo, openOriginal, pageStep, refreshAll, search, selected, shortcutsOpen, undoDelete]);

    const headlinesPane = (
        <aside
            id={HEADLINES_PANE_ID}
            className="flex shrink-0 flex-col border-r"
            style={isOutlook
                ? {height: effectiveWidths.content, flexBasis: effectiveWidths.content, fontSize: `${fontScales.headlines}%`}
                : {width: effectiveWidths.headlines, fontSize: `${fontScales.headlines}%`}}
        >
            <div className="flex gap-2 border-b p-2">
                <Input
                    ref={searchRef}
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("reader.search")}
                />
                <Tooltip>
                    <TooltipTrigger asChild>
                        <Button
                            size="icon-sm"
                            variant="outline"
                            aria-label={refreshingAll ? t("reader.refreshing") : t("reader.refresh")}
                            onClick={() => void refreshAll()}
                            disabled={refreshingAll}
                        >
                            <RefreshCw className={cn(refreshingAll && "animate-spin")}/>
                        </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                        <p>{refreshingAll ? t("reader.refreshing") : t("reader.refresh")}</p>
                    </TooltipContent>
                </Tooltip>
                <Button size="sm" variant="outline" onClick={() => setShortcutsOpen(true)} aria-label={t("reader.shortcuts")}>
                    ?
                </Button>
            </div>
            <div className="flex items-center gap-1 border-b px-2 py-1">
                <span className="ml-auto text-xs text-muted-foreground" aria-live="polite">
                    {filtered.length} {t("reader.shown")} / {totalUnread} {t("reader.unread")}
                </span>
            </div>
            <div ref={headlinesListRef} className="grow overflow-y-auto" role="listbox" aria-label={t("reader.headlines")}>
                {rssListError ? (
                    <div className="flex flex-col items-start gap-2 p-3" role="alert">
                        <span className="text-sm text-destructive">{t("reader.loadingError")}</span>
                        <Button size="sm" variant="outline" onClick={reloadList}>{t("common.retry")}</Button>
                    </div>
                ) : headlinesLoading ? (
                    <div className="flex flex-col gap-2 p-3">
                        <span className="text-xs text-muted-foreground" role="status">{t("common.loading")}</span>
                        {/* Rows keep the height of real headlines so the column does not
                            jump when the list arrives (S11-1 measured no layout shift). */}
                        {Array.from({length: 4}, (_, index) => (
                            <Skeleton key={index} aria-hidden="true" className="w-full" style={{height: rowHeights.headlines}}/>
                        ))}
                    </div>
                ) : (
                    filtered.map((item, index) => (
                    <button
                        key={item.id ?? item.link}
                        type="button"
                        role="option"
                        data-rss-option-index={index}
                        aria-selected={item.id === activeId}
                        aria-current={item.id === activeId ? "true" : undefined}
                        tabIndex={index === headlineTabStop ? 0 : -1}
                        onClick={() => void select(item)}
                        style={{minHeight: rowHeights.headlines}}
                        className={cn(
                            "flex w-full gap-2 border-b px-3 py-2 text-left hover:bg-accent",
                            item.id === activeId && "bg-accent",
                            item.status === 'READ' ? "text-muted-foreground" : "font-medium"
                        )}
                    >
                        <FeedIcon
                            src={feedById.get(item.rssUuid)?.icon}
                            name={item.feedName ?? feedById.get(item.rssUuid)?.name}
                            className="mt-0.5"
                        />
                        <span className="min-w-0 grow">
                            <span className="line-clamp-2">{item.title}</span>
                            <span className="mt-1 block text-xs text-muted-foreground">
                                {item.feedName ?? t("reader.unknownFeed")} · {formatDate(item.pubDate)}
                            </span>
                        </span>
                    </button>
                    ))
                )}
            </div>
        </aside>
    );

    // `relative` — не для декора: невидимая aria-live строка внутри RssContent
    // позиционирована абсолютно (sr-only). Без собственного containing block'а её
    // родителем по схеме координат становится body, и на узком экране, где панель
    // контента уехала в горизонтальный скролл читалки, эта строка торчала на x=820
    // и растягивала область прокрутки уже всего документа (DEF-24).
    const contentPane = (
        <main
            id={CONTENT_PANE_ID}
            className="relative grow overflow-y-auto p-4"
            style={{minWidth: MIN_CONTENT_WIDTH, fontSize: `${fontScales.content}%`}}
        >
            {/* Last resort only: the queries no longer throw into this render (they are
                read without suspense), so what can still reach here is a render error of
                the content itself, e.g. while sanitising a malformed description. */}
            <ErrorBoundary
                resetKeys={[activeId]}
                fallbackRender={({ resetErrorBoundary }) => (
                    <div className="flex flex-col items-start gap-2" role="alert">
                        <span className="text-sm text-destructive">{t("reader.errorLoading")}</span>
                        <Button size="sm" variant="outline" onClick={() => resetErrorBoundary()}>{t("common.retry")}</Button>
                    </div>
                )}
            >
                <RssContent
                    rssId={activeId}
                    item={selected}
                    fullText={fullText}
                    fullTextLoading={fullTextLoading}
                    fullTextError={fullTextError}
                    onFullText={loadFullText}
                    onMarkRead={markRead}
                    onMarkUnread={markUnread}
                    onDelete={deleteItem}
                />
            </ErrorBoundary>
        </main>
    );

    const headlinesSeparator = (
        <div
            onPointerDown={onHeadlinesResize}
            onKeyDown={onHeadlinesResizeKey}
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t("reader.resizeHeadlines")}
            aria-controls={HEADLINES_PANE_ID}
            aria-valuenow={Math.round(effectiveWidths.headlines)}
            aria-valuemin={MIN_HEADLINES_WIDTH}
            aria-valuemax={headlinesMax()}
            className="w-1 shrink-0 cursor-col-resize bg-border hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
    );

    const contentSeparator = (
        <div
            onPointerDown={onContentResize}
            onKeyDown={onContentResizeKey}
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label={t("reader.resizeHeadlinesHeight")}
            aria-controls={HEADLINES_PANE_ID}
            aria-valuenow={Math.round(effectiveWidths.content)}
            aria-valuemin={MIN_CONTENT_HEIGHT}
            aria-valuemax={contentMax()}
            className="h-1 shrink-0 cursor-row-resize bg-border hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
        />
    );

    // DEF-24: на узком экране три колонки (минимум 160 + 240 + 240 px) не влезают в
    // вьюпорт в принципе, и flex отдавал всё недостающее панели контента — она сжималась
    // до 32 px (одни отступы), а переполнение уходило в скролл всего документа, из-за чего
    // за правый край уезжала и шапка. Колонки держат свои ширины (min-width у панели
    // контента), а недостающее место добирается горизонтальным скроллом читалки.
    return (
        <div className="flex h-screen overflow-x-auto" data-layout={layout} data-testid="reader-root">
            {/* DEF-51: у приложения не было ни одного заголовка — навигация по ориентирам
                упиралась в пустоту. Заголовок скрыт визуально, колонки он не сдвигает:
                sr-only позиционирует элемент абсолютно. */}
            <h1 className="sr-only">{t("nav.reader")}</h1>
            {showFeeds && (
                <>
                    <aside
                        id={FEEDS_PANE_ID}
                        className="flex shrink-0 flex-col border-r"
                        style={{width: effectiveWidths.feeds, fontSize: `${fontScales.feeds}%`}}
                    >
                    <div className="border-b px-3 py-2 text-sm font-medium">{t("reader.feeds")}</div>
                    <div
                        ref={feedsListRef}
                        className="grow overflow-y-auto"
                        role="listbox"
                        aria-label={t("reader.feeds")}
                        onKeyDown={onFeedsKeyDown}
                    >
                        <button
                            type="button"
                            role="option"
                            data-feed-option-index={0}
                            aria-selected={selectedFeed === ALL_FEEDS}
                            tabIndex={feedTabStop === 0 ? 0 : -1}
                            onClick={() => setSelectedFeed(ALL_FEEDS)}
                            className={cn(
                                "flex w-full items-center justify-between border-b px-3 py-2 text-left hover:bg-accent",
                                selectedFeed === ALL_FEEDS && "bg-accent"
                            )}
                        >
                            <span>{t("reader.allFeeds")}</span>
                            <span className="text-xs text-muted-foreground">{totalUnread}</span>
                        </button>
                        {feedsLoading && (
                            <div className="flex flex-col gap-2 p-3">
                                <span className="text-xs text-muted-foreground" role="status">
                                    {t("reader.feeds")}: {t("common.loading")}
                                </span>
                                {Array.from({length: 3}, (_, index) => (
                                    <Skeleton key={index} aria-hidden="true" className="h-8 w-full"/>
                                ))}
                            </div>
                        )}
                        {userConfigError && (
                            <div className="flex flex-col items-start gap-2 p-3" role="alert">
                                <span className="text-sm text-destructive">{t("reader.feedsError")}</span>
                                <Button size="sm" variant="outline" onClick={reloadUserConfig}>{t("common.retry")}</Button>
                            </div>
                        )}
                        {feeds.map((feed, index) => (
                            <button
                                key={feed.uuid}
                                type="button"
                                role="option"
                                data-feed-option-index={index + 1}
                                aria-selected={selectedFeed === feed.uuid}
                                tabIndex={feedTabStop === index + 1 ? 0 : -1}
                                onClick={() => setSelectedFeed(feed.uuid)}
                                className={cn(
                                    "flex w-full items-center justify-between border-b px-3 py-2 text-left hover:bg-accent",
                                    selectedFeed === feed.uuid && "bg-accent"
                                )}
                            >
                                <span className="flex items-center gap-2 truncate">
                                    <FeedIcon src={feed.icon} name={feed.name}/>
                                    {/* DEF-31: имя обрезается `truncate`, а без `title` полное
                                        имя узнать нельзя — тултип с полным значением. */}
                                    <span className="truncate" title={feed.name}>{feed.name}</span>
                                </span>
                                <span className="text-xs text-muted-foreground">{feed.unread}</span>
                            </button>
                        ))}
                    </div>
                    </aside>
                    <div
                        onPointerDown={onFeedsResize}
                        onKeyDown={onFeedsResizeKey}
                        role="separator"
                        tabIndex={0}
                        aria-orientation="vertical"
                        aria-label={t("reader.resizeFeeds")}
                        aria-controls={FEEDS_PANE_ID}
                        aria-valuenow={Math.round(effectiveWidths.feeds)}
                        aria-valuemin={MIN_FEEDS_WIDTH}
                        aria-valuemax={feedsMax()}
                        className="w-1 shrink-0 cursor-col-resize bg-border hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none"
                    />
                </>
            )}

            {isOutlook ? (
                <div className="flex min-w-0 grow flex-col">
                    {headlinesPane}
                    {contentSeparator}
                    {contentPane}
                </div>
            ) : (
                <>
                    {headlinesPane}
                    {headlinesSeparator}
                    {contentPane}
                </>
            )}

            <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
                <DialogContent className="sm:max-w-[425px]">
                    <DialogHeader>
                        <DialogTitle>{t("reader.shortcuts")}</DialogTitle>
                        <DialogDescription>{t("reader.shortcutsDesc")}</DialogDescription>
                    </DialogHeader>
                    {/* DEF-48: список был свёрстан div'ами — скринридер не получал ни строк,
                        ни колонок (kbdRows: 0 в §16.4). Клавиша объявлена строковым
                        заголовком (th scope="row"), действие — ячейкой той же строки. */}
                    <table className="w-full text-sm">
                        <tbody>
                            {SHORTCUTS.map((shortcut) => (
                                <tr key={shortcut.keys} className="border-b">
                                    <th scope="row" className="py-1 text-left font-mono font-normal">
                                        {shortcut.keys}
                                    </th>
                                    <td className="py-1 text-right text-muted-foreground">{shortcut.label}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </DialogContent>
            </Dialog>
        </div>
    );
}

export const Component = RssListPage;
