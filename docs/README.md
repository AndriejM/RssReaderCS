# Documentation Index

This directory holds the project documentation and the development artifacts
that are not part of the product.

## Product documentation

Written in English. These files are the source for future translations;
translated versions will live in sibling directories (for example `docs/ru/`,
`docs/pl/`) once the translation workflow is set up.

| Document                                                  | Audience                | Contents                                            |
|-----------------------------------------------------------|-------------------------|-----------------------------------------------------|
| [getting-started.md](getting-started.md)                   | New developer / user    | Prerequisites, Docker and dev-mode setup, first steps |
| [architecture.md](architecture.md)                         | Developer               | Components, feed pipeline, data model, read lifecycle |
| [backend.md](backend.md)                                   | Backend developer       | Module layout, REST API reference, configuration    |
| [frontend.md](frontend.md)                                 | Frontend developer      | Module layout, state management, i18n, theming      |
| [chrome-extension.md](chrome-extension.md)                 | User / developer        | Extension features, installation, options           |
| [testing.md](testing.md)                                   | Developer / QA          | Test layers, commands, gates, defect workflow       |
| [deployment.md](deployment.md)                             | Operator                | Docker images, Compose stack, production notes      |

## Writing conventions

So that the documents stay easy to translate:

- One language per file: English here, translations in separate directories.
- Plain, direct sentences; avoid idioms, jokes, and word play.
- Keep technical terms in English (feed, item, profile, read marker, backend,
  frontend) even inside translated files; do not translate product vocabulary.
- Prefer tables and lists over long paragraphs.
- File names and headings are stable; add new sections instead of renaming old ones.

## Development artifacts

These directories contain working material from the development process.
They are written in Russian, they describe historical states of the project,
and they are not product documentation.

| Directory            | Contents                                                                  |
|----------------------|---------------------------------------------------------------------------|
| [planning/](planning/)      | Stage plans and the browser test plan (`plan_stage2.md`, `browser-test-plan.md`) |
| [handoffs/](handoffs/)      | Session handoff notes (`handoff-DD-MM-YYYY.md`), one file per work session |
| [reviews/](reviews/)        | Code review notes (`rewiew_1.md`, `rewiew_2.md`)                          |
| [testing/](testing/)        | The test run journal (`test-results-29-11-2026.md`), defect log with `DEF-NN` ids |

Notes:

- Paths inside historical handoff and journal documents are relative to the
  repository root **as it was at the time of writing**. Files that have since
  moved (tests, these documents) keep their old references on purpose —
  historical records are not rewritten.
- The browser test harnesses themselves live in `.e2e-fixtures/` at the
  repository root; their rules are in `.e2e-fixtures/README.md`.
