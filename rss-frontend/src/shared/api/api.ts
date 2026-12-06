import axios, {type AxiosRequestConfig, type AxiosResponse} from 'axios';
import { CONFIG } from "@/shared/config.ts";
import type {
  AppConfig,
  FeedExport,
  FeedImportResult,
  RssConfigDto,
  RssFullText,
  RssItem,
  RssRefreshAllResult,
  RssRefreshResult,
  RssReadCount,
  RssUnreadCount,
  User,
  UserConfig,
  UserSettingsPayload,
} from "@/shared/model/types.ts";

// A request without a timeout never settles while the backend is stuck, so its XHR,
// its response body and the error leo-query records for it stay reachable forever.
const REQUEST_TIMEOUT_MS = 20_000;

// Create an instance of axios with some default configuration
const apiClient = axios.create({
  // VITE_API_BASE_URL with a localhost:8080 fallback — see shared/config.ts
  baseURL: CONFIG.API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: REQUEST_TIMEOUT_MS,
});

/**
 * API failure that carries only the status, the message and a short label.
 *
 * Never let the raw AxiosError escape: it keeps the request config, the
 * XMLHttpRequest and the parsed response body alive, and leo-query appends every
 * failure it ever saw to `query.errors` without a limit. Repeated failures of a big
 * request (`/rss/list` returns thousands of items) therefore grew the heap until the
 * tab and the machine ran out of memory.
 */
export class ApiError extends Error {
  readonly status: number | null;
  readonly kind: 'http' | 'timeout' | 'network' | 'cancelled' | 'unknown';
  readonly url: string;

  constructor(message: string, kind: ApiError['kind'], status: number | null, url: string) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.url = url;
  }
}

const toApiError = (error: unknown, method: string, url: string): ApiError => {
  // A cancelled request is expected (see `signal` in apiRequest): the caller has
  // already moved on, so it is neither logged nor reported to the user.
  if (axios.isCancel(error)) {
    return new ApiError('Request cancelled', 'cancelled', null, url);
  }
  if (axios.isAxiosError(error)) {
    const status = error.response?.status ?? null;
    const kind = status !== null ? 'http' as const
      : error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' ? 'timeout' as const
      : 'network' as const;
    // Only the summary: dumping the error object serialises the whole response into
    // the console, which DevTools and remote debugging keep as separate entries.
    console.error(`api ${method} ${url} failed: ${kind}${status !== null ? ` ${status}` : ''}`);
    return new ApiError(error.message, kind, status, url);
  }
  const message = error instanceof Error ? error.message : String(error);
  console.error(`api ${method} ${url} failed: ${message}`);
  return new ApiError(message, 'unknown', null, url);
};

// Define a generic API function
type UserIdGetter = () => { userId: number | null };

/**
 * Spring serialises a `null` return value as HTTP 200 with an empty body, and axios
 * hands that body over as `""`. `"" ?? fallback` keeps the empty string, so a record
 * the server does not have used to win over the real one downstream (DEF-58).
 */
const emptyBodyAsNull = <T>(data: T): T | null =>
  data === null || data === undefined || data === "" ? null : data;

export const apiRequest = async <T = unknown, P = unknown>(
  url: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  data?: P,
  config?: AxiosRequestConfig,
): Promise<T> => {
  try {
    const response: AxiosResponse<T> = await apiClient({
      method,
      url,
      data,
      ...config,
    });
    //console.log("response:" + JSON.stringify(response));
    return await response.data;
  } catch (error: unknown) {
    throw toApiError(error, method, url);
  }
};

/**
 * GET of a single record. Both an empty body and, since the backend started answering
 * correctly, a 404 mean "there is no such record" — the caller gets `null` instead of
 * a failed query, so a stale id cannot take the whole page down (DEF-58, DEF-70).
 */
const apiRequestOne = async <T>(url: string, config?: AxiosRequestConfig): Promise<T | null> => {
  try {
    return emptyBodyAsNull(await apiRequest<T>(url, "GET", undefined, config));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null;
    }
    throw error;
  }
};

export const getAppConfig = () => {
  return apiRequest<AppConfig>("/app-config/get", "GET");
}

