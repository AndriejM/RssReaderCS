import { Suspense } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserSettings } from "@/features/settings/user-settings.tsx";
import { useAppConfigStore } from "@/shared/storage/app-config-store.ts";
import { useSettingsStore } from "@/shared/storage/settings-store.ts";
import { ThemeProvider } from "@/shared/ui/components/theme/theme-provider.tsx";
import { setLanguage } from "@/shared/i18n/i18n.ts";

const { toastMock, appConfig, settingsEn, saveImpl } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
  }),
  appConfig: {
    id: 1,
    appConfigPayload: {
      defaultUserId: 1,
      daysForSetRead: 3,
      daysForCleanRssItems: 7,
      isSetClickedRssToRead: false,
    },
  },
  settingsEn: {
    language: "en",
    layout: "three",
    readTtlDays: 7,
    firstFeedDone: true,
    sound: false,
    soundVolume: 50,
    showMessage: true,
    fontScales: { feeds: 100, headlines: 100, content: 100 },
    columnWidths: { feeds: 220, headlines: 420 },
    rowHeights: { headlines: 72, content: 320 },
  },
  // saveUserSettingsById — каррированная фабрика: стор зовёт saveUserSettingsById(get)(settings).
  saveImpl: vi.fn(async (settings: unknown) => settings),
}));

vi.mock("@/shared/api/api.ts", () => ({
  getAppConfig: vi.fn(async () => appConfig),
  saveAppConfig: vi.fn(),
  setCurrentUser: vi.fn(),
  getUserSettingsById: vi.fn(() => async () => settingsEn),
  saveUserSettingsById: vi.fn(() => saveImpl),
  getUserConfigById: vi.fn(() => async () => null),
  saveUserConfig: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: toastMock }));

/** jsdom не знает matchMedia, а ThemeProvider подписывается на схему ОС (DEF-3). */
function stubMatchMedia() {
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation(() => ({
    matches: false,
    media: "",
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

/**
 * DEF-25: тост об успехе выходил на ПРЕДЫДУЩЕЙ локали.
 *
 * `t` из useI18n() замкнут на язык рендера, в котором нажали «Сохранить», а
 * setLanguage меняет язык только следующим рендером — сообщение нужно резолвить
 * по языку, который только что применился.
 */
const renderSettings = () =>
  render(
    <ThemeProvider>
      <Suspense fallback={null}>
        <UserSettings />
      </Suspense>
    </ThemeProvider>,
  );

const changeLanguage = async (user: ReturnType<typeof userEvent.setup>, code: string) => {
  await user.click(screen.getByRole("combobox", { name: "Language" }));
  await user.click(await screen.findByRole("option", { name: code }));
};

beforeEach(() => {
  vi.clearAllMocks();
  stubMatchMedia();
  setLanguage("en");
  useAppConfigStore.getState().appConfig.setValue(appConfig);
  useSettingsStore.setState({ userId: 1 });
  useSettingsStore.getState().getUserSettings.setValue(settingsEn);
});

afterEach(() => {
  setLanguage("en");
  vi.unstubAllGlobals();
});

describe("user settings (DEF-25)", () => {
  it("greets the saved settings in the language that was just applied", async () => {
    const user = userEvent.setup();
    renderSettings();

    await changeLanguage(user, "UK");
    await user.click(await screen.findByRole("button", { name: "Write" }));

    await vi.waitFor(() => expect(toastMock.success).toHaveBeenCalled());
    expect(toastMock.success).toHaveBeenCalledWith("Налаштування збережено.");
  });

  it("keeps the failure toast on the language the form is still showing", async () => {
    saveImpl.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderSettings();

    await changeLanguage(user, "UK");
    await user.click(await screen.findByRole("button", { name: "Write" }));

    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    // Язык не применился (запрос упал) — подписи и тост остаются на текущем.
    expect(toastMock.error).toHaveBeenCalledWith("Could not save settings.");
  });
});
