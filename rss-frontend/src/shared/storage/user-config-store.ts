import {type Effect, effect, hook, type Query, query} from "leo-query";
import {create} from "zustand";
import type {UserConfig} from "@/shared/model/types.ts";
import {
  getUserConfigById,
  saveUserConfig
} from "@/shared/api/api.ts";

export interface UserConfigStore {
  getUserConfig: Query<UserConfigStore, UserConfig | null>;
  saveUserConfig: Effect<UserConfigStore, [UserConfig]>;
  userId: number | null;
  updateUserId: (userId: number) => void;
}

export const userConfigStore = create<UserConfigStore>((set, get) => ({
  // Same guard as in rss-list-all-store.ts (DEF-72): without an initial value the query
  // runs once with userId=null and the real run is swallowed by the 300 ms debounce,
  // which would leave the feeds column with nothing but «All feeds».
  getUserConfig: query(getUserConfigById(get), (s) => [s.saveUserConfig, s.userId], {initialValue: null}),
  saveUserConfig: effect(saveUserConfig),
  userId: null,
  updateUserId: (userId: number) => set(() => ({ userId: userId }))
}));

export const userConfigStoreAsync = hook(userConfigStore);
// Non-suspense variant: the feeds column is built from this query, so the reader reads
// through it to keep feed navigation alive when anything else fails (DEF-39).
export const userConfigStoreValue = hook(userConfigStore, false);