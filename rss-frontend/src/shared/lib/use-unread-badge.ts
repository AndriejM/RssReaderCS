import {useCallback, useEffect, useRef} from "react";
import {getRssUnreadCount} from "@/shared/api/api.ts";

const POLL_INTERVAL_MS = 60_000;

function applyTitle(unread: number) {
  document.title = unread > 99 ? "(99+) RssReader" : unread > 0 ? `(${unread}) RssReader` : "RssReader";
}

export function useUnreadBadge(userId: number | null, onCountChange?: (unread: number) => void) {
  const activeRef = useRef(true);
  // DEF-5: StrictMode дважды вызывает эффект при монтировании (effect → cleanup →
  // effect). Читалка монтируется уже после app-config, поэтому userId известен с
  // первого прогона эффекта, и немедленный fetch уходил дважды на каждую загрузку
  // (замер: def5-unread-dup.js — два запроса с одинаковой меткой времени). Guard
  // привязан к userId: смена пользователя и повторный монтаж (новый экземпляр
  // компонента, ref снова null) обязаны запрашивать счётчик заново.
  const fetchedForRef = useRef<number | null>(null);
  // DEF-43: последнее применённое к заголовку число. Опрос сверяется с ним: если
  // число на сервере изменилось без действия пользователя (планировщик, API),
  // onCountChange заставляет читалку перезагрузить список — колонка фидов строится
  // из GET /rss/list, своего опроса не имеющего, и без этого она отстаёт от бейджа
  // до следующего действия пользователя.
  const lastUnreadRef = useRef<number | null>(null);
  const onCountChangeRef = useRef(onCountChange);
  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  });

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const fetchUnread = useCallback(async (): Promise<number | null> => {
    if (!userId) {
      return null;
    }
    try {
      const {unread} = await getRssUnreadCount(() => ({userId}))();
      if (activeRef.current) {
        applyTitle(unread);
      }
      return unread;
    } catch {
      // ignore polling errors
      return null;
    }
  }, [userId]);

  // Ручной refresh (действие пользователя): страница сама инвалидирует список,
  // поэтому колбэка нет — иначе каждое действие давало бы второй запрос списка.
  const refresh = useCallback(async () => {
    const unread = await fetchUnread();
    if (unread !== null) {
      lastUnreadRef.current = unread;
    }
  }, [fetchUnread]);

  useEffect(() => {
    if (!userId) {
      applyTitle(0);
      fetchedForRef.current = null;
      lastUnreadRef.current = null;
      return;
    }
    if (fetchedForRef.current !== userId) {
      fetchedForRef.current = userId;
      // Новый пользователь — не сверяем с числом предыдущего.
      lastUnreadRef.current = null;
      void refresh();
    }
    const timer = window.setInterval(async () => {
      const unread = await fetchUnread();
      if (unread === null || !activeRef.current) {
        return;
      }
      const previous = lastUnreadRef.current;
      lastUnreadRef.current = unread;
      if (previous !== null && previous !== unread) {
        onCountChangeRef.current?.(unread);
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [userId, refresh, fetchUnread]);

  return refresh;
}
