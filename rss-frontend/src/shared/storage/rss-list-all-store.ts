import {type Effect, effect, hook, type Query, query} from "leo-query";
import {create} from "zustand";
import type {RssItem} from "@/shared/model/types.ts";
import {getRssListByUser, setStatusRssRead} from "@/shared/api/api.ts";

export interface RssListAllStore {
  getRssList: Query<RssListAllStore, RssItem[]>;
  setRssStatus: Effect<RssListAllStore, [number]>;
  userId: number | null;
  updateUserId: (userId: number) => void;
}

export const useRssListAllStore = create<RssListAllStore>((set, get) => ({
  // `initialValue` is what keeps the list loading at all (DEF-72). Without it the query
  // fires as soon as the reader mounts, i.e. while GET /app-config/get is still in flight
  // and `userId` is still null — the fetch then answers instantly with an empty array and
  // no request. The real load, triggered a moment later when `updateUserId` moves the
  // dependency, falls inside leo-query's 300 ms debounce window (trigger() returns the
  // promise of the previous run instead of starting a new one) and is silently dropped:
  // the reader stays empty with no error. An initial value stops the mount-time run, so
  // the first real run is the one that already knows the user.
  getRssList: query(getRssListByUser(get), (s) => [s.setRssStatus, s.userId], {initialValue: []}),
  setRssStatus: effect(setStatusRssRead),
  userId: null,
  updateUserId: (userId: number) => set(() => ({ userId: userId })),
}));

export const useRssListAllStoreAsync = hook(useRssListAllStore);
// Non-suspense variant: a failed GET /rss/list must show an error with a retry in the
// headlines column, not throw the whole reader into the route error element (DEF-38).
export const useRssListAllStoreValue = hook(useRssListAllStore, false);