# Deployment

The deployment story of RssReader is Docker-first: two application images and
a PostgreSQL database, orchestrated by `docker-compose.yml` at the repository
root.

## Stack

```
docker-compose.yml
├── postgres   postgres:17-alpine            (volume: postgres-data)
├── backend    rss-backend/Dockerfile        host port 8080
└── frontend   rss-frontend/Dockerfile       host port 3000 → container 8080
```

| Service  | Build context  | Host port | Environment                                   |
|----------|----------------|-----------|-----------------------------------------------|
| postgres | official image | –         | `POSTGRES_DB/USER/PASSWORD = rssreader`       |
| backend  | `./rss-backend`| 8080      | `DB_URL`, `DB_DRIVER`, `DB_LOGIN`, `DB_PASS`, `DB_JPA_PLATFORM` (set to PostgreSQL) |
| frontend | `./rss-frontend`| 3000     | –                                             |

The frontend container is pure nginx; it does not talk to the backend. The
**browser** calls the backend directly at `http://localhost:8080` (the URL is
compiled into the bundle — see the warning below).

## Commands

```bash
# Build and start everything in the background
docker compose up -d --build

# Status and logs
docker compose ps
docker compose logs -f backend

# Stop (database volume is kept)
docker compose down

# Stop and delete all data
docker compose down -v
```

## Images

### Backend (`rss-backend/Dockerfile`)

Two stages:

1. **Build** — `maven:3.10.2-eclipse-temurin-25-alpine`; dependencies are
   resolved in a separate layer (`dependency:go-offline`) that is only
   invalidated when `pom.xml` changes; `mvn package -DskipTests`.
2. **Runtime** — `eclipse-temurin:25-jre-alpine`, runs as a non-root user,
   listens on 8080.

Tests are skipped in the image build; run them in CI or before building
(`mvn test`, optionally `mvn verify -Ppostgres-it`).

### Frontend (`rss-frontend/Dockerfile`)

Two stages:

1. **Build** — `node:24-alpine`; `npm ci` in a cached layer, then
   `npm run build` (`tsc -b` + `vite build`). The build accepts a
   `VITE_API_BASE_URL` build argument (default: `http://localhost:8080`) —
   the API base URL is compiled into the bundle.
2. **Runtime** — `nginx/nginx-unprivileged:alpine-slim` (non-root, listens on
   8080). `nginx.conf` adds SPA fallback (`try_files ... /index.html`) and
   one-year immutable caching for hashed assets.

`.dockerignore` keeps `node_modules/` and `dist/` out of the build context.

## Database

- Docker Compose uses PostgreSQL 17; data persists in the named volume
  `postgres-data`.
- Running the backend **without** Docker (`java -jar app.jar`) falls back to
  the H2 file database at `~/data/rssreader` unless `DB_*` variables are set.
- Backup (Compose stack):

```bash
docker compose exec postgres pg_dump -U rssreader rssreader > backup.sql
```

- Restore:

```bash
docker compose exec -T postgres psql -U rssreader rssreader < backup.sql
```

## Updating

```bash
git pull
docker compose up -d --build
```

Liquibase applies schema migrations automatically on backend start.

## Production notes

The application is designed as a **local, trusted-network tool**. Before
exposing it beyond localhost, address these points:

1. **No authentication.** All endpoints are open (`WebConfig` permits every
   request, CSRF disabled). Anyone who can reach port 8080 can read and change
   all profiles. Put the backend behind an authenticating reverse proxy, or
   restrict it with firewall rules.
2. **CORS is wide open** (every origin). Same recommendation as above.
3. **The API URL is compiled into the frontend bundle at build time.** The
   default is `http://localhost:8080`, which works when every user runs the
   stack on their own machine. For a shared server deployment, build the
   frontend with the public backend address:

   ```bash
   docker compose build --build-arg VITE_API_BASE_URL=https://api.example.com frontend
   ```

   or set `VITE_API_BASE_URL` in the build environment / a `.env` file (see
   `rss-frontend/.env.example`). An explicitly empty value makes requests
   same-origin relative — what you want when a reverse proxy serves frontend
   and backend under one host name.
4. **HTTPS** is not configured anywhere; terminate TLS at a reverse proxy if
   the stack leaves the local network.
5. **Secrets** in `docker-compose.yml` are defaults for local use. Change the
   PostgreSQL credentials for anything shared.
