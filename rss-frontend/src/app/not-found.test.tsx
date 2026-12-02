import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundView } from "@/app/not-found.tsx";
import { setLanguage } from "@/shared/i18n/i18n.ts";

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NotFoundView />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  setLanguage("en");
});

describe("NotFoundView", () => {
  it("names the address that has no route", () => {
    renderAt("/nope");

    expect(screen.getByText("Page not found")).toBeInTheDocument();
    expect(screen.getByText("The address /nope does not exist.")).toBeInTheDocument();
  });

  it("links back to the reader and to the settings", () => {
    renderAt("/rss-list/unknown-sub");

    expect(screen.getByRole("link", { name: "Go to reader" })).toHaveAttribute("href", "/rss-list");
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  });

  it("does not offer to reload the broken address", () => {
    renderAt("/nope");

    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});
