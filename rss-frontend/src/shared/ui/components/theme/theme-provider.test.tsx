import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/shared/ui/components/theme/theme-provider.tsx";
import { useTheme } from "@/shared/ui/components/theme/theme-context";

const STORAGE_KEY = "vite-ui-theme";

// jsdom has no matchMedia, and the "system" theme asks for it. The stub keeps the
// listeners it was given, so a test can flip the OS scheme the way the browser does:
// `matches` changes first, then the "change" event fires.
function stubMatchMedia(matches: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const mql = {
    matches,
    media: "",
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn((_type: string, handler: (event: { matches: boolean }) => void) => {
      listeners.add(handler);
    }),
    removeEventListener: vi.fn((_type: string, handler: (event: { matches: boolean }) => void) => {
      listeners.delete(handler);
    }),
    dispatchEvent: vi.fn(),
  };

  vi.stubGlobal("matchMedia", vi.fn().mockImplementation((query: string) => {
    mql.media = query;
    return mql;
  }));

  return {
    /** Меняет схему ОС и рассылает подписчикам событие `change`. */
    setOsTheme(dark: boolean) {
      mql.matches = dark;
      act(() => {
        for (const handler of listeners) handler({ matches: dark });
      });
    },
    /** Сколько слушателей `change` осталось жива. */
    get listenerCount() {
      return listeners.size;
    },
  };
}

function Probe() {
  const { theme, setTheme } = useTheme();
  return (
    <div>
      {theme}
      <button type="button" onClick={() => setTheme("light")}>to-light</button>
    </div>
  );
}

/** Схема ОС по умолчанию; тесты, которым нужно её менять, берут контроллер отсюда. */
let os: ReturnType<typeof stubMatchMedia>;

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
  os = stubMatchMedia(false);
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

  it("follows the OS scheme while the theme is system", () => {
    localStorage.setItem(STORAGE_KEY, "system");
    renderProvider();

    expect(document.documentElement.classList).toContain("light");

    os.setOsTheme(true);

    expect(document.documentElement.classList).toContain("dark");
    expect(document.documentElement.classList).not.toContain("light");

    os.setOsTheme(false);

    expect(document.documentElement.classList).toContain("light");
    expect(document.documentElement.classList).not.toContain("dark");
  });

  it("ignores the OS scheme when the theme is explicit", () => {
    localStorage.setItem(STORAGE_KEY, "light");
    renderProvider();

    os.setOsTheme(true);

    expect(document.documentElement.classList).toContain("light");
    expect(document.documentElement.classList).not.toContain("dark");
  });

  it("stops following the OS scheme once unmounted", () => {
    localStorage.setItem(STORAGE_KEY, "system");
    const { unmount } = renderProvider();

    expect(os.listenerCount).toBe(1);
    unmount();
    expect(os.listenerCount).toBe(0);

    document.documentElement.className = "";
    os.setOsTheme(true);

    expect(document.documentElement.className).toBe("");
  });

  it("stops following the OS scheme after switching to an explicit theme", () => {
    localStorage.setItem(STORAGE_KEY, "system");
    renderProvider();

    fireEvent.click(screen.getByRole("button", { name: "to-light" }));
    expect(os.listenerCount).toBe(0);

    os.setOsTheme(true);

    expect(document.documentElement.classList).toContain("light");
    expect(document.documentElement.classList).not.toContain("dark");
  });
});
