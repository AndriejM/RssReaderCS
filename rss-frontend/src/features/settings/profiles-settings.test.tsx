import { Suspense } from "react";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfilesSettings } from "@/features/settings/profiles-settings.tsx";
import { useAppConfigStore } from "@/shared/storage/app-config-store.ts";
import { useUserStore } from "@/shared/storage/user-store.ts";
import { setLanguage } from "@/shared/i18n/i18n.ts";

const { appConfig, users } = vi.hoisted(() => ({
  appConfig: {
    id: 2,
    appConfigPayload: {
      defaultUserId: 1,
      daysForSetRead: 3,
      daysForCleanRssItems: 4,
      isSetClickedRssToRead: true,
    },
  },
  users: [
    { id: 1, userName: "DEFAULT" },
    { id: 2, userName: "QA-Tmp" },
  ],
}));

vi.mock("@/shared/api/api.ts", () => ({
  getUser: vi.fn(async () => users),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  getAppConfig: vi.fn(async () => appConfig),
  saveAppConfig: vi.fn(),
  setCurrentUser: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn() }),
}));

const renderProfiles = () =>
  render(
    <Suspense fallback={null}>
      <ProfilesSettings />
    </Suspense>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  setLanguage("en");
  useUserStore.getState().getUser.setValue(users);
  useAppConfigStore.getState().appConfig.setValue(appConfig);
});

afterEach(() => {
  setLanguage("en");
});

/**
 * DEF-28: тултип «нельзя удалить текущий профиль» не открывался на
 * disabled-кнопке — disabled-кнопка несёт disabled:pointer-events-none и
 * прозрачна для указателя, поэтому Radix Tooltip требует обёртку (span)
 * вокруг disabled-кнопки в качестве триггера.
 *
 * jsdom не воспроизводит подавление pointer-событий у disabled-контролов в
 * Chrome (тот же урок, что DEF-12: нативную валидацию форм jsdom тоже не
 * воспроизводит), поэтому тест закрепляет структуру правки: триггер —
 * обёртка, а не сама кнопка. Живое поведение меряет харнес
 * .e2e-fixtures/def28-disabled-tooltip.js.
 */
describe("profiles settings (DEF-28)", () => {
  it("puts the disabled delete button behind a wrapper tooltip trigger", () => {
    renderProfiles();

    const row = screen.getByText("Current").closest("tr");
    expect(row).not.toBeNull();
    const del = within(row!).getByRole("button", { name: "Delete profile" });
    expect(del).toBeDisabled();

    const trigger = del.closest('[data-slot="tooltip-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger!.tagName).toBe("SPAN");
  });

  it("keeps the delete button of a non-current profile enabled", () => {
    renderProfiles();

    const row = screen.getByText("QA-Tmp").closest("tr");
    expect(row).not.toBeNull();
    const del = within(row!).getByRole("button", { name: "Delete profile" });
    expect(del).toBeEnabled();
  });
});