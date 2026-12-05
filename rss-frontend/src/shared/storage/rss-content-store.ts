import {type Query, hook, query} from "leo-query";
import {create} from "zustand";
import type {RssItem} from "@/shared/model/types.ts";
import {getRssById} from "@/shared/api/api.ts";

export interface RssContentStore {
    rss: Query<RssContentStore, RssItem | null>;
    rssId: number | null;
    updateRssId: (rssId: number | null) => void;
}

export const useRssContentStore = create<RssContentStore>((set, get) => ({
    // refetch, когда меняется rssId
    rss: query(async () => {
        const id = get().rssId;
        if (id === null) {
            return null;
        }
        return await getRssById(id);
    }, (s) => [s.rssId]),
    rssId: null,
    // DEF-75: при смене rssId старый ответ ещё лежал в value — панель показывала
    // предыдущую запись (заголовок и описание), пока не приходил новый
    // GET /rss/rss/{id}. Сбрасываем value/error и снимаем in-flight промис:
    // запоздалый старый ответ не ляжет в value (гонка), а debounce не склеит
    // новый запрос со старым. При неизменном rssId состояние не трогаем — value
    // и так соответствует текущему rssId.
    updateRssId: (rssId: number | null) => set((s) => {
        if (s.rssId === rssId) {
            return { rssId };
        }
        return {
            rssId,
            rss: { ...s.rss, value: undefined, error: undefined, isLoading: false, __trigger: undefined },
        };
    }),
}));

export const useRssContentStoreAsync = hook(useRssContentStore);
// Non-suspense variant: a failed GET /rss/rss/{id} must show an error in the content
// panel only — the headline list has to stay alive (DEF-40).
export const useRssContentStoreValue = hook(useRssContentStore, false);