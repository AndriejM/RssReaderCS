import { Suspense } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Component as RssListPage } from "@/features/rss-list/rss-list.page.tsx";
import { LayoutSwitcher } from "@/shared/ui/components/layout/layout-switcher.tsx";
import * as api from "@/shared/api/api.ts";
import { useAppConfigStore } from "@/shared/storage/app-config-store.ts";
import { useRssContentStore } from "@/shared/storage/rss-content-store.ts";
import { useRssListAllStore } from "@/shared/storage/rss-list-all-store.ts";
import { useSettingsStore } from "@/shared/storage/settings-store.ts";
import { userConfigStore } from "@/shared/storage/user-config-store.ts";
import type { AppConfig, RssFullText, RssItem, UserConfig } from "@/shared/model/types.ts";

const { toastMock, currentSettings, saveUserSettingsInner } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
  currentSettings: {
    language: "en",
    layout: "three",
    readTtlDays: 7,
    firstFeedDone: true,
    fontScales: { feeds: 100, headlines: 100, content: 100 },
    columnWidths: { feeds: 220, headlines: 420 },
    rowHeights: { headlines: 0, content: 320 },
  },
  saveUserSettingsInner: vi.fn(async () => undefined),
}));

vi.mock("@/shared/api/api.ts", () => ({
    getRssListByUser: vi.fn(() => async () => [...items]),
    setStatusRssRead: vi.fn(),
    markRssRead: vi.fn(),
    markRssUnread: vi.fn(),
    deleteRssItem: vi.fn(),
    restoreRssItem: vi.fn(),
    getRssFullText: vi.fn(),
    refreshAllFeeds: vi.fn(() => async () => undefined),
    getRssById: vi.fn(),
    getRssUnreadCount: vi.fn(() => async () => ({ unread: items.length })),
    getAppConfig: vi.fn(async () => appConfig),
    saveAppConfig: vi.fn(),
    setCurrentUser: vi.fn(),
    getUserConfigById: vi.fn(() => async () => userConfig),
    saveUserConfig: vi.fn(),
    getUserSettingsById: vi.fn(() => async () => ({ ...currentSettings })),
    saveUserSettingsById: vi.fn(() => saveUserSettingsInner),
}));

vi.mock("sonner", () => ({
  toast: toastMock,
}));

// DEF-81: детерминированный краш рендера для тестов барьера панели контента.
// "CRASH-MARKER" заставляет сам парсер бросить исключение — sanitize/parse вызываются
// внутри рендера RssContent, поэтому падение ловит внешний барьер страницы. "CRASH-CHILD"
// возвращает элемент, который бросает уже при рендере — его ловит внутренний барьер панели.
vi.mock("html-react-parser", async (importOriginal) => {
  const actual = await importOriginal<typeof import("html-react-parser")>();
  const { createElement } = await import("react");
  function Boom(): never {
    throw new Error("DEF-81: item body crashed during render");
  }
  return {
    ...actual,
    default: (html: string) => {
      if (typeof html === "string" && html.includes("CRASH-MARKER")) {
        throw new Error("DEF-81: malformed description crashed the parser");
      }
      if (typeof html === "string" && html.includes("CRASH-CHILD")) {
        return createElement(Boom);
      }
      return actual.default(html);
    },
  };
});

function item(overrides: Partial<RssItem> = {}): RssItem {
  return {
    id: 1,
    userId: 1,
    groupUuid: "g1",
    rssUuid: "f1",
    status: "NEW",
    link: "https://a.example/1",
    title: "Alpha news",
    pubDate: "2026-11-01T10:00:00Z",
    feedName: "Feed One",
    itemPayload: { title: "Alpha news", link: "https://a.example/1", pubDate: "", description: "alpha body" },
    ...overrides,
  };
}

const items: RssItem[] = [
  item(),
  item({
    id: 2,
    rssUuid: "f2",
    link: "https://b.example/2",
    title: "Beta story",
    pubDate: "2026-11-02T10:00:00Z",
    feedName: "Feed Two",
    itemPayload: { title: "Beta story", link: "https://b.example/2", pubDate: "", description: "beta body" },
  }),
  item({
    id: 3,
    rssUuid: "f2",
    status: "READ",
    link: "https://b.example/3",
    title: "Gamma old",
    pubDate: "2026-10-20T10:00:00Z",
    feedName: "Feed Two",
    itemPayload: { title: "Gamma old", link: "https://b.example/3", pubDate: "", description: "gamma body" },
  }),
];

const appConfig: AppConfig = {
  id: 1,
  appConfigPayload: {
    defaultUserId: 1,
    daysForSetRead: 3,
    daysForCleanRssItems: 7,
    isSetClickedRssToRead: false,
  },
};

const userConfig: UserConfig = {
  id: 1,
  userName: "user",
  userConfigPayload: {
    defaultCronExpression: "0 0/30 * * * *",
    groups: [
      {
        uuid: "g1",
        name: "News",
        rssConfigs: [
          { uuid: "f1", name: "Feed One", url: "https://a.example/feed", refreshCronExpression: "" },
          { uuid: "f2", name: "Feed Two", url: "https://b.example/feed", refreshCronExpression: "" },
        ],
      },
    ],
  },
};

