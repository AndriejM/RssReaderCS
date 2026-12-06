import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { GroupModify } from "@/features/settings/group-modify.tsx";
import { RssModify } from "@/features/settings/rss-modify.tsx";
import useGroupModifyStore from "@/shared/storage/group-modify-store.ts";
import useRssModifyStore from "@/shared/storage/rss-modify-store.ts";

const openRssModify = (onAction: (values: unknown) => void) =>
  useRssModifyStore.getState().openRssModify({
    title: "Add rss",
    description: "description",
    cancelLabel: "Cancel",
    actionLabel: "Add",
    onAction: onAction as never,
    onCancel: () => {},
    rssConfig: undefined,
  });

const openGroupModify = (onAction: (values: unknown) => void) =>
  useGroupModifyStore.getState().openGroupModify({
    title: "Add group",
    description: "description",
    cancelLabel: "Cancel",
    actionLabel: "Add",
    onAction: onAction as never,
    onCancel: () => {},
    group: undefined,
  });

// Диалог рендерится в портал внутри document.body.
const messages = () =>
  [...document.body.querySelectorAll("[data-slot='form-message']")].map((el) => el.textContent);

describe("RssModify validation", () => {
  it("shows every zod error and blocks submit", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openRssModify(onAction);
    render(<RssModify />);

    await user.type(await screen.findByPlaceholderText("Rss name"), "Q");
    await user.type(screen.getByPlaceholderText("Rss url"), "not-a-url");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(messages()).toHaveLength(2));
    expect(messages()).toEqual([
      expect.stringContaining("at least 2 characters"),
      expect.stringContaining("url"),
    ]);
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("Rss name")).toHaveAttribute("aria-invalid", "true");
  });

  it("lets zod validate natively invalid number fields", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openRssModify(onAction);
    render(<RssModify />);

    await user.type(await screen.findByPlaceholderText("Rss name"), "Feed");
    await user.type(screen.getByPlaceholderText("Rss url"), "http://localhost:8081/feed.xml");
    const minutes = screen.getByPlaceholderText("Refresh every N minutes");
    // Значение, которое браузер считает невалидным для min={1}.
    fireEvent.change(minutes, { target: { value: "-1" } });

    const form = document.body.querySelector("form");
    expect(form).toHaveAttribute("novalidate");

    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toContain("must match pattern");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("clears values and errors when the dialog is reopened", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openRssModify(onAction);
    render(<RssModify />);

    const name = await screen.findByPlaceholderText("Rss name");
    await user.type(name, "Q");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(messages()).toHaveLength(2));

    useRssModifyStore.getState().closeRssModify();
    await waitFor(() => expect(screen.queryByPlaceholderText("Rss name")).not.toBeInTheDocument());

    openRssModify(onAction);
    const reopened = await screen.findByPlaceholderText("Rss name");
    expect(reopened).toHaveValue("");
    expect(reopened).toHaveAttribute("aria-invalid", "false");
    expect(messages()).toHaveLength(0);
  });

  // DEF-78: UI-валидатор принимал 5-полевой unix-cron, а Spring (CronExpression) требует
  // 6-7 полей — форма пропускала cron, который планировщик отвергает (INVALID_SCHEDULE).
  it("rejects a 5-field cron expression — Spring requires 6-7 fields", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openRssModify(onAction);
    render(<RssModify />);

    await user.type(await screen.findByPlaceholderText("Rss name"), "Feed");
    await user.type(screen.getByPlaceholderText("Rss url"), "http://localhost:8081/feed.xml");
    await user.type(screen.getByPlaceholderText("Refresh cron expression"), "*/15 * * * *");

    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(messages()[0]).toContain("Cron");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("accepts a 6-field cron expression", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openRssModify(onAction);
    render(<RssModify />);

    await user.type(await screen.findByPlaceholderText("Rss name"), "Feed");
    await user.type(screen.getByPlaceholderText("Rss url"), "http://localhost:8081/feed.xml");
    await user.type(screen.getByPlaceholderText("Refresh cron expression"), "0 */15 * * * *");

    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(onAction).toHaveBeenCalled());
  });
});

describe("GroupModify validation", () => {
  it("shows the zod error and clears it on reopen", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    openGroupModify(onAction);
    render(<GroupModify />);

    const name = await screen.findByPlaceholderText("Group name");
    await user.type(name, "Q");
    await user.click(screen.getByRole("button", { name: "Add" }));

    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(onAction).not.toHaveBeenCalled();

    useGroupModifyStore.getState().closeGroupModify();
    await waitFor(() => expect(screen.queryByPlaceholderText("Group name")).not.toBeInTheDocument());

    openGroupModify(onAction);
    expect(await screen.findByPlaceholderText("Group name")).toHaveValue("");
    expect(messages()).toHaveLength(0);
  });
});
