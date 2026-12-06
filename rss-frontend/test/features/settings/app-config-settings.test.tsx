import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfigSettings } from "@/features/settings/app-config-settings.tsx";
import { useAppConfigStore } from "@/shared/storage/app-config-store.ts";
import { useUserStore } from "@/shared/storage/user-store.ts";
import { setLanguage } from "@/shared/i18n/i18n.ts";
import { saveAppConfig, setCurrentUser } from "@/shared/api/api.ts";

const { toastMock, appConfig, users } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
  appConfig: {
    id: 2,
    appConfigPayload: {
      defaultUserId: 1,
      daysForSetRead: 3,
      daysForCleanRssItems: 4,
      isSetClickedRssToRead: false,
    },
  },
  users: [
    { id: 1, userName: "DEFAULT" },
    { id: 7, userName: "QA" },
  ],
}));

vi.mock("@/shared/api/api.ts", () => ({
  getAppConfig: vi.fn(async () => appConfig),
  saveAppConfig: vi.fn(async () => undefined),
  setCurrentUser: vi.fn(async () => undefined),
  getUser: vi.fn(async () => users),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  updateUser: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: toastMock }));

const renderCard = () =>
  render(
    <Suspense fallback={null}>
      <AppConfigSettings />
    </Suspense>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  setLanguage("en");
  useAppConfigStore.getState().appConfig.setValue(appConfig);
  useUserStore.getState().getUser.setValue(users);
});

afterEach(() => {
  setLanguage("en");
  vi.unstubAllGlobals();
});

describe("AppConfigSettings card (DEF-34)", () => {
  it("shows all four config fields, including the current user", async () => {
    renderCard();

    expect(await screen.findByText("Current user")).toBeInTheDocument();
    expect(screen.getByText("1 · DEFAULT")).toBeInTheDocument();
    expect(screen.getByText("Record retention, days")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("Auto-mark read, days")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("Click marks as read")).toBeInTheDocument();
    expect(screen.getByText("No")).toBeInTheDocument();
    // В подписях строк нет сырых ключей payload.
    const card = screen.getByText("App config").closest("[data-slot='card']");
    expect(card?.textContent).not.toMatch(
      /daysForCleanRssItems|daysForSetRead|isSetClickedRssToRead/,
    );
  });

  it("toasts when the config is saved", async () => {
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByRole("button", { name: "Modify app config" }));
    // Значения по умолчанию валидны (4/3) — диалог можно сразу отправить.
    await user.click(await screen.findByRole("button", { name: "Modify" }));

    await vi.waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith("App config saved."),
    );
    expect(saveAppConfig).toHaveBeenCalledTimes(1);
  });

  it("switches the current user through set-current-user and reloads", async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    renderCard();

    await user.click(await screen.findByRole("button", { name: "Modify app config" }));
    await user.click(await screen.findByRole("combobox", { name: "Current user" }));
    await user.click(await screen.findByRole("option", { name: "7 · QA" }));
    await user.click(screen.getByRole("button", { name: "Modify" }));

    await vi.waitFor(() => expect(setCurrentUser).toHaveBeenCalledWith(7));
    expect(saveAppConfig).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("toasts the error when the save fails", async () => {
    vi.mocked(saveAppConfig).mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderCard();

    await user.click(await screen.findByRole("button", { name: "Modify app config" }));
    await user.click(await screen.findByRole("button", { name: "Modify" }));

    await vi.waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith("Could not save the app config."),
    );
  });
});