import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/shared/ui/components/theme/theme-provider.tsx";
import { useTheme } from "@/shared/ui/components/theme/theme-context";

const STORAGE_KEY = "vite-ui-theme";

// jsdom has no matchMedia, and the "system" theme asks for it.
function stubMatchMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", vi.fn().mockImplementation((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

function Probe() {
  const { theme } = useTheme();
  return <div>{theme}</div>;
}

function renderProvider() {
  return render(
    <ThemeProvider defaultTheme="system">
      <Probe />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = "";
  stubMatchMedia(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ThemeProvider", () => {
  it("uses the stored theme", () => {
    localStorage.setItem(STORAGE_KEY, "dark");

    renderProvider();

    expect(screen.getByText("dark")).toBeInTheDocument();
    expect(document.documentElement.classList).toContain("dark");
  });

  it("falls back to the default theme when storage holds something else", () => {
    localStorage.setItem(STORAGE_KEY, "garbage");

    renderProvider();

    expect(screen.getByText("system")).toBeInTheDocument();
    expect(document.documentElement.classList).not.toContain("garbage");
    expect(document.documentElement.className).toMatch(/light|dark/);
  });

  it("ignores a storage event carrying an unknown theme", () => {
    localStorage.setItem(STORAGE_KEY, "dark");
    renderProvider();

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: "garbage" }));
    });

    expect(screen.getByText("dark")).toBeInTheDocument();
    expect(document.documentElement.classList).not.toContain("garbage");
  });

  it("follows a storage event carrying a valid theme", () => {
    localStorage.setItem(STORAGE_KEY, "dark");
    renderProvider();

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: "light" }));
    });

    expect(screen.getByText("light")).toBeInTheDocument();
    expect(document.documentElement.classList).toContain("light");
  });
});
