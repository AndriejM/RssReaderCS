# Architecture

## Components

```
┌──────────────────────────────────────────────────────────────────┐
│                          Browser                                 │
│  ┌────────────────────────┐        ┌────────────────────────┐    │
│  │ rss-frontend (SPA)     │        │ rss-chrome (extension) │    │
│  │ React + Vite           │        │ MV3 service worker     │    │
│  └───────────┬────────────┘        └───────────┬────────────┘    │
└──────────────┼─────────────────────────────────┼─────────────────┘
               │ REST (JSON)                     │ poll unread count
               ▼                                 ▼
┌──────────────────────────────────────────────────────────────────┐
│                       rss-backend (Spring Boot)                  │
│  controllers → services → repositories (JPA)                     │
│  dynamic scheduler (per-feed cron) → feed loader → HTTP          │
└──────────────────────────────┬───────────────────────────────────┘
                               │ JDBC
                               ▼
                  ┌─────────────────────────┐
                  │ Database                │
                  │ H2 (default) /          │
                  │ PostgreSQL / others     │
                  └─────────────────────────┘
```

- **rss-frontend** talks to the backend REST API directly from the browser.
  There is no server-side rendering and no gateway.
- **rss-chrome** only reads the unread counter (`GET /rss/unread-count/{userId}`)
  on a timer; it never mutates data.
- **rss-backend** owns all data access. The database is reached only through JPA.

## Feed pipeline

The core runtime flow is feed fetching. It is driven by a dynamic scheduler and
can also be triggered manually from the UI.

```
DynamicScheduler (per-feed cron job, default every 15 min)
   │
   ▼
RssRefreshService.refreshOne / refreshAll
   │  checks FeedLockService (one fetch per feed at a time; concurrent
   │  requests get a "busy" result instead of a duplicate fetch)
   ▼
RssLoaderService.loadRss
   │  1. HTTP GET with conditional headers (If-None-Match / If-Modified-Since)
   │     - JDK HttpClient, 10 s connect timeout, 20 s request timeout,
   │       redirects followed
   │  2. 304 → result "notModified", nothing else happens
   │  3. body larger than 5 MB → rejected
   │  4. parse RSS 2.0 or Atom (apptastic rssreader library)
   │  5. character encoding detection (EncodingService)
   │  6. per item: identity = SHA-256 hash of guid | link | id | url
   │     (SourceIdHasher, 64 hex chars) — items with a known sourceId
   │     are skipped (deduplication)
   │  7. feed icon: stored icon is reused; a stale legacy fallback is
   │     refetched, otherwise the site icon or a scheme://host/favicon.ico
   │     fallback is stored (FaviconService)
   ▼
rss_item rows (status NEW) + counters added / seen / skipped
```

