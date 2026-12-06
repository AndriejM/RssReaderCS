# Getting Started

This guide covers two ways to run RssReader:

1. **Docker Compose** — the full stack (database + backend + frontend) with one command.
2. **Development mode** — each component started separately, with hot reload.

## Prerequisites

| Tool      | Version  | Needed for                          |
|-----------|----------|-------------------------------------|
| Docker    | any recent | Docker Compose mode               |
| JDK       | 25       | Running or building the backend    |
| Maven     | 3.9+     | Building the backend               |
| Node.js   | 24+      | Frontend development and tests     |
| Chrome    | 116+     | The companion extension            |

## Option A: Docker Compose

From the repository root:

```bash
docker compose up -d --build
```

This starts three services:

| Service  | Image / build        | Host port | Notes                                  |
|----------|----------------------|-----------|----------------------------------------|
| postgres | `postgres:17-alpine` | –         | Data persists in the `postgres-data` volume |
| backend  | `./rss-backend`      | 8080      | Connects to PostgreSQL via `DB_*` env vars |
| frontend | `./rss-frontend`     | 3000      | nginx serving the built SPA            |

Open http://localhost:3000. The backend API is at http://localhost:8080.

Stop the stack with `docker compose down`; add `-v` to also delete the database
volume. More details: [deployment.md](deployment.md).

## Option B: Development mode

### 1. Backend

```bash
cd rss-backend
mvn spring-boot:run
```

The backend listens on http://localhost:8080. On the first start it creates the
schema automatically (Liquibase) in a file-based H2 database at
`~/data/rssreader` — no database setup is required.

Useful variants:

```bash
mvn test                          # run the unit tests
mvn verify -Ppostgres-it          # also run the PostgreSQL integration test (needs Docker)
mvn spring-boot:run -Dspring-boot.run.profiles=h2   # enable the H2 web console
```

### 2. Frontend

```bash
cd rss-frontend
npm install
npm run dev
```

The dev server listens on http://localhost:5173. The frontend calls the backend
directly at `http://localhost:8080` by default; to point it at another backend,
set `VITE_API_BASE_URL` (see `rss-frontend/.env.example` and
[frontend.md](frontend.md)).

### 3. Chrome extension (optional)

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `rss-chrome` directory.
4. Open the extension options, set the backend URL (`http://localhost:8080`),
   the frontend URL (`http://localhost:5173`), and select your profile.

Details: [chrome-extension.md](chrome-extension.md).

## First steps in the UI

1. **Create a profile.** The app starts without a profile; use the profile
   selector in the header to create one. A new profile gets a default group
   named `DEFAULT` and a default refresh schedule (every 15 minutes).
2. **Add a feed.** Open Settings → Feeds, paste a feed URL (RSS 2.0 or Atom),
   and save. The feed is fetched immediately; later fetches follow the schedule.
3. **Read.** The reader page (`/rss-list`) shows feeds on the left, headlines in
   the middle, and the article on the right. Keyboard-driven: arrow keys move
   through the lists, `R` refreshes all feeds.
4. **Manage settings.** Settings → User settings covers theme, language, layout,
   read-marker TTL, and font sizes. Settings → Profiles manages profiles.

## Database configuration

By default the backend uses H2 (file database, zero configuration).
To run against PostgreSQL, set these environment variables before starting
the backend (Docker Compose already does this):

| Variable         | Default                                  | Example for PostgreSQL            |
|------------------|------------------------------------------|-----------------------------------|
| `DB_URL`         | `jdbc:h2:file:~/data/rssreader;AUTO_SERVER=TRUE` | `jdbc:postgresql://localhost:5432/rssreader` |
| `DB_DRIVER`      | `org.h2.Driver`                          | `org.postgresql.Driver`           |
| `DB_LOGIN`       | `sa`                                     | `rssreader`                       |
| `DB_PASS`        | (empty)                                  | `rssreader`                       |
| `DB_JPA_PLATFORM`| `org.hibernate.dialect.H2Dialect`        | `org.hibernate.dialect.PostgreSQLDialect` |

The Liquibase schema is portable across H2, PostgreSQL, Oracle, MySQL, MS SQL
Server, and SQLite. To switch to another engine (driver dependency, dialect,
URL), see [backend.md](backend.md#other-database-engines). The schema itself is
described in [architecture.md](architecture.md#data-model).

## Ports

| Port | Component                    |
|------|------------------------------|
| 8080 | Backend API                  |
| 5173 | Frontend dev server (Vite)   |
| 3000 | Frontend in Docker (nginx)   |
| 5432 | PostgreSQL (Docker Compose)  |
| 8081 | E2E fixture server (optional, see [testing.md](testing.md)) |
| 9222 | Chrome DevTools Protocol (E2E harnesses, optional) |

## Troubleshooting

- **Backend does not start / port 8080 busy** — another process owns the port;
  stop it or change `server.port`.
- **Frontend shows "no user selected"** — create a profile first (header → profile
  selector → new profile).
- **Feed shows an error** — open the feed tooltip in the feeds column; the error
  message carries a classified reason (DNS, TLS, timeout, HTTP status, parse).
  See [backend.md](backend.md#feed-failure-codes).
- **H2 console** — start the backend with the `h2` profile and open
  http://localhost:8080/h2-console (JDBC URL `jdbc:h2:file:~/data/rssreader`).
