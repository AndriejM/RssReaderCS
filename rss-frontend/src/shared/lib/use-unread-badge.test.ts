import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getRssUnreadCount } from "@/shared/api/api.ts";
import { useUnreadBadge } from "@/shared/lib/use-unread-badge.ts";

vi.mock("@/shared/api/api.ts", () => ({
  getRssUnreadCount: vi.fn(),
}));

const getRssUnreadCountMock = vi.mocked(getRssUnreadCount);

function unreadResponse(unread: number) {
  return vi.fn(async () => ({ unread }));
}

beforeEach(() => {
  vi.useFakeTimers();
  getRssUnreadCountMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

describe("useUnreadBadge", () => {
  it("polls on mount and reflects the count in document.title", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(7));

    renderHook(() => useUnreadBadge(1));
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("(7) RssReader");
  });

  it("fetches once per user under StrictMode double effect (DEF-5)", async () => {
    // StrictMode в dev-сборке дважды вызывает эффект при монтировании
    // (effect → cleanup → effect). Читалка монтируется уже с userId (app-config
    // приходит раньше ленивого модуля), поэтому немедленный fetch уходил дважды
    // на каждую загрузку — харнес def5-unread-dup.js мерил это в браузере.
    getRssUnreadCountMock.mockReturnValue(unreadResponse(3));

    renderHook(() => useUnreadBadge(1), {wrapper: StrictMode});
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("(3) RssReader");
  });

  it("repeats polling every 60s", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(1));

    renderHook(() => useUnreadBadge(1));
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(2);
  });

  it("caps the badge at 99+", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(150));

    renderHook(() => useUnreadBadge(1));
    await flush();

    expect(document.title).toBe("(99+) RssReader");
  });

  it("clears the title when there is nothing unread", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(0));

    renderHook(() => useUnreadBadge(1));
    await flush();

    expect(document.title).toBe("RssReader");
  });

  it("does not poll without a user and resets the title", async () => {
    document.title = "(5) RssReader";

    renderHook(() => useUnreadBadge(null));
    await flush();

    expect(getRssUnreadCountMock).not.toHaveBeenCalled();
    expect(document.title).toBe("RssReader");
  });

  it("ignores polling errors", async () => {
    getRssUnreadCountMock.mockReturnValue(vi.fn(async () => {
      throw new Error("network down");
    }));

    renderHook(() => useUnreadBadge(1));
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("RssReader");
  });

  it("stops polling after unmount", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(2));

    const { unmount } = renderHook(() => useUnreadBadge(1));
    await flush();
    unmount();
    await vi.advanceTimersByTimeAsync(120_000);
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(1);
  });

  // DEF-43: опрос сравнивает число с предыдущим и при внешнем изменении зовёт
  // onCountChange — читалка перезагружает список, колонка фидов не отстаёт от бейджа.
  it("notifies onCountChange when polling sees the count change", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(7));
    const onCountChange = vi.fn();

    renderHook(() => useUnreadBadge(1, onCountChange));
    await flush();

    // Немедленный fetch при монтировании — не опрос: список уже грузится.
    expect(onCountChange).not.toHaveBeenCalled();

    getRssUnreadCountMock.mockReturnValue(unreadResponse(5));
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(onCountChange).toHaveBeenCalledTimes(1);
    expect(onCountChange).toHaveBeenCalledWith(5);
    expect(document.title).toBe("(5) RssReader");
  });

  it("does not notify on a manual refresh — the page invalidates the list itself", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(7));
    const onCountChange = vi.fn();
    const { result } = renderHook(() => useUnreadBadge(1, onCountChange));
    await flush();

    getRssUnreadCountMock.mockReturnValue(unreadResponse(5));
    // Хук возвращает саму функцию refresh (не объект с полем .refresh).
    await act(async () => {
      await result.current();
    });

    expect(document.title).toBe("(5) RssReader");
    expect(onCountChange).not.toHaveBeenCalled();

    // Следующий опрос сверяется с числом, которое уже применил ручной refresh.
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(onCountChange).not.toHaveBeenCalled();
  });

  it("does not notify when the count did not change", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(7));
    const onCountChange = vi.fn();

    renderHook(() => useUnreadBadge(1, onCountChange));
    await flush();
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(getRssUnreadCountMock).toHaveBeenCalledTimes(2);
    expect(onCountChange).not.toHaveBeenCalled();
  });

  it("does not compare counts across users", async () => {
    getRssUnreadCountMock.mockReturnValue(unreadResponse(7));
    const onCountChange = vi.fn();
    const { rerender } = renderHook(
      ({ userId }: { userId: number | null }) => useUnreadBadge(userId, onCountChange),
      { initialProps: { userId: 1 as number | null } },
    );
    await flush();

    // Немедленный fetch нового пользователя падает — база сравнения должна сброситься,
    // иначе первый опрос сравнил бы число нового пользователя со старым.
    getRssUnreadCountMock.mockReturnValue(
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    rerender({ userId: 2 });
    await flush();

    getRssUnreadCountMock.mockReturnValue(unreadResponse(3));
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();

    expect(onCountChange).not.toHaveBeenCalled();
    expect(document.title).toBe("(3) RssReader");
  });
});