Failures never abort the whole run: every exception is classified into a
`FeedFailure` code (see [backend.md](backend.md#feed-failure-codes)), and
`FeedHealthService` records the last check time, the last success time, and the
error per feed. The UI shows the health state in the feed tooltip.

### Scheduling

- Each feed carries a refresh schedule in the user configuration payload: a cron
  expression (default `0 */15 * ? * *`, every 15 minutes) or, when no valid cron
  is set, a fixed interval in minutes (`refreshMinutes`). `DynamicScheduler`
  registers one job per feed and reschedules when the configuration changes.
- The feed configuration also holds health fields: `lastCheckedAt`, `lastOkAt`,
  `lastErrorAt`, `lastErrorCode` / `lastErrorMessage`, `fetchFailureCount`,
  `nextRunAt`, and `nextRetryAt`.
- A separate cleanup job runs every 15 minutes (5 minutes after start) and,
  per profile:
  - marks items as read after `daysForSetRead` days and deletes items older
    than `daysForCleanRssItems` days (both from the application configuration),
  - deletes items of feeds that define a per-feed retention (`cleanMinutes`),
  - purges read markers older than the per-profile TTL (`settings.readTtlDays`,
    falling back to `daysForSetRead`).

### Read lifecycle

Items have two statuses: `NEW` and `READ`.

- The list endpoints return only `NEW` items.
- Marking read, or deleting an item, sets the status to `READ` **and** writes a
  row into `read_marker`. The marker is the memory that survives cleanup: when
  the cleanup job deletes a `READ` item, the next fetch still sees the marker
  and does not resurrect the item as unread.
- Restoring an item sets it back to `NEW` and removes the marker.
- "Delete" is therefore a soft delete; there is no hard-delete endpoint.

## Data model

Four tables (JPA entities in `rss-backend/src/main/java/.../entity/`):

| Table         | Entity            | Purpose                                                        |
|---------------|-------------------|----------------------------------------------------------------|
| `app_config`  | `AppConfigEntity` | Singleton application settings; holds `defaultUserId` (the current profile) and retention days |
| `user_config` | `UserConfigEntity`| One row per profile: user name + JSON payload                  |
| `rss_item`    | `RssItem`         | Fetched feed items: identity, status, title, link, dates + JSON payload (description, media) |
| `read_marker` | `ReadMarker`      | Read memory: user, feed, link, sourceId hash, marked-at        |

Design notes:

- **JSON payloads.** `user_config` and `rss_item` store most of their content as
  JSON columns converted by JPA `AttributeConverter`s (`UserConfigPayload`,
  `AppConfigPayload`, `RssItemPayload`). This keeps the schema stable while the
  domain model evolves; the trade-off is that payload contents are not queryable
  in SQL.
- **Profile structure** (inside `UserConfigPayload`): a default cron expression,
  a list of `Group`s, and per-profile `settings` (reader settings: read-marker
  TTL, row heights, font sizes). Each `Group` holds a list of `RssConfig`
  (feed: URL, name, icon, refresh schedule, per-feed item retention,
  ETag / Last-Modified, health fields).
- **Item identity.** `rss_item.source_id` is always a 64-character SHA-256 hex
  digest of the feed item's GUID, link, id, or URL (`SourceIdHasher`). A fixed
  length keeps the column indexable on every supported DBMS (the previous design
  stored the raw link and hit the MySQL/InnoDB 3072-byte index limit).
- **Sequences.** IDs come from a portable sequence strategy; on databases
  without sequences (MySQL, SQLite) a fallback table is used.

### Schema migrations

Liquibase changelogs live in `rss-backend/src/main/resources/db/changelog/`
(files `000`–`003`, `010`, `011`, included by `liquibase-changeLog.xml`).
The schema is portable: it was verified to create correctly on H2, PostgreSQL,
Oracle, MySQL, MS SQL Server, and SQLite. Migrations run automatically on
backend start. To switch to another engine, see
[backend.md](backend.md#other-database-engines).

## Caching

A Caffeine cache named `config` (max 5 entries, 60-minute expiry) holds the
current user configuration. It is evicted on every configuration change
(profile create/rename/delete, feed changes, settings save), so readers always
see fresh data after a write.

## Security posture

The backend currently has **no authentication**:

- Spring Security is on the classpath but configured to permit all requests,
  with CSRF and HTTP Basic disabled (`WebConfig`).
- CORS allows every origin, method, and header.

This is deliberate for a local, single-household tool, but it means the backend
must not be exposed to untrusted networks as-is. See the warnings in
[deployment.md](deployment.md#production-notes).

## Frontend structure

The frontend enforces a strict layer structure with
`eslint-plugin-boundaries` (configuration in `rss-frontend/eslint.boundaries.js`):

```
src/
├── app/        # shell: router, error boundaries, bootstrap, theme
├── features/   # pages: rss-list, settings, header
└── shared/     # api, stores, i18n, ui kit, lib, models
```

Allowed dependencies:

- `shared` → `shared`
- `features` → `shared`
- `features` → another `feature` only through its public entry
  (`index.tsx` or `*.page.tsx`)
- `app` → `features` (entry files only) and `shared`

State management combines **zustand** (store creation) with **leo-query**
(queries and effects on top of the store). Every store exposes both a suspense
hook and a non-suspense hook; pages use the non-suspense variants so that one
failing endpoint cannot blank the whole reader. Details:
[frontend.md](frontend.md).

## Testing layout

- Backend tests: `rss-backend/src/test/java` (standard Maven layout).
- Frontend tests: `rss-frontend/test/`, mirroring the `src/` structure; they are
  outside the production bundle by construction.
- Extension tests: `rss-chrome/test/` (node:test).
- Browser-level harnesses: `.e2e-fixtures/` at the repository root.

Details: [testing.md](testing.md).
