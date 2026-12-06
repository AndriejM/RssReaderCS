import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppConfigModify } from "@/features/settings/app-config-modify.tsx";
import useAppConfigModifyStore from "@/shared/storage/appConfig-modify-store.ts";
import { useUserStore } from "@/shared/storage/user-store.ts";
import { setLanguage } from "@/shared/i18n/i18n.ts";

const { users } = vi.hoisted(() => ({
  users: [
    { id: 1, userName: "DEFAULT" },
    { id: 7, userName: "QA" },
  ],
}));

vi.mock("@/shared/api/api.ts", () => ({
  getAppConfig: vi.fn(),
  saveAppConfig: vi.fn(),
  setCurrentUser: vi.fn(),
  getUser: vi.fn(async () => users),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  updateUser: vi.fn(),
}));

const appConfig = {
  id: 2,
  appConfigPayload: {
    defaultUserId: 1,
    daysForSetRead: 3,
    daysForCleanRssItems: 4,
    isSetClickedRssToRead: true,
  },
};

const openDialog = (onAction: (config: unknown) => void) =>
  useAppConfigModifyStore.getState().openAppConfigModify({
    title: "Modify App config",
    description: "description",
    cancelLabel: "Cancel",
    actionLabel: "Modify",
    onAction: onAction as never,
    onCancel: () => {},
    appConfig,
  });

// Диалог рендерится в портал внутри document.body.
const dialog = () => document.body.querySelector("[role='dialog']");
// Сообщение конкретного поля — form-message ближайшего form-item-предка.
const fieldMessage = (input: Element) =>
  input
    .closest("[data-slot='form-item']")
    ?.querySelector("[data-slot='form-message']")
    ?.textContent ?? null;
const inputs = () => [...(dialog()?.querySelectorAll("input") ?? [])];

beforeEach(() => {
  vi.clearAllMocks();
  setLanguage("en");
  useUserStore.getState().getUser.setValue(users);
});

afterEach(() => {
  setLanguage("en");
  useAppConfigModifyStore.getState().closeAppConfigModify();
});

describe("AppConfigModify (DEF-34)", () => {
  it("renders localized labels and a current-user selector", async () => {
    openDialog(vi.fn());
    render(<AppConfigModify />);

    expect(await screen.findByText("Current user")).toBeInTheDocument();
    expect(screen.getByText("Record retention, days")).toBeInTheDocument();
    expect(screen.getByText("Auto-mark read, days")).toBeInTheDocument();
    expect(screen.getByText("Click marks as read")).toBeInTheDocument();
    // В лейблах/подсказках/плейсхолдерах нет сырых ключей payload.
    expect(dialog()?.textContent).not.toMatch(
      /daysForCleanRssItems|daysForSetRead|isSetClickedRssToRead/,
    );
    // Селектор показывает текущего пользователя.
    expect(
      screen.getByRole("combobox", { name: "Current user" }),
    ).toHaveTextContent("1 · DEFAULT");
  });

  it("states the inclusive lower bound and drops the error at the boundary", async () => {
    const user = userEvent.setup();
    openDialog(vi.fn());
    render(<AppConfigModify />);

    const clean = inputs()[0];
    // До правки ошибка появляется только после клика по submit; после правки —
    // на change (mode all), а кнопка при невалидных данных disabled — клик
    // пропускается (у disabled-кнопки pointer-events: none).
    fireEvent.change(clean, { target: { value: "1" } });
    const submit = screen.getByRole("button", { name: "Modify" });
    if (!submit.hasAttribute("disabled")) {
      await user.click(submit);
    }
    await waitFor(() => expect(fieldMessage(clean)).toContain("at least 2"));
    expect(fieldMessage(clean)).toBe("Value must be at least 2.");

    fireEvent.change(clean, { target: { value: "2" } });
    await waitFor(() => expect(fieldMessage(clean)).toBeNull());
  });

  it("names the actual values in the cross-field error", async () => {
    const user = userEvent.setup();
    openDialog(vi.fn());
    render(<AppConfigModify />);

    const setRead = inputs()[1];
    fireEvent.change(setRead, { target: { value: "9" } });
    const submit = screen.getByRole("button", { name: "Modify" });
    if (!submit.hasAttribute("disabled")) {
      await user.click(submit);
    }
    await waitFor(() => expect(fieldMessage(setRead)).toContain("9"));
    expect(fieldMessage(setRead)).toContain("4");
  });

  it("disables the submit button while the form is invalid", async () => {
    openDialog(vi.fn());
    render(<AppConfigModify />);

    const clean = inputs()[0];
    const submit = screen.getByRole("button", { name: "Modify" });
    expect(submit).toBeEnabled();

    fireEvent.change(clean, { target: { value: "abc" } });
    await waitFor(() => expect(submit).toBeDisabled());

    fireEvent.change(clean, { target: { value: "4" } });
    await waitFor(() => expect(submit).toBeEnabled());
  });

  it("submits the selected default user", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openDialog(onAction);
    render(<AppConfigModify />);

    await user.click(screen.getByRole("combobox", { name: "Current user" }));
    await user.click(await screen.findByRole("option", { name: "7 · QA" }));
    await user.click(screen.getByRole("button", { name: "Modify" }));

    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    const saved = onAction.mock.calls[0][0] as {
      appConfigPayload: { defaultUserId: number; daysForCleanRssItems: number; daysForSetRead: number };
    };
    expect(saved.appConfigPayload.defaultUserId).toBe(7);
    expect(saved.appConfigPayload.daysForCleanRssItems).toBe(4);
    expect(saved.appConfigPayload.daysForSetRead).toBe(3);
  });
});