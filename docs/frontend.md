# Frontend (rss-frontend)

React single-page application: the reader UI (feed list, headlines, article
pane), profile management, and settings.

- React 19, TypeScript 6, Vite 8
- Styling: Tailwind CSS 4 with design tokens in `src/app/index.css`
- UI primitives: Radix UI based kit in `src/shared/ui/kit`
- State: zustand + leo-query (queries and effects)
- Tests: Vitest + Testing Library, in `test/` (outside `src/`)
- Dev: `npm run dev` (http://localhost:5173) — requires the backend on
  http://localhost:8080

## Scripts

| Command          | What it does                                            |
|------------------|---------------------------------------------------------|
| `npm run dev`    | Vite dev server with hot reload                         |
| `npm run build`  | `tsc -b` (type-check all projects) + `vite build` → `dist/` |
| `npm test`       | `vitest run` (all tests in `test/`)                     |
| `npm run test:watch` | Vitest in watch mode                                |
| `npm run lint`   | ESLint over the whole project                           |
| `npm run preview`| Serve the built `dist/` locally                         |

## Directory layout

```
rss-frontend/
├── src/
│   ├── app/            # Shell: router, error views, bootstrap, theme, index.css
│   ├── features/       # Pages and their components
│   │   ├── header/     # App header, profile selector
│   │   ├── rss-list/   # Reader page: feeds, headlines, article pane
│   │   └── settings/   # Settings page: user, profiles, feeds, app config
│   └── shared/         # Everything reusable
│       ├── api/        # axios client + typed API functions
│       ├── i18n/       # Dictionaries and language switching
│       ├── lib/        # Hooks and helpers (resize, focus, unread badge)
│       ├── model/      # Types, routes, layout models
│       ├── storage/    # zustand + leo-query stores
│       └── ui/         # kit/ (Radix primitives) and components/ (composed UI)
├── test/               # Tests, mirroring the src/ structure (see below)
├── vitest.config.ts
├── vite.config.ts
└── Dockerfile / nginx.conf / .dockerignore
```

### Layer boundaries

`eslint-plugin-boundaries` (configuration in `eslint.boundaries.js`) enforces
the dependency direction; violations fail `npm run lint`:

- `shared` may import only `shared`.
- `features` may import `shared`, and another feature only through its public
  entry (`index.tsx` or `*.page.tsx`).
- `app` may import feature entries and `shared`.

## Tests

Tests live in `test/` at the project root and mirror the `src/` structure:

```
test/
├── setup.ts            # jsdom shims + per-test cleanup
├── app/
├── features/
└── shared/
```

- Vitest config (`vitest.config.ts`): jsdom environment, setup file
  `test/setup.ts`, include pattern `test/**/*.test.{ts,tsx}`.
- Type checking: `tsconfig.test.json` (extends the app config, adds
  `vitest/globals` and `@testing-library/jest-dom` types) is referenced from
  the root `tsconfig.json`, so `tsc -b` type-checks tests together with the
  app. Tests are never bundled: Vite only includes modules reachable from
  `index.html`.
- Test files import production code exclusively through the `@/` alias, so
  moving a test never requires import changes.

## Routing

Defined in `src/app/router.tsx` (react-router `createBrowserRouter`):

| Path        | Behaviour                                             |
|-------------|-------------------------------------------------------|
| `/`         | Redirects to `/rss-list`                              |
| `/rss-list` | Reader page (lazy loaded)                             |
| `/settings` | Settings page (lazy loaded)                           |
| `*`         | Redirects to `/rss-list` (keeps the app shell)        |

Every route has an error element; the shell itself is wrapped in an error
boundary so a failing query or render never blanks the window.

## State management

Stores in `src/shared/storage/` combine **zustand** (store container) with
**leo-query** (reactive queries and effects):

```ts
export const useUserStore = create<UserStore>(() => ({
  getUser: query(getUser, (s) => [s.createUser, s.updateUser, s.deleteUser]),
  createUser: effect(createUser),
  ...
}));
```

Each store exports two hook variants:

- suspense hook — throws while loading (used where a fallback is wanted),
- non-suspense hook (`hook(store, false)`) — returns `{ value, error, isLoading }`
  (used by pages, so one failing endpoint cannot take down the whole reader).

API failures are normalized into `ApiError` (`kind`: `http`, `timeout`,
`network`, `cancelled`, `unknown`) so raw Axios errors — which retain the whole
response body — never leak into the store layer.

## API layer

`src/shared/api/api.ts` creates one axios instance:

- Base URL: `CONFIG.API_BASE_URL` from `src/shared/config.ts` — the
  `VITE_API_BASE_URL` build-time variable with a fallback to
  `http://localhost:8080`. Set the variable (environment, `.env` file, or the
  Docker `--build-arg`) to point the frontend at another backend; an explicitly
  empty value makes requests same-origin relative (reverse-proxy setups).
  See `.env.example`.
- Request timeout: 20 s (a request without a timeout never settles and keeps
  its response body in memory).
- Empty `200` bodies are converted to `null` (Spring serializes `null` returns
  that way; `"" ?? fallback` would keep the empty string).

## Internationalization

Custom dictionary-based i18n in `src/shared/i18n/` (no runtime library):

- Languages: `en`, `ru`, `uk`, `pl`, `de`, `fr`, `es`.
- `dictionaries` maps every language to the same key set; a test enforces key
  parity and non-empty values, so a new key must be translated everywhere.
- `useI18n()` hook + `t(key, params)`; language is stored per profile settings
  and applied with `setLanguage`.

## Theming and layout

- `ThemeProvider` (light / dark / system, persisted in localStorage).
- Design tokens are oklch CSS variables in `src/app/index.css`; a unit test
  (`test/app/theme-contrast.test.ts`) enforces WCAG contrast ratios on the
  token pairs, so the palette cannot silently regress.
- Reader layouts: three panels, Outlook-style, and split; column widths and
  row heights are resizable (mouse and keyboard) and stored in user settings.

## Build and container

- `npm run build` runs `tsc -b` over three TypeScript projects
  (`tsconfig.app.json` → `src/`, `tsconfig.node.json` → Vite/Vitest configs,
  `tsconfig.test.json` → `test/`) and then `vite build`.
- `Dockerfile`: two stages — Node 24 builds the bundle, `nginx/nginx-unprivileged`
  serves it on port 8080 with SPA fallback and immutable caching for hashed
  assets. Runs as a non-root user.
- `.dockerignore` keeps `node_modules` and `dist` out of the build context.
