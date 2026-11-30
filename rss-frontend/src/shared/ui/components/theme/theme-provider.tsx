import { useEffect, useState } from "react"
import { ThemeProviderContext, type Theme } from "@/shared/ui/components/theme/theme-context"

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
}

const THEMES: readonly Theme[] = ["light", "dark", "system"]

/**
 * Whatever is in storage is not necessarily a theme: the key is plain localStorage
 * and can hold anything. An unvalidated value used to land in <html class> verbatim,
 * leaving the page without any theme (DEF-57).
 */
function parseTheme(value: unknown, fallback: Theme): Theme {
  return THEMES.includes(value as Theme) ? (value as Theme) : fallback
}

export function ThemeProvider({
                                children,
                                defaultTheme = "system",
                                storageKey = "vite-ui-theme",
                                ...props
                              }: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(
      () => parseTheme(localStorage.getItem(storageKey), defaultTheme)
  )

  useEffect(() => {
    const root = window.document.documentElement

    root.classList.remove("light", "dark")

    if (theme === "system") {
      const systemTheme = window.matchMedia("(prefers-color-scheme: dark)")
          .matches
          ? "dark"
          : "light"

      root.classList.add(systemTheme)
      return
    }

    root.classList.add(theme)
  }, [theme])

  useEffect(() => {
    const handler = (event: StorageEvent) => {
      if (event.key === storageKey) {
        setTheme((current) => parseTheme(event.newValue, current))
      }
    }
    window.addEventListener("storage", handler)
    return () => window.removeEventListener("storage", handler)
  }, [storageKey])

  const value = {
    theme,
    setTheme: (theme: Theme) => {
      localStorage.setItem(storageKey, theme)
      setTheme(theme)
    },
  }

  return (
      <ThemeProviderContext.Provider {...props} value={value}>
        {children}
      </ThemeProviderContext.Provider>
  )
}

