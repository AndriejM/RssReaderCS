import {useCallback, useEffect, useRef} from "react";
import {getRssUnreadCount} from "@/shared/api/api.ts";

const POLL_INTERVAL_MS = 60_000;

function applyTitle(unread: number) {
  document.title = unread > 99 ? "(99+) RssReader" : unread > 0 ? `(${unread}) RssReader` : "RssReader";
}

export function useUnreadBadge(userId: number | null) {
  const activeRef = useRef(true);
  // DEF-5: StrictMode дважды вызывает эффект при монтировании (effect → cleanup →
  // effect). Читалка монтируется уже после app-config, поэтому userId известен с
  // первого прогона эффекта, и немедленный fetch уходил дважды на каждую загрузку
  // (замер: def5-unread-dup.js — два запроса с одинаковой меткой времени). Guard
  // привязан к userId: смена пользователя и повторный монтаж (новый экземпляр
  // компонента, ref снова null) обязаны запрашивать счётчик заново.
  const fetchedForRef = useRef<number | null>(null);

  useEffect(() => {
    activeRef.current = true;
    return () => {
      activeRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!userId) {
      return;
    }
    try {
      const {unread} = await getRssUnreadCount(() => ({userId}))();
      if (activeRef.current) {
        applyTitle(unread);
      }
    } catch {
      // ignore polling errors
    }
  }, [userId]);

  useEffect(() => {
    if (!userId) {
      applyTitle(0);
      fetchedForRef.current = null;
      return;
    }
    if (fetchedForRef.current !== userId) {
      fetchedForRef.current = userId;
      void refresh();
    }
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [userId, refresh]);

  return refresh;
}