function renderPage() {
  render(
    <Suspense fallback={<div>loading-page</div>}>
      <LayoutSwitcher />
      <RssListPage />
    </Suspense>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // Фейковые поповеры (DEF-11) вешаются на body мимо монтирования — снимать их нужно
  // и после упавшего теста, иначе они переходят в следующий.
  document.querySelectorAll("[data-h-test-popover]").forEach((n) => n.remove());

  useRssListAllStore.setState({ userId: 1 });
  useRssListAllStore.getState().getRssList.setValue(items);
  useAppConfigStore.getState().appConfig.setValue(appConfig);
  useSettingsStore.setState({ userId: 1 });
  currentSettings.layout = "three";
  // Размеры колонок меняются тестами на ресайз (DEF-9) — возвращать эталон.
  currentSettings.columnWidths = { feeds: 220, headlines: 420 };
  currentSettings.rowHeights = { headlines: 0, content: 320 };
  useSettingsStore.getState().getUserSettings.setValue({ ...currentSettings });
  userConfigStore.getState().getUserConfig.setValue(userConfig);
  useRssContentStore.setState({ rssId: null });
  useRssContentStore.getState().rss.setValue(null);
  vi.mocked(api.getRssById).mockImplementation(async (id: number) => items.find((i) => i.id === id) ?? items[0]);
});

