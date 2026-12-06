# RssReader

**Language:** [English](README.md) | [Русский](README.ru.md)

A self-hosted RSS reader made of three components:

- **rss-backend** — a Spring Boot service that fetches RSS/Atom feeds on a schedule,
  stores the items in a database, and serves them through a REST API.
- **rss-frontend** — a React single-page application for reading the items:
  feed list, headline list, article pane, profiles, and settings.
- **rss-chrome** — a Chrome extension that polls the backend for unread items,
  shows a badge, plays a sound, and sends desktop notifications.

The whole stack runs locally with Docker Compose, or each component can be started
separately in development mode.

## Author

Andriy Melnyk (Андрей Мельник) — [andriejsoft@gmail.com](mailto:andriejsoft@gmail.com)

## License

Released under the MIT License — see [LICENSE](LICENSE). You may use, copy, modify, merge,
publish, distribute, sublicense and/or sell copies of this software, provided the copyright
notice and the license notice are kept with it. The software is provided without any warranty.

## Features

- Multiple **profiles** (user configurations), each with its own feeds, groups, and settings.
- **Groups** of feeds; each feed has its own refresh schedule (cron expression,
  default: every 15 minutes).
- Feed fetching with **conditional requests** (ETag / Last-Modified), a 5 MB size cap,
  a 20-second request timeout, and character-encoding detection.
- **Deduplication** by a stable item identity (SHA-256 hash of the feed item GUID,
  link, or id), so items are never imported twice.
- **Read markers** with a configurable time-to-live: read or deleted items stay
  hidden even after the cleanup job removes them from the database.
- Feed **health tracking**: last check time, last success, and a classified error
  (DNS, TLS, timeout, HTTP status, parse error, ...) per feed.
- **Full-text extraction**: fetch the article page of an item and read the extracted text.
- Feed list **export/import** as JSON.
- Web UI with three layouts (three panels, Outlook-style, split), light/dark/system
  themes, and seven interface languages (English, Russian, Ukrainian, Polish, German,
  French, Spanish).
- Chrome companion: unread badge, notification sounds, desktop notifications.

## Components

| Module         | Role                          | Technology                                              |
|----------------|-------------------------------|---------------------------------------------------------|
| `rss-backend`  | REST API, feed fetching, storage | Java 25, Spring Boot 4.2, Maven, Liquibase, JPA       |
| `rss-frontend` | Web reader UI                 | React 19, TypeScript 6, Vite 8, Tailwind CSS 4, Vitest |
| `rss-chrome`   | Browser notification companion | JavaScript, Chrome Extension Manifest V3               |

The root `pom.xml` is a Maven aggregator for the backend module only; the frontend
and the extension are Node projects with their own `package.json`.

## Architecture at a glance

```
                 ┌────────────────┐
   cron ───────▶ │  rss-backend   │ ◀───── REST API ─────┐
                 │  (Spring Boot) │                      │
                 └──────┬─────────┘              ┌───────┴────────┐
                        │                       │  rss-frontend   │
                        ▼                       │  (React SPA)    │
                 ┌────────────┐                 └─────────────────┘
                 │  database  │                 ┌─────────────────┐
                 │ H2 / PG    │ ◀── poll ────── │  rss-chrome     │
                 └────────────┘   unread count  │  (MV3 extension)│
                                                └─────────────────┘
```

Details: [docs/architecture.md](docs/architecture.md).

## Repository layout

```
.
├── pom.xml                  # Maven aggregator (backend)
├── docker-compose.yml       # Full stack: PostgreSQL + backend + frontend
├── LICENSE                  # MIT license
├── rss-backend/             # Spring Boot backend (src/main, src/test)
├── rss-frontend/            # React frontend (src/, test/, Dockerfile)
├── rss-chrome/              # Chrome extension (src/, test/)
├── .e2e-fixtures/           # Browser test harnesses (development only)
└── docs/                    # Documentation and development artifacts
    ├── getting-started.md
    ├── architecture.md
    ├── backend.md
    ├── frontend.md
    ├── chrome-extension.md
    ├── testing.md
    ├── deployment.md
    ├── ru/                  # Russian translation
    ├── planning/            # Plans and test plans (development)
    ├── handoffs/            # Session handoff notes (development)
    ├── reviews/             # Code review notes (development)
    └── testing/             # Test run journals (development)
```

## Quick start (Docker)

Prerequisites: Docker with Docker Compose.

```bash
docker compose up -d --build
```

| Service  | URL                          |
|----------|------------------------------|
| Frontend | http://localhost:3000        |
| Backend  | http://localhost:8080        |

The stack starts with an empty database: open the frontend, create a profile,
and add your first feed. Details: [docs/getting-started.md](docs/getting-started.md)
and [docs/deployment.md](docs/deployment.md).

## Development

Run the components separately (backend on `:8080`, frontend on `:5173`):

```bash
# backend (requires JDK 25 and Maven)
cd rss-backend
mvn spring-boot:run

# frontend (requires Node.js 24+)
cd rss-frontend
npm install
npm run dev
```

The backend uses a file-based H2 database by default (no setup needed).
To use PostgreSQL instead, set the `DB_*` environment variables —
see [docs/getting-started.md](docs/getting-started.md).

## Testing

| Module         | Command                              | Scope                          |
|----------------|--------------------------------------|--------------------------------|
| `rss-backend`  | `mvn test`                           | Unit tests (JUnit 5, Mockito)  |
| `rss-backend`  | `mvn verify -Ppostgres-it`           | PostgreSQL integration test (Testcontainers, requires Docker) |
| `rss-frontend` | `npm test`                           | Unit/component tests (Vitest)  |
| `rss-frontend` | `npx tsc -b && npx eslint .`         | Type check and lint            |
| `rss-chrome`   | `npm test`                           | Unit tests (node:test)         |

Frontend tests live in `rss-frontend/test/`, outside `src/`, and are never part
of the production bundle. Full strategy: [docs/testing.md](docs/testing.md).

## Documentation

All documentation is written in English and is the source for translations;
the Russian translation lives in [docs/ru/](docs/ru/).
Start with the [documentation index](docs/README.md).

| Document                                        | Contents                                    |
|-------------------------------------------------|---------------------------------------------|
| [docs/getting-started.md](docs/getting-started.md)   | Install, run, first steps                 |
| [docs/architecture.md](docs/architecture.md)         | System design, feed pipeline, data model   |
| [docs/backend.md](docs/backend.md)                   | Backend structure, REST API reference      |
| [docs/frontend.md](docs/frontend.md)                 | Frontend structure, state, i18n, theming   |
| [docs/chrome-extension.md](docs/chrome-extension.md) | Extension features and configuration       |
| [docs/testing.md](docs/testing.md)                   | Test strategy and commands                 |
| [docs/deployment.md](docs/deployment.md)             | Docker images, Compose stack, operations   |
