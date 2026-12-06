# Testing

RssReader uses several test layers. Every layer has a single command, and the
commands together form the release gate.

## Gates at a glance

| Layer            | Command                                  | Requires     |
|------------------|------------------------------------------|--------------|
| Backend unit     | `cd rss-backend && mvn test`             | JDK 25       |
| Backend IT (PG)  | `cd rss-backend && mvn verify -Ppostgres-it` | Docker   |
| Frontend types   | `cd rss-frontend && npx tsc -b`          | Node 24+     |
| Frontend lint    | `cd rss-frontend && npx eslint .`        | Node 24+     |
| Frontend tests   | `cd rss-frontend && npm test`            | Node 24+     |
| Extension tests  | `cd rss-chrome && npm test`              | Node 24+     |
| E2E harnesses    | see [Browser-level harnesses](#browser-level-harnesses) | Docker stack + Chrome with CDP |

## Backend (rss-backend)

- **Unit tests** — `src/test/java`, standard Maven layout. JUnit 5, Mockito,
  AssertJ. Run with `mvn test`. They cover services (feed loading, dedup, read
  markers, refresh, scheduling, export/import), controllers (MockMvc, standalone
  setup), and utilities (`SourceIdHasher`, `XmlFeedProbe`, `FeedFailure`).
- **PostgreSQL integration test** — `RssreaderPostgresIT` starts a
  `postgres:17-alpine` container via Testcontainers (the same image version as
  `docker-compose.yml`) and runs Liquibase + core queries against it. It is
  **opt-in** because Docker is not always available:
  `mvn verify -Ppostgres-it`. The plain `mvn test` / `mvn verify` never run it.

## Frontend (rss-frontend)

- **Location**: `test/` at the project root, mirroring the `src/` structure
  (`test/app/`, `test/features/`, `test/shared/`). Tests are outside `src/`,
  so they can never enter the production bundle.
- **Runner**: Vitest with jsdom (`vitest.config.ts`), setup in `test/setup.ts`
  (jsdom shims for `scrollIntoView`, `ResizeObserver`, pointer capture;
  per-test cleanup of DOM, title, and localStorage).
- **Type checking**: `tsconfig.test.json` is part of the `tsc -b` project
  graph, so `npx tsc -b` type-checks tests together with the app.
- **Lint**: `npx eslint .` covers `test/` as well; the layer-boundary rules
  (`eslint.boundaries.js`) apply to `src/` only.
- Notable invariant tests:
  - `test/app/theme-contrast.test.ts` — reads `src/app/index.css` and enforces
    WCAG contrast ratios on the palette tokens (light and dark).
  - `test/shared/i18n/i18n.test.ts` — every language dictionary has exactly
    the same keys as English, with no empty values.
  - `test/shared/config.test.ts` — the API base URL falls back to
    `http://localhost:8080` when `VITE_API_BASE_URL` is unset and uses the
    variable when it is set.

## Extension (rss-chrome)

- **Runner**: the built-in Node test runner — `npm test` executes
  `node --test test/`.
- `test/mocks/chrome-mock.js` mocks the `chrome.*` API surface the modules
  use, so `settings`, `badge`, `notification`, and `tabs` logic is tested in
  plain Node without a browser.

## Browser-level harnesses

End-to-end checks live in `.e2e-fixtures/` at the repository root. They are
standalone scripts (not part of any runner gate) used to verify behavior in a
real browser against a running stack.

- **Stack**: backend on `:8080`, frontend dev server on `:5173`, fixtures
  served with `python -m http.server 8081 --directory .e2e-fixtures`, and a
  Chrome instance with remote debugging on `:9222`.
- **Driver**: `playwright-core` over CDP; each harness opens its own tab and
  closes it in `finally`.
- **Library**: `harness.js` (`run`, `installPatch`, `initEnv`, `api`, ...);
  every harness writes its full result to `out/<name>.json`.
- **Rules** (learned the hard way, see `.e2e-fixtures/README.md`): no
  `page.route`/CDP Fetch interception (mock via `addInitScript` patches of
  `XMLHttpRequest`/`fetch` instead), state-mutating harnesses must restore
  state, CDP is read-only.
- **Reports**: the run journal with defect history is
  `docs/testing/test-results-29-11-2026.md`; the case plan is
  `docs/planning/browser-test-plan.md`.

## Defect workflow

The project tracks defects with stable ids (`DEF-NN`) in the test journal
(`docs/testing/test-results-29-11-2026.md`). The working rhythm for a defect:

1. Reproduce and measure (unit test or harness).
2. Write a **failing** test that captures the defect (red).
3. Fix the code (green).
4. Run the gates of every touched layer.
5. Commit per layer (`fix` / `test(...)` / `docs`) and record the result in
   the journal.

Session handoff notes (`docs/handoffs/`) summarize what was done and what is
left; they are working documents, not specifications.