export const setCurrentUser = (userId: number) => {
  return apiRequest<void>(`/app-config/set-current-user/${userId}`, "GET");
}
export const saveAppConfig = (appConfig: AppConfig) => {
  return apiRequest<void, AppConfig>("/app-config/save", "POST", appConfig);
}
export const getUser = () => {
  return apiRequest<User[]>("/user/find", "GET");
}
export const createUser = (user: User) => {
  return apiRequest<void, User>("/user/create", "POST", user);
}
export const updateUser = (user: User) => {
  return apiRequest<void, User>("/user/update", "PUT", user);
}
export const deleteUser = (userId: number) => {
  return apiRequest<void, void>(`/user-config/delete/${userId}`, "DELETE");
}
export const getUserConfig = () => {
  return apiRequest<UserConfig[]>("/user-config/find", "GET");
}
export const getUserConfigById = (get: UserIdGetter) => async () => {
  const userId = get().userId;
  if (!userId) {return null}
  return await apiRequestOne<UserConfig>(`/user-config/find/${userId}`);
}
export const saveUserConfig = (userConfig: UserConfig) => {
  return apiRequest<void, UserConfig>("/user-config/save", "POST", userConfig);
}
export const getUserSettings = (userId: number) => {
  return apiRequest<UserSettingsPayload>(`/user-config/${userId}/settings`, "GET");
}
export const saveUserSettings = (userId: number, settings: UserSettingsPayload) => {
  return apiRequest<UserSettingsPayload, UserSettingsPayload>(`/user-config/${userId}/settings`, "PUT", settings);
}
export const getUserSettingsById = (get: UserIdGetter) => async () => {
  const userId = get().userId;
  if (!userId) {return null}
  return await apiRequestOne<UserSettingsPayload>(`/user-config/${userId}/settings`);
}
export const saveUserSettingsById = (get: UserIdGetter) => async (settings: UserSettingsPayload) => {
  const userId = get().userId;
  if (!userId) {return}
  await apiRequest<UserSettingsPayload, UserSettingsPayload>(`/user-config/${userId}/settings`, "PUT", settings);
}
export const getRssListByUser = (get: UserIdGetter) => async () => {
  const userId = get().userId;
  if (!userId) {return []}
  return await apiRequest<RssItem[]>(`/rss/list/${userId}`, "GET");
}
export const getRssListByUserAndGroup = (userId: number, groupUuid: string) => {
  return apiRequest<RssItem[]>(`/rss/list/${userId}/${groupUuid}`, "GET");
}
export const getRssUnreadCount = (get: UserIdGetter) => async () => {
  const userId = get().userId;
  if (!userId) {return {unread: 0}}
  return await apiRequest<RssUnreadCount>(`/rss/unread-count/${userId}`, "GET");
}
export const getRssById = (itemId: number) => {
  return apiRequestOne<RssItem>(`/rss/rss/${itemId}`);
}
export const setStatusRssRead = async (itemId: number) => {
  await apiRequest<RssItem, number>(`/rss/rss/${itemId}/set-status-read`, "PUT");
}

export const markRssRead = (itemId: number) => {
  return apiRequest<RssItem, number>(`/rss/rss/${itemId}/mark-read`, "POST");
}

export const markRssUnread = (itemId: number) => {
  return apiRequest<RssItem, number>(`/rss/rss/${itemId}/mark-unread`, "POST");
}

export const deleteRssItem = (itemId: number) => {
  return apiRequest<RssItem, number>(`/rss/rss/${itemId}`, "DELETE");
}

export const restoreRssItem = (itemId: number) => {
  return apiRequest<RssItem, number>(`/rss/rss/${itemId}/restore`, "POST");
}

/** `config.signal` lets the caller drop a full-text request that is no longer wanted. */
export const getRssFullText = (itemId: number, config?: AxiosRequestConfig) => {
  return apiRequest<RssFullText, number>(`/rss/rss/${itemId}/full-text`, "POST", undefined, config);
}

export const refreshFeed = (get: UserIdGetter) => async (rssUuid: string) => {
  const userId = get().userId;
  if (!userId) {return null}
  return await apiRequest<RssRefreshResult, void>(`/rss/refresh/${userId}/${rssUuid}`, "POST");
}

export const refreshAllFeeds = (get: UserIdGetter) => async () => {
  const userId = get().userId;
  if (!userId) {return null}
  return await apiRequest<RssRefreshAllResult, void>(`/rss/refresh-all/${userId}`, "POST");
}

export const listFeeds = (userId: number) => {
  return apiRequest<RssConfigDto[]>(`/feeds/${userId}`, "GET");
}

export const exportFeeds = (userId: number) => {
  return apiRequest<FeedExport>(`/feeds/export/${userId}`, "GET");
}

export const importFeeds = (userId: number, feedExport: FeedExport) => {
  return apiRequest<FeedImportResult, FeedExport>(`/feeds/import/${userId}`, "POST", feedExport);
}

export const forgetReadMarkers = (userId: number) => {
  return apiRequest<string, void>(`/read-markers/${userId}`, "DELETE");
}

/**
 * Число прочитанных записей, которые «Забыть прочитанное» вернёт в ленту. Диалог
 * подтверждения показывает его до операции, поэтому счётчик отдельный (GET), а не
 * ответ самого DELETE.
 */
export const getReadCount = (userId: number) => {
  return apiRequest<RssReadCount>(`/rss/read-count/${userId}`, "GET");
}
