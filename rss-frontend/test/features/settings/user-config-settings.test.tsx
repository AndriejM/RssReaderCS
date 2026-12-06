import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserConfigSettings } from "@/features/settings/user-config-settings.tsx";
import { useAppConfigStore } from "@/shared/storage/app-config-store.ts";
import { userConfigStore } from "@/shared/storage/user-config-store.ts";
import { useRssListAllStore } from "@/shared/storage/rss-list-all-store.ts";

const { appConfig, userConfig } = vi.hoisted(() => ({
  appConfig: {
    id: 1,
    appConfigPayload: {
      defaultUserId: 1,
      daysForSetRead: 3,
      daysForCleanRssItems: 7,
      isSetClickedRssToRead: false,
    },
  },
  userConfig: {
    id: 1,
    userName: "user",
    userConfigPayload: {
      defaultCronExpression: "",
      groups: [
        {
          uuid: "g1",
          name: "News",
          rssConfigs: [
            { uuid: "f1", name: "Feed One", url: "https://a.example/feed", refreshCronExpression: "" },
          ],
        },
        {
          uuid: "g2",
          name: "Archive",
          rssConfigs: [
            { uuid: "f2", name: "Feed Two", url: "https://b.example/feed", refreshCronExpression: "" },
          ],
        },
      ],
    },
  },
}));

vi.mock("@/shared/api/api.ts", () => {
  const fn = () => vi.fn(async () => undefined);
  return {
    exportFeeds: vi.fn(),
    importFeeds: vi.fn(),
    forgetReadMarkers: vi.fn(),
    getAppConfig: vi.fn(async () => appConfig),
    saveAppConfig: vi.fn(),
    setCurrentUser: vi.fn(),
    getUserConfigById: vi.fn(() => async () => userConfig),
    saveUserConfig: vi.fn(),
    getRssListByUser: vi.fn(fn()),
    setStatusRssRead: vi.fn(),
    getRssById: vi.fn(),
    getUserSettingsById: vi.fn(fn()),
    saveUserSettingsById: vi.fn(),
    createUser: vi.fn(),
    getUser: vi.fn(fn()),
    refreshFeed: vi.fn(),
  };
});

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), {
  success: vi.fn(), error: vi.fn(), warning: vi.fn(),
}) }));

beforeEach(() => {
  vi.clearAllMocks();
  useAppConfigStore.getState().appConfig.setValue(appConfig);
  userConfigStore.getState().getUserConfig.setValue(userConfig);
  userConfigStore.getState().getUserConfig.markStale = vi.fn();
  useRssListAllStore.getState().getRssList.markStale = vi.fn();
  // userId задаётся заранее — как в браузере, где SettingsBootstrap выставляет его до
  // того, как /settings вообще отрендерится. Если оставить userId: null, эффект
  // updateUserId(defaultUserId) меняет зависимости getUserConfig-запроса, и в jsdom
  // запрос зацикливается: воркер vitest умирает по OOM, тест не завершается (§35.6).
  userConfigStore.setState({ userId: 1 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Заголовки групп — это аккордеон-триггеры, их имя совпадает с именем группы. */
async function triggers() {
  const news = await screen.findByRole("button", { name: "News" });
  return { news, archive: screen.getByRole("button", { name: "Archive" }) };
}

describe("user config settings — groups accordion", () => {
  it("expands the first group so its feeds and buttons are in the DOM", async () => {
    // DEF-73: defaultValue был 'item-1' и не совпадал ни с одним value={group.uuid},
    // поэтому GroupView (таблица фидов + кнопки) не рендерился вообще.
    render(<UserConfigSettings />);
    const { news, archive } = await triggers();

    expect(news).toHaveAttribute("aria-expanded", "true");
    expect(archive).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Feed One")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add rss config" })).toBeInTheDocument();
    expect(screen.queryByText("Feed Two")).not.toBeInTheDocument();
  });

  it("keeps one open group and opens the clicked one", async () => {
    render(<UserConfigSettings />);
    const { news, archive } = await triggers();

    fireEvent.click(archive);

    await waitFor(() => expect(archive).toHaveAttribute("aria-expanded", "true"));
    expect(news).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Feed Two")).toBeInTheDocument();
    expect(screen.queryByText("Feed One")).not.toBeInTheDocument();
  });

  it("renders no accordion when the user has no groups", async () => {
    userConfigStore.getState().getUserConfig.setValue({
      ...userConfig,
      userConfigPayload: { ...userConfig.userConfigPayload, groups: [] },
    });

    render(<UserConfigSettings />);

    await waitFor(() => expect(screen.queryByRole("button", { name: "Add group" })).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "News" })).not.toBeInTheDocument();
  });
});
