import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GroupView } from "@/features/settings/group-view.tsx";
import * as api from "@/shared/api/api.ts";
import type { RssRefreshResult } from "@/shared/model/types.ts";
import { userConfigStore } from "@/shared/storage/user-config-store.ts";
import useConfirmationStore from "@/shared/storage/confirmation-store.ts";

const { toastMock, userConfig } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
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
            {
              uuid: "f1",
              name: "Feed One",
              url: "http://127.0.0.1:9/feed.xml",
              refreshCronExpression: "",
            },
          ],
        },
      ],
    },
  },
}));

vi.mock("@/shared/api/api.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/api/api.ts")>()),
  refreshFeed: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: toastMock }));

const group = userConfig.userConfigPayload.groups[0];
const feed = group.rssConfigs[0];

/** Бэкенд присылает `error: null`, хотя тип описывает его как необязательную строку. */
const refreshResult = (
  over: Partial<Omit<RssRefreshResult, "error">> & { error?: string | null },
): RssRefreshResult => ({
  ok: true,
  busy: false,
  rssUuid: feed.uuid,
  name: feed.name,
  added: 0,
  skipped: 0,
  seen: 0,
  notModified: false,
  ...over,
} as RssRefreshResult);

beforeEach(() => {
  vi.clearAllMocks();
  userConfigStore.getState().getUserConfig.setValue(userConfig);
  useConfirmationStore.setState({
    open: false,
    title: null,
    description: null,
    cancelLabel: null,
    actionLabel: null,
    onAction: () => {},
    onCancel: () => {},
  });
});

describe("group view feed refresh", () => {
  it("names the feed and the reason the backend reported", async () => {
    // DEF-16: причина из DTO должна доходить до тоста, а не прятаться за заглушкой.
    vi.mocked(api.refreshFeed).mockReturnValue(async () => refreshResult({
      ok: false,
      error: "Could not connect to 127.0.0.1:9 (Connection refused: connect)",
    }));

    render(<GroupView group={group} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load now" }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith(
      "Feed One: Could not connect to 127.0.0.1:9 (Connection refused: connect)",
    ));
  });

  it("falls back to the generic text when the backend sends no reason", async () => {
    vi.mocked(api.refreshFeed).mockReturnValue(async () => refreshResult({
      ok: false,
      error: null,
    }));

    render(<GroupView group={group} />);
    fireEvent.click(await screen.findByRole("button", { name: "Load now" }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("Feed One failed."));
  });

  it("shows the stored reason in the health badge tooltip", async () => {
    const failing = {
      ...group,
      rssConfigs: [{
        ...feed,
        lastErrorAt: "2026-12-03T14:08:44.9762148",
        lastErrorCode: "CONNECT_ERROR",
        lastErrorMessage: "Could not connect to 127.0.0.1:9",
      }],
    };

    render(<GroupView group={failing} />);

    const badge = await screen.findByText("Error");
    await userEvent.hover(badge);

    expect(await screen.findByText("Could not connect to 127.0.0.1:9")).toBeInTheDocument();
  });
});

describe("group view long values", () => {
  // DEF-31: длинные имя/URL растягивали таблицу до 2230 px в контейнере 1398 px,
  // `title` не было нигде — полное значение недоступно. Обрезку и переполнение
  // меряет харнес def31-long-feed-name.js в Chrome, юнит-тест закрепляет атрибуты.
  it("truncates long feed name and URL and exposes them as cell titles", async () => {
    const longName = "HARNESS DEF-31 " + "D".repeat(80);
    const longUrl = "http://127.0.0.1:8081/def31.xml?" + "U".repeat(120);
    const wide = {
      ...group,
      rssConfigs: [{ ...feed, name: longName, url: longUrl }],
    };

    render(<GroupView group={wide} />);

    const nameCell = (await screen.findByText(longName)).closest("td");
    expect(nameCell).toHaveAttribute("title", longName);

    const urlCell = screen.getByText(longUrl).closest("td");
    expect(urlCell).toHaveAttribute("title", longUrl);
  });
});

describe("group view delete confirmation", () => {
  // DEF-32: диалог подтверждения удаления обязан содержать имя удаляемого объекта —
  // у удаления профиля имя уже есть (profile.deleteDesc с {name}), у фида/группы не было.
  it("names the feed in the delete RSS confirmation", async () => {
    render(<GroupView group={group} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove RSS config" }));

    const state = useConfirmationStore.getState();
    expect(state.open).toBe(true);
    expect(state.description).toContain(feed.name);
  });

  it("names the group in the delete group confirmation", async () => {
    render(<GroupView group={group} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove group" }));

    const state = useConfirmationStore.getState();
    expect(state.open).toBe(true);
    expect(state.description).toContain(group.name);
  });
});

describe("group view load-now tooltip (DEF-76)", () => {
  // DEF-76: кнопка «Загрузить фид» отключается на время обновления
  // (disabled={refreshingUuid === uuid}), а TooltipTrigger asChild висит на самой
  // кнопке. Disabled-кнопка несёт disabled:pointer-events-none и прозрачна для
  // указателя, поэтому тултип во время обновления не открывается (механика DEF-28,
  // §61). Триггер обязан быть на обёртке span вокруг кнопки (паттерн Radix для
  // disabled-триггеров). jsdom не воспроизводит подавление pointer-событий у
  // disabled-контролов в Chrome, поэтому тест закрепляет структуру правки:
  // триггер — обёртка, а не сама кнопка. Живое поведение меряет харнес
  // .e2e-fixtures/def76-loadnow-tooltip.js.
  it("puts the load-now button behind a wrapper tooltip trigger while refreshing", async () => {
    // refreshFeed возвращает промис, который никогда не резолвится, — кнопка
    // остаётся disabled на всё время проверки.
    vi.mocked(api.refreshFeed).mockReturnValue(
      async () => new Promise<RssRefreshResult>(() => {}),
    );

    render(<GroupView group={group} />);
    const loadNow = await screen.findByRole("button", { name: "Load now" });
    fireEvent.click(loadNow);

    await waitFor(() => expect(loadNow).toBeDisabled());

    const trigger = loadNow.closest('[data-slot="tooltip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.tagName).toBe("SPAN");
  });
});