describe("reader page", () => {
  it("renders feeds with unread counters and headlines freshest first", async () => {
    renderPage();

    expect(await screen.findByText("All feeds")).toBeInTheDocument();
    expect(screen.getByText("Feed One")).toBeInTheDocument();
    expect(screen.getByText("Feed Two")).toBeInTheDocument();

    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    const options = [...headlines.querySelectorAll('[role="option"]')];
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining("Beta story"),
      expect.stringContaining("Alpha news"),
      expect.stringContaining("Gamma old"),
    ]);
  });

  it("exposes the full feed name as a title when the feed column truncates it", async () => {
    // DEF-31: имя фида обрезается `truncate`, а `title` нет — полное имя узнать нельзя.
    // Обрезку и переполнение меряет харнес def31-long-feed-name.js в Chrome,
    // юнит-тест закрепляет сам атрибут.
    renderPage();

    const feeds = within(await screen.findByRole("listbox", { name: "Feeds" }));
    const option = feeds.getByRole("option", { name: /Feed One/ });
    const nameSpan = [...option.querySelectorAll("span")].find((s) => s.textContent === "Feed One");

    expect(nameSpan).toHaveAttribute("title", "Feed One");
  });

  it("selects a headline on click and shows it in the content panel", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("option", { name: /Alpha news/ }));

    expect(await screen.findByRole("link", { name: "https://a.example/1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark read" })).toBeInTheDocument();
  });

  it("shows the no-description placeholder when the selected item has no description", async () => {
    // DEF-17: плейсхолдер рендерился лишь когда запись вообще не выбрана — у записи
    // с пустым описанием панель молчала (только ссылка и тулбар).
    const emptyItem = item({
      id: 4,
      rssUuid: "f1",
      link: "https://a.example/4",
      title: "Delta empty",
      pubDate: "2026-11-03T10:00:00Z",
      feedName: "Feed One",
      itemPayload: { title: "Delta empty", link: "https://a.example/4", pubDate: "", description: "" },
    });
    useRssListAllStore.getState().getRssList.setValue([...items, emptyItem]);
    vi.mocked(api.getRssById).mockImplementation(async (id: number) =>
      id === 4 ? emptyItem : items.find((i) => i.id === id) ?? items[0],
    );

    renderPage();
    fireEvent.click(await screen.findByRole("option", { name: /Delta empty/ }));

    expect(await screen.findByText("No description available")).toBeInTheDocument();
  });

  it("shows the selected item's title as a heading in the content panel", async () => {
    // DEF-22: панель рендерила только ссылку на источник и HTML описания — заголовок
    // был виден лишь в колонке заголовков и в sr-only aria-live строке. Теперь title
    // живёт и в опции, и в heading'е панели, поэтому запросы по заголовкам в тестах
    // скоупятся на role=option (барьеры и клики — findByRole("option", …)).
    renderPage();

    fireEvent.click(await screen.findByRole("option", { name: /Alpha news/ }));

    const heading = await screen.findByRole("heading", { name: "Alpha news" });
    expect(document.getElementById("reader-content-pane")).toContainElement(heading);
    // Видимый заголовок, а не дубль в sr-only-строке (видимость в jsdom не измерить —
    // проверяем класс; живую видимость меряет харнес def22-content-title.js).
    expect(heading.className).not.toMatch(/sr-only/);
  });

  it("does not keep the previous item's content while the new one loads", async () => {
    // DEF-75: updateRssId не сбрасывал value контент-стора — панель показывала
    // предыдущую запись (заголовок и описание), пока не приходил новый
    // GET /rss/rss/{id}. Здесь новый GET висит (deferred), как медленный бэкенд.
    renderPage();
    // Начальная запись (Beta — самая свежая в ленте) загружена: она и есть
    // «предыдущая», от которой панель должна отвязаться при переключении.
    await screen.findByRole("heading", { name: "Beta story" });

    let releaseAlpha!: (item: RssItem) => void;
    const alphaGate = new Promise<RssItem>((resolve) => {
      releaseAlpha = resolve;
    });
    vi.mocked(api.getRssById).mockImplementation(async (id: number) =>
      id === 1 ? alphaGate : items.find((i) => i.id === id) ?? items[0],
    );

    fireEvent.click(screen.getByRole("option", { name: /Alpha news/ }));

    // Пока новый GET в полёте, панель не имеет права показывать предыдущую запись.
    await waitFor(() => {
      const pane = document.getElementById("reader-content-pane") as HTMLElement;
      expect(within(pane).queryByRole("heading", { name: "Beta story" })).not.toBeInTheDocument();
    });

    releaseAlpha(items[0]);
    expect(await screen.findByRole("heading", { name: "Alpha news" })).toBeInTheDocument();
  });

  it("adds rel and target to links inside the description", async () => {
    // DEF-18: DOMPurify не добавляет rel/target — ссылка из HTML-описания открывалась
    // в той же вкладке, и целевая страница получала window.opener. Ссылка источника
    // (RssLink) оба атрибута всегда имела; живую проверку меряет харнес
    // def18-desc-links.js.
    const linkItem = item({
      id: 5,
      rssUuid: "f1",
      link: "https://a.example/5",
      title: "Epsilon links",
      pubDate: "2026-11-04T10:00:00Z",
      feedName: "Feed One",
      itemPayload: {
        title: "Epsilon links",
        link: "https://a.example/5",
        pubDate: "",
        description: 'read <a href="https://example.org/post">the post</a> now',
      },
    });
    useRssListAllStore.getState().getRssList.setValue([...items, linkItem]);
    vi.mocked(api.getRssById).mockImplementation(async (id: number) =>
      id === 5 ? linkItem : items.find((i) => i.id === id) ?? items[0],
    );

    renderPage();
    fireEvent.click(await screen.findByRole("option", { name: /Epsilon links/ }));

    const pane = document.getElementById("reader-content-pane") as HTMLElement;
    const anchor = await waitFor(() => {
      const a = pane.querySelector('a[href="https://example.org/post"]');
      if (!a) throw new Error("description anchor not rendered");
      return a as HTMLElement;
    });
    expect(anchor).toHaveAttribute("rel", "noopener noreferrer");
    expect(anchor).toHaveAttribute("target", "_blank");
  });

  it("marks an item read once when the same headline is double-clicked", async () => {
    // DEF-23: второй клик двойного клика шёл вторым PUT, пока первый ещё в полёте —
    // список держит устаревший NEW до перечитывания после invalidate(), поэтому одной
    // проверки status не мало. PUT намеренно не разрешается (как pending в тесте отмены
    // full-text ниже): защита обязана держать, пока запрос в полёте. Живую проверку
    // меряет харнес def23-double-click.js.
    appConfig.appConfigPayload.isSetClickedRssToRead = true;
    try {
      const putInFlight = new Promise<void>(() => undefined);
      vi.mocked(api.setStatusRssRead).mockImplementation(() => putInFlight);

      renderPage();
      const option = await screen.findByRole("option", { name: /Alpha news/ });
      fireEvent.click(option);
      fireEvent.click(option);

      expect(api.setStatusRssRead).toHaveBeenCalledTimes(1);
    } finally {
      appConfig.appConfigPayload.isSetClickedRssToRead = false;
    }
  });

  it("navigates headlines with arrow keys", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.keyDown(window, { key: "ArrowDown", code: "ArrowDown" });
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Alpha news/ })).toHaveAttribute("aria-selected", "true");
    });

    fireEvent.keyDown(window, { key: "ArrowUp", code: "ArrowUp" });
    await waitFor(() => {
      expect(screen.getByRole("option", { name: /Beta story/ })).toHaveAttribute("aria-selected", "true");
    });
  });

  it("marks the selected item read via the m key", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.keyDown(window, { key: "m", code: "KeyM" });

    await waitFor(() => expect(api.markRssRead).toHaveBeenCalledWith(2));
    expect(api.markRssUnread).not.toHaveBeenCalled();
  });

  // DEF-11: содержимое поповера (селектор пользователя, диалог) живёт порталом вне шелла,
  // и пока фокус там, клавиатура принадлежит поповеру. Собственный список читалки —
  // role=listbox без data-state, поэтому он под этот признак не попадает (см. тест выше).
  function mountPopover() {
    const content = document.createElement("div");
    content.dataset.hTestPopover = "1";
    content.setAttribute("role", "listbox");
    content.setAttribute("data-state", "open");
    const option = document.createElement("div");
    option.setAttribute("role", "option");
    option.textContent = "DEFAULT";
    content.appendChild(option);
    document.body.appendChild(content);
    return option;
  }

  it("keeps reader hotkeys silent while a popover owns the keyboard", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const option = mountPopover();
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    fireEvent.keyDown(option, { key: "Enter", code: "Enter" });
    fireEvent.keyDown(option, { key: "ArrowDown", code: "ArrowDown" });
    fireEvent.keyDown(option, { key: "m", code: "KeyM" });

    expect(openSpy).not.toHaveBeenCalled();
    expect(api.markRssRead).not.toHaveBeenCalled();
    expect(screen.getByRole("option", { name: /Beta story/ })).toHaveAttribute("aria-selected", "true");
    openSpy.mockRestore();
  });

  it("does not steal focus from an open popover on Escape", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const option = mountPopover();
    option.tabIndex = -1;
    option.focus();

    fireEvent.keyDown(option, { key: "Escape", code: "Escape" });

    expect(document.activeElement).toBe(option);
  });

  it("marks a read item unread via the content button", async () => {
    renderPage();

    fireEvent.click(await screen.findByRole("option", { name: /Gamma old/ }));

    const button = await screen.findByRole("button", { name: "Mark unread" });
    fireEvent.click(button);

    await waitFor(() => expect(api.markRssUnread).toHaveBeenCalledWith(3));
  });

  it("deletes the selected item via the d key and offers undo", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.keyDown(window, { key: "d", code: "KeyD" });

    await waitFor(() => expect(api.deleteRssItem).toHaveBeenCalledWith(2));
    await waitFor(() => expect(toastMock).toHaveBeenCalledWith(
      "Item deleted",
      expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
    ));

    const undoCall = toastMock.mock.calls.find((call) => call[1]?.action?.onClick);
    undoCall![1].action.onClick();
    await waitFor(() => expect(api.restoreRssItem).toHaveBeenCalledWith(2));
  });

  it("undoes the last delete via the u key", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.keyDown(window, { key: "d", code: "KeyD" });
    await waitFor(() => expect(api.deleteRssItem).toHaveBeenCalledWith(2));

    fireEvent.keyDown(window, { key: "u", code: "KeyU" });

    await waitFor(() => expect(api.restoreRssItem).toHaveBeenCalledWith(2));
  });

  it("filters headlines by search words", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.change(screen.getByPlaceholderText("Search..."), { target: { value: "alpha" } });

    expect(await screen.findByRole("option", { name: /Alpha news/ })).toBeInTheDocument();
    // Страж фильтра скоуплен в список заголовков: панель может ещё держать старый
    // заголовок (updateRssId не сбрасывает value контент-стора до прихода нового
    // GET /rss/rss/{id}) — вне списка он не при чём.
    expect(within(screen.getByRole("listbox", { name: "Headlines" })).queryByText("Beta story")).not.toBeInTheDocument();
    expect(screen.queryByText("Gamma old")).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Search..."), { target: { value: "" } });

    expect(await screen.findByRole("option", { name: /Beta story/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Gamma old/ })).toBeInTheDocument();
  });

  it("restores the selected feed and headline after remount", async () => {
    const first = render(
      <Suspense fallback={<div>loading-page</div>}>
        <RssListPage />
      </Suspense>,
    );

    fireEvent.click(await screen.findByText("Feed One"));
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /Alpha news/ })).toHaveAttribute("aria-selected", "true"),
    );

    first.unmount();
    renderPage();

    expect(await screen.findByRole("option", { name: /Alpha news/ })).toBeInTheDocument();
    // Заголовок «Beta story» в панели может ещё висеть старым (updateRssId не сбрасывает
    // value контент-стора до прихода нового GET /rss/rss/{id}) — поэтому страж фильтра
    // скоуплен в список заголовков и под waitFor (восстановление выбора асинхронно).
    await waitFor(() =>
      expect(within(screen.getByRole("listbox", { name: "Headlines" })).queryByText("Beta story")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /Alpha news/ })).toHaveAttribute("aria-selected", "true"),
    );
  });

  it("keeps the selected feed filter in three and outlook layouts", async () => {
    renderPage();

    fireEvent.click(await screen.findByText("Feed One"));
    await waitFor(() => expect(within(screen.getByRole("listbox", { name: "Headlines" })).queryByText("Beta story")).not.toBeInTheDocument());

    currentSettings.layout = "outlook";
    fireEvent.click(screen.getByRole("button", { name: "Outlook" }));
    await waitFor(() => expect(saveUserSettingsInner).toHaveBeenCalled());

    expect(await screen.findByTestId("reader-root")).toHaveAttribute("data-layout", "outlook");
    expect(screen.getByRole("option", { name: /Alpha news/ })).toBeInTheDocument();
    expect(within(screen.getByRole("listbox", { name: "Headlines" })).queryByText("Beta story")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /All feeds/ }));
    expect(await screen.findByRole("option", { name: /Beta story/ })).toBeInTheDocument();

    currentSettings.layout = "split";
    await new Promise((r) => setTimeout(r, 700));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    await waitFor(() => expect(saveUserSettingsInner).toHaveBeenCalledTimes(2));

    expect(await screen.findByTestId("reader-root")).toHaveAttribute("data-layout", "split");
    expect(screen.getByRole("option", { name: /Alpha news/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Beta story/ })).toBeInTheDocument();
  });

  it("filters headlines when selecting a feed in outlook layout", async () => {
    currentSettings.layout = "outlook";
    useSettingsStore.getState().getUserSettings.setValue({ ...currentSettings });
    renderPage();

    await screen.findByRole("option", { name: /Beta story/ });
    fireEvent.click(within(screen.getByRole("listbox", { name: "Feeds" })).getByRole("option", { name: /Feed Two/ }));

    await waitFor(() => expect(screen.queryByText("Alpha news")).not.toBeInTheDocument());
    expect(screen.getByRole("option", { name: /Beta story/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Gamma old/ })).toBeInTheDocument();
  });

  it("switches layout and hides panels accordingly", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    currentSettings.layout = "outlook";
    fireEvent.click(screen.getByRole("button", { name: "Outlook" }));

    await waitFor(() => expect(saveUserSettingsInner).toHaveBeenCalled());
    expect(await screen.findByTestId("reader-root")).toHaveAttribute("data-layout", "outlook");
    expect(screen.getByRole("listbox", { name: "Feeds" })).toBeInTheDocument();
    expect(await screen.findByText("beta body")).toBeInTheDocument();
    expect(document.querySelector('[role="separator"][aria-orientation="horizontal"]')).toBeInTheDocument();

    currentSettings.layout = "split";
    await new Promise((r) => setTimeout(r, 700));
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    await waitFor(() => expect(saveUserSettingsInner).toHaveBeenCalledTimes(2));

    expect(await screen.findByTestId("reader-root")).toHaveAttribute("data-layout", "split");
    expect(screen.queryByRole("listbox", { name: "Feeds" })).not.toBeInTheDocument();
  });

  it("drops a full-text answer of an item that is no longer selected", async () => {
    const deferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => {
        resolve = r;
      });
      return { promise, resolve };
    };
    const fullText = (id: number, text: string): RssFullText => ({
      id,
      link: `https://a.example/${id}`,
      title: `Item ${id}`,
      text,
      paragraphs: 1,
      truncated: false,
    });
    const slow = deferred<RssFullText>();
    const fast = deferred<RssFullText>();
    vi.mocked(api.getRssFullText).mockImplementation((id: number) => (id === 1 ? slow.promise : fast.promise));

    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    // Item 1 starts loading full text...
    fireEvent.click(screen.getByRole("option", { name: /Alpha news/ }));
    fireEvent.keyDown(window, { key: "f", code: "KeyF" });
    await waitFor(() =>
      expect(api.getRssFullText).toHaveBeenCalledWith(1, expect.objectContaining({ signal: expect.anything() })),
    );

    // ...then the user moves to item 2, which answers first.
    fireEvent.click(screen.getByRole("option", { name: /Beta story/ }));
    fireEvent.keyDown(window, { key: "f", code: "KeyF" });
    await waitFor(() => expect(api.getRssFullText).toHaveBeenCalledTimes(2));

    fast.resolve(fullText(2, "beta full text"));
    slow.resolve(fullText(1, "alpha full text"));

    expect(await screen.findByText("beta full text")).toBeInTheDocument();
    expect(screen.queryByText("alpha full text")).not.toBeInTheDocument();
  });

  it("cancels the running full-text request when another item is selected", async () => {
    const pending = new Promise<RssFullText>(() => undefined);
    vi.mocked(api.getRssFullText).mockImplementation(() => pending);

    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.click(screen.getByRole("option", { name: /Alpha news/ }));
    fireEvent.keyDown(window, { key: "f", code: "KeyF" });
    await waitFor(() => expect(api.getRssFullText).toHaveBeenCalledTimes(1));

    const signal = vi.mocked(api.getRssFullText).mock.calls[0][1]?.signal;
    expect(signal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole("option", { name: /Beta story/ }));

    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("shows an empty feed list instead of crashing when there is no user config", async () => {
    // `setState`, not `setValue`: leo-query compares the new value against the value the
    // query was created with, so now that the query starts from `initialValue: null`
    // (DEF-72) a `setValue(null)` looks like a no-op and leaves the fixture in place.
    userConfigStore.setState((s) => ({
      getUserConfig: {...s.getUserConfig, value: null, error: undefined, isLoading: false, __needsLoad: false},
    }));

    renderPage();

    expect(await screen.findByTestId("reader-root")).toBeInTheDocument();
    const feeds = within(screen.getByRole("listbox", { name: "Feeds" }));
    expect(feeds.getByRole("option", { name: /All feeds/ })).toBeInTheDocument();
    expect(feeds.queryByRole("option", { name: /Feed One/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Beta story/ })).toBeInTheDocument();
  });

  it("shows an error with retry in the headlines column when the list query fails, keeping feeds alive", async () => {
    // The error state leo-query leaves behind after its retries are exhausted: no
    // value, an error, and no pending load — the page must render it, not crash (DEF-38).
    useRssListAllStore.setState((s) => ({
      getRssList: { ...s.getRssList, value: undefined, error: new Error("boom"), isLoading: false, __needsLoad: false },
    }));

    renderPage();

    expect(await screen.findByText("Could not load headlines.")).toBeInTheDocument();
    // DEF-39: feed navigation comes from the user config query and survives the failure.
    const feeds = within(screen.getByRole("listbox", { name: "Feeds" }));
    expect(feeds.getByText("Feed One")).toBeInTheDocument();
    expect(feeds.getByText("Feed Two")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("option", { name: /Beta story/ })).toBeInTheDocument();
    expect(screen.queryByText("Could not load headlines.")).not.toBeInTheDocument();
  });

  it("shows an error with retry in the feeds column when the user config query fails, keeping headlines alive", async () => {
    userConfigStore.setState((s) => ({
      getUserConfig: { ...s.getUserConfig, value: null, error: new Error("boom"), isLoading: false, __needsLoad: false },
    }));

    renderPage();

    const feeds = within(screen.getByRole("listbox", { name: "Feeds" }));
    expect(await feeds.findByText("Could not load feeds.")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Beta story/ })).toBeInTheDocument();

    fireEvent.click(feeds.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(feeds.queryByText("Could not load feeds.")).not.toBeInTheDocument());
    expect(feeds.getByText("Feed One")).toBeInTheDocument();
  });

  it("shows an error with retry in the content panel when the item query fails, keeping the list alive", async () => {
    // The rssId is pre-set so selecting the first headline does not re-trigger the
    // query and mask the error state before it can be asserted.
    useRssContentStore.setState({ rssId: 2 });
    useRssContentStore.setState((s) => ({
      rss: { ...s.rss, value: null, error: new Error("boom"), isLoading: false, __needsLoad: false },
    }));

    renderPage();

    expect(await screen.findByText("Error loading ...")).toBeInTheDocument();
    // DEF-40: only the content panel failed — the headline list is intact.
    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    expect(headlines.querySelectorAll('[role="option"]')).toHaveLength(3);
  });

  it("recovers the content panel when the selection moves away from an item whose description crashed the render (DEF-81)", async () => {
    // S4-15: у барьера панели контента не было resetKeys — после краша рендера панель
    // навсегда оставалась на fallback для всех последующих записей до перезагрузки
    // страницы. Краш имитируется броском парсера на маркере: sanitize/parse идут внутри
    // рендера RssContent, поэтому падение ловит внешний барьер страницы.
    const crashItem = item({
      id: 4,
      rssUuid: "f1",
      link: "https://a.example/4",
      title: "Delta broken",
      pubDate: "2026-10-19T10:00:00Z",
      feedName: "Feed One",
      itemPayload: { title: "Delta broken", link: "https://a.example/4", pubDate: "", description: "<p>CRASH-MARKER</p>" },
    });
    useRssListAllStore.getState().getRssList.setValue([...items, crashItem]);
    vi.mocked(api.getRssById).mockImplementation(async (id: number) =>
      id === 4 ? crashItem : items.find((i) => i.id === id) ?? items[0],
    );

    renderPage();
    fireEvent.click(await screen.findByRole("option", { name: /Delta broken/ }));
    expect(await screen.findByText("Error loading ...")).toBeInTheDocument();

    // Переход на здоровую запись обязан вернуть панель — на HEAD она залипает.
    fireEvent.click(screen.getByRole("option", { name: /Alpha news/ }));
    expect(await screen.findByRole("link", { name: "https://a.example/1" })).toBeInTheDocument();
  });

  it("recovers the content panel when the item body crashed inside the panel boundary (DEF-81)", async () => {
    // Тот же дефект на внутреннем барьере: краш при рендере тела записи (парсер
    // возвращает элемент, который бросает) ловит собственный барьер панели. RssContent
    // при этом остаётся смонтирован, но без resetKeys барьер залипает навсегда.
    const crashItem = item({
      id: 4,
      rssUuid: "f1",
      link: "https://a.example/4",
      title: "Delta broken",
      pubDate: "2026-10-19T10:00:00Z",
      feedName: "Feed One",
      itemPayload: { title: "Delta broken", link: "https://a.example/4", pubDate: "", description: "<p>CRASH-CHILD</p>" },
    });
    useRssListAllStore.getState().getRssList.setValue([...items, crashItem]);
    vi.mocked(api.getRssById).mockImplementation(async (id: number) =>
      id === 4 ? crashItem : items.find((i) => i.id === id) ?? items[0],
    );

    renderPage();
    fireEvent.click(await screen.findByRole("option", { name: /Delta broken/ }));
    expect(await screen.findByText("Error loading ...")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /Alpha news/ }));
    expect(await screen.findByRole("link", { name: "https://a.example/1" })).toBeInTheDocument();
  });

  it("shows a loading state in the headlines column while the list is still loading", async () => {
    // DEF-36: until the first answer the column rendered nothing at all, so a slow
    // GET /rss/list looked like a broken, empty reader. `initialValue: []` (DEF-72)
    // means the value is already an empty array, so isLoading has to be consulted too.
    useRssListAllStore.setState((s) => ({
      getRssList: {...s.getRssList, value: [], error: undefined, isLoading: true, __needsLoad: false},
    }));

    renderPage();

    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    expect(await within(headlines).findByText("Loading...")).toBeInTheDocument();
    expect(headlines.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(0);
    expect(headlines.querySelectorAll('[role="option"]')).toHaveLength(0);
  });

  it("shows a loading state in the feeds column while the user config is still loading", async () => {
    userConfigStore.setState((s) => ({
      getUserConfig: {...s.getUserConfig, value: null, error: undefined, isLoading: true, __needsLoad: false},
    }));

    renderPage();

    const feeds = within(screen.getByRole("listbox", { name: "Feeds" }));
    expect(await feeds.findByText(/Feeds: Loading/)).toBeInTheDocument();
    expect(feeds.getByRole("option", { name: /All feeds/ })).toBeInTheDocument();
    expect(feeds.queryByText("Feed One")).not.toBeInTheDocument();
  });

  it("keeps loaded headlines on screen while the list revalidates in the background", async () => {
    // The other half of DEF-36: isLoading is true for a background revalidation as well,
    // and placeholders must not flash over data that is already rendered.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    useRssListAllStore.setState((s) => ({getRssList: {...s.getRssList, isLoading: true}}));

    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    await waitFor(() => expect(headlines.querySelectorAll('[role="option"]')).toHaveLength(3));
    expect(headlines.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
    expect(within(headlines).queryByText("Loading...")).not.toBeInTheDocument();
  });

  it("exposes the column splitters as keyboard-accessible separators", async () => {
    // DEF-6 / DEF-50: the separators were pointer-only — role=separator with no
    // tabindex and no aria-value*, and the feeds one had no accessible name at all.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });
    const headlines = screen.getByRole("separator", { name: "Resize headlines column" });

    expect(feeds).toHaveAttribute("tabindex", "0");
    expect(feeds).toHaveAttribute("aria-orientation", "vertical");
    expect(feeds).toHaveAttribute("aria-valuemin", "160");
    expect(feeds).toHaveAttribute("aria-valuenow", "220");
    expect(feeds).toHaveAttribute("aria-controls", "reader-feeds-pane");
    expect(headlines).toHaveAttribute("tabindex", "0");
    expect(headlines).toHaveAttribute("aria-controls", "reader-headlines-pane");
    expect(Number(headlines.getAttribute("aria-valuemax"))).toBeGreaterThan(Number(headlines.getAttribute("aria-valuemin")));
  });

  it("resizes the feeds column with the arrow keys and saves once", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });

    fireEvent.keyDown(feeds, { key: "ArrowRight" });

    expect(feeds).toHaveAttribute("aria-valuenow", "236");
    expect(document.getElementById("reader-feeds-pane")).toHaveStyle({width: "236px"});
    // Held-down arrow must not put a PUT on the wire for every keypress.
    expect(saveUserSettingsInner).not.toHaveBeenCalled();

    await waitFor(() => expect(saveUserSettingsInner).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(saveUserSettingsInner.mock.calls)).toContain('"feeds":236');
  });

  it("clamps keyboard resizing to the range and ignores unrelated keys", async () => {
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });

    fireEvent.keyDown(feeds, { key: "Home" });
    expect(feeds).toHaveAttribute("aria-valuenow", "160");

    fireEvent.keyDown(feeds, { key: "ArrowLeft" });
    expect(feeds).toHaveAttribute("aria-valuenow", "160");

    fireEvent.keyDown(feeds, { key: "a" });
    expect(feeds).toHaveAttribute("aria-valuenow", "160");
  });

  it("gives the reader a heading and landmarks", async () => {
    // DEF-51: the app had no heading at all and the reader had no main landmark, so
    // landmark navigation had nothing to jump between.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    expect(screen.getByRole("heading", { level: 1, name: "Reader" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(screen.getAllByRole("complementary")).toHaveLength(2);
  });

  it("announces the opened item in the content panel", async () => {
    // DEF-60: the panel changed silently — there was no aria-live anywhere, so a
    // screen reader only heard the «shown / unread» counter of the headlines column.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.click(within(screen.getByRole("listbox", { name: "Headlines" })).getByRole("option", { name: /Beta story/ }));

    const live = await screen.findByText("Opened: Beta story");
    expect(live).toHaveAttribute("aria-live", "polite");
  });

  it("moves focus to the headline selected with the arrow keys", async () => {
    // DEF-60: arrows changed aria-selected but left the focus where it was, so the
    // new item was never announced. Roving focus instead of aria-activedescendant.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    fireEvent.keyDown(window, { key: "ArrowDown", code: "ArrowDown" });

    const option = await screen.findByRole("option", { name: /Alpha news/ });
    await waitFor(() => expect(option).toHaveAttribute("aria-selected", "true"));
    expect(option).toHaveFocus();
  });

  it("keeps the content panel room when the feeds column is resized to its maximum", async () => {
    // DEF-9: the upper limit was the window width, so the feeds column could swallow
    // the whole reader — and the broken width was saved and came back after a reload.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });

    fireEvent.keyDown(feeds, { key: "End" });

    const max = Number(feeds.getAttribute("aria-valuemax"));
    expect(feeds).toHaveAttribute("aria-valuenow", String(max));
    // За максимумом обязаны остаться минимумы колонок заголовков и контента.
    expect(max).toBeGreaterThan(Number(feeds.getAttribute("aria-valuemin")));
    const viewport = document.documentElement.clientWidth || window.innerWidth;
    expect(viewport - max).toBeGreaterThanOrEqual(240 + 240);
    expect(document.getElementById("reader-content-pane")).toBeInTheDocument();
  });

  it("clamps a stored column width that no longer fits the window", async () => {
    // DEF-9: ширина, сохранённая до появления верхнего предела, не должна возвращать
    // сломанную раскладку при следующей загрузке.
    currentSettings.columnWidths = { feeds: 4000, headlines: 420 };
    useSettingsStore.getState().getUserSettings.setValue({ ...currentSettings });
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });
    const max = Number(feeds.getAttribute("aria-valuemax"));
    expect(feeds).toHaveAttribute("aria-valuenow", String(max));
    expect(document.getElementById("reader-feeds-pane")).toHaveStyle({width: `${max}px`});
  });

  it("jumps to the last and the first headline with End and Home", async () => {
    // DEF-21: Home/End были не обработаны — выделение стояло на месте.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const headlines = screen.getByRole("listbox", { name: "Headlines" });

    fireEvent.keyDown(window, { key: "End", code: "End" });
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Gamma old"));

    fireEvent.keyDown(window, { key: "Home", code: "Home" });
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Beta story"));
  });

  it("pages through the headlines with PageDown and PageUp", async () => {
    // DEF-21. В jsdom у колонки нулевая высота, поэтому «страница» — одна строка;
    // размер страницы по высоте колонки меряется браузерным харнессом.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const headlines = screen.getByRole("listbox", { name: "Headlines" });

    fireEvent.keyDown(window, { key: "PageDown", code: "PageDown" });
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Alpha news"));

    fireEvent.keyDown(window, { key: "PageUp", code: "PageUp" });
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Beta story"));
  });

  it("does not move the headline selection when a splitter handles Home", async () => {
    // Home/End теперь и хоткеи ленты, и клавиши разделителя (DEF-6). Разделитель
    // зовёт preventDefault — глобальный хоткеи не должен отработать поверх ресайза.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    fireEvent.keyDown(window, { key: "ArrowDown", code: "ArrowDown" });
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Alpha news"));

    const feeds = screen.getByRole("separator", { name: "Resize feeds column" });
    fireEvent.keyDown(feeds, { key: "Home" });

    expect(feeds).toHaveAttribute("aria-valuenow", "160");
    expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Alpha news");
  });

  it("returns the focus to the headlines list when Esc clears the search", async () => {
    // DEF-10: Esc чистил поиск и ронял фокус в <body> — у списка не было на что вернуться.
    // Цель — ВЫБРАННАЯ опция, а не «та же позиция»: позиция выбранной записи в
    // отфильтрованном списке и в полном разная (в браузере это дало фокус не на той
    // строке), поэтому индекс берём по activeId уже после применения фильтра.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    const search = screen.getByPlaceholderText("Search...");

    fireEvent.click(await screen.findByRole("option", { name: /Gamma old/ }));
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Gamma old"));

    search.focus();
    fireEvent.change(search, { target: { value: "gamma" } });
    await waitFor(() => expect(headlines.querySelectorAll('[role="option"]')).toHaveLength(1));

    fireEvent.keyDown(search, { key: "Escape" });

    await waitFor(() => expect(search).toHaveValue(""));
    await waitFor(() => expect(headlines.querySelector('[aria-selected="true"]')).toHaveFocus());
    expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Gamma old");
  });

  it("keeps one tab stop per list", async () => {
    // DEF-53: каждая строка была Tab-остановкой — 46…118 нажатий до панели контента.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const feedsList = screen.getByRole("listbox", { name: "Feeds" });
    const headlinesList = screen.getByRole("listbox", { name: "Headlines" });

    for (const list of [feedsList, headlinesList]) {
      const stops = [...list.querySelectorAll<HTMLElement>('[role="option"]')].filter((option) => option.tabIndex === 0);
      expect(stops).toHaveLength(1);
    }
    // Точка входа — выбранная опция.
    expect(headlinesList.querySelector('[aria-selected="true"]')).toHaveAttribute("tabindex", "0");
    expect(feedsList.querySelector('[aria-selected="true"]')).toHaveAttribute("tabindex", "0");
  });

  it("walks the feeds list with the arrow keys without touching the headlines", async () => {
    // DEF-53: у колонки фидов не было ни стрелочной навигации, ни roving focus.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });
    const feedsList = screen.getByRole("listbox", { name: "Feeds" });
    const headlines = screen.getByRole("listbox", { name: "Headlines" });
    const options = () => [...feedsList.querySelectorAll<HTMLElement>('[role="option"]')];
    options()[0].focus();

    fireEvent.keyDown(feedsList, { key: "ArrowDown" });

    await waitFor(() => expect(options()[1]).toHaveFocus());
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    // Стрелка осталась в колонке фидов: лента не прокрутилась (фильтр — Feed One,
    // активная запись в нём одна).
    expect(headlines.querySelectorAll('[role="option"]')).toHaveLength(1);
    expect(headlines.querySelector('[aria-selected="true"]')).toHaveTextContent("Alpha news");
  });

  it("scrolls the reader sideways instead of squeezing the content panel on a narrow screen", async () => {
    // DEF-24: три колонки (минимум 160 + 240 + 240 px) в 375 px не влезают в принципе.
    // Flex отдавал всё недостающее панели контента — она сжималась до 32 px (одни
    // отступы), а переполнение уходило в скролл всего документа. jsdom layout не
    // считает, поэтому проверяем сами ограничения, которые их держат: у читалки есть
    // свой горизонтальный скролл, у панели контента — нижняя граница ширины.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    expect(screen.getByTestId("reader-root")).toHaveClass("overflow-x-auto");
    expect(screen.getByRole("main")).toHaveStyle({minWidth: "240px"});
  });

  it("keeps the content panel a containing block for its visually hidden live region", async () => {
    // DEF-24: aria-live строка в rss-content.tsx позиционирована абсолютно (sr-only).
    // Без containing block'а её координаты считаются от body, и на узком экране она
    // торчала на x=820 — то есть растягивала область прокрутки уже всего документа.
    renderPage();
    await screen.findByRole("option", { name: /Beta story/ });

    expect(screen.getByRole("main")).toHaveClass("relative");
  });
});
