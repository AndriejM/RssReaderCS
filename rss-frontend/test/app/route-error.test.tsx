import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AppErrorView } from "@/app/route-error.tsx";
import { ApiError } from "@/shared/api/api.ts";
import { setLanguage } from "@/shared/i18n/i18n.ts";

function error(kind: ApiError["kind"], message: string, status: number | null = null) {
  return new ApiError(message, kind, status, "/app-config/get");
}

beforeEach(() => {
  setLanguage("en");
});

describe("AppErrorView", () => {
  it("translates an http failure instead of showing the axios summary", () => {
    render(<AppErrorView error={error("http", "Request failed with status code 500", 500)} />);

    expect(screen.getByText("The server answered with 500.")).toBeInTheDocument();
    expect(screen.queryByText("Request failed with status code 500")).not.toBeInTheDocument();
  });

  it("keeps the raw message available for support", () => {
    render(<AppErrorView error={error("http", "Request failed with status code 500", 500)} />);

    expect(screen.getByText("The server answered with 500.")).toHaveAttribute(
      "title",
      "Request failed with status code 500",
    );
  });

  it("translates a network failure", () => {
    render(<AppErrorView error={error("network", "Network Error")} />);

    expect(screen.getByText("The server cannot be reached.")).toBeInTheDocument();
    expect(screen.queryByText("Network Error")).not.toBeInTheDocument();
  });

  it("translates a timeout", () => {
    render(<AppErrorView error={error("timeout", "timeout of 20000ms exceeded")} />);

    expect(screen.getByText("The server did not answer in time.")).toBeInTheDocument();
  });

  it("shows the message of a non-api error unchanged", () => {
    render(<AppErrorView error={new Error("No route matches URL '/zzz'")} />);

    expect(screen.getByText("No route matches URL '/zzz'")).toBeInTheDocument();
  });

  it("offers a retry", () => {
    render(<AppErrorView error={error("unknown", "boom")} />);

    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
