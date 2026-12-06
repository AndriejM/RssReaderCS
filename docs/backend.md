# Backend (rss-backend)

Spring Boot service: feed fetching, storage, and the REST API used by the
frontend and the Chrome extension.

- Java 25, Spring Boot 4.2, Maven
- Persistence: Spring Data JPA + Liquibase; H2 by default, PostgreSQL supported
- Build: `mvn package` from the repository root or from `rss-backend/`
- Run: `mvn spring-boot:run` (listens on `http://localhost:8080`)

## Module layout

```
rss-backend/src/main/java/pl/andriejsoft/rssreader/
├── RssreaderApplication.java   # Spring Boot entry point
├── config/                     # Web (security + CORS), HTTP client, cache, Jackson, scheduler
├── controller/                 # REST endpoints (one controller per resource)
├── dto/                        # Request/response objects
├── entity/                     # JPA entities
│   ├── converter/              # JSON payload converters
│   └── model/                  # JSON payload models (Group, RssConfig, settings, ...)
├── enums/                      # RssItemStatus, SourceIdType, FieldType
├── exception/                  # RssReaderException family + @RestControllerAdvice
├── mapper/                     # Entity ↔ DTO mapping
├── repository/                 # Spring Data repositories
├── service/                    # Business logic (see table below)
└── utils/                      # SourceIdHasher, XmlFeedProbe, StringCompressor, ...
```

### Services

| Service              | Responsibility                                              |
|----------------------|-------------------------------------------------------------|
| `AppConfigService`   | Singleton application configuration (`app_config` table)    |
| `UserConfigService`  | Profiles, per-profile settings, cached current-user config  |
| `UserFacadeService`  | Cross-entity operations with validation (save config, switch current user, delete profile) |
| `FeedService`        | Feed list, export/import of the feed list as JSON           |
| `RssLoaderService`   | The feed fetch pipeline: HTTP, parse, dedup, persist        |
| `RssRefreshService`  | Manual refresh of one feed or all feeds of a user           |
| `RssService`         | Item queries and status changes (read/unread/delete/restore)|
| `ReadMarkerService`  | Read markers: remember, check, forget, purge by TTL         |
| `DynamicScheduler`   | Per-feed cron jobs and the cleanup job                      |
| `FeedLockService`    | Per-feed busy locks (one fetch per feed at a time)          |
| `FeedHealthService`  | Feed health statistics (last check/ok/error, failure count) |
| `FaviconService`     | Feed icon fetching and stale-fallback detection             |
| `EncodingService`    | Character encoding detection for feed bodies                 |
| `ArticleExtractor`   | Full-text extraction from an article page (jsoup)           |

## REST API

All endpoints return JSON. There is no authentication and no API prefix;
CORS allows every origin (see [architecture.md](architecture.md#security-posture)).

### Application configuration — `/app-config`

| Method | Path                          | Description                                    |
|--------|-------------------------------|------------------------------------------------|
| GET    | `/app-config/get`             | Current application configuration              |
| GET    | `/app-config/set-current-user/{userId}` | Switch the current profile         |
| POST   | `/app-config/save`            | Save application configuration (body: `AppConfigDto`) |

### Users — `/user`

| Method | Path          | Description                                  |
|--------|---------------|----------------------------------------------|
| GET    | `/user/find`  | List all users (id + name)                   |
| POST   | `/user/create`| Create a user (body: `UserDto`); gets a default group and schedule |
| PUT    | `/user/update`| Rename a user (body: `UserDto`)              |

### Profiles — `/user-config`

| Method | Path                        | Description                                    |
|--------|-----------------------------|------------------------------------------------|
| GET    | `/user-config/find`         | List all profiles                              |
| GET    | `/user-config/find/{id}`    | One profile; `404` when missing                |
| POST   | `/user-config/save`         | Save a profile (body: `UserConfigDto`)         |
| DELETE | `/user-config/delete/{id}`  | Delete a profile with its feeds and items      |
| GET    | `/user-config/{id}/settings`| Per-profile reader settings; `404` when missing |
| PUT    | `/user-config/{id}/settings`| Save per-profile settings (body: `UserSettingsPayload`) |

### Feeds — `/feeds`

| Method | Path                       | Description                                          |
|--------|----------------------------|------------------------------------------------------|
| GET    | `/feeds/{userId}`          | Feed list of a user (with health fields)             |
| GET    | `/feeds/export/{userId}`   | Export the feed list as JSON (`FeedExportDto`)       |
| POST   | `/feeds/import/{userId}`   | Import feeds (body: `FeedExportDto`); blank and already-known URLs are skipped |

### Items — `/rss`

| Method | Path                                   | Description                                          |
|--------|----------------------------------------|------------------------------------------------------|
| GET    | `/rss/list/{userId}`                   | All unread (`NEW`) items of a user                   |
| GET    | `/rss/list/{userId}/{groupUuid}`       | Unread items of one group                            |
| GET    | `/rss/unread-count/{userId}`           | Unread counter (used by the Chrome extension)        |
| GET    | `/rss/read-count/{userId}`             | Read counter                                         |
| GET    | `/rss/rss/{id}`                        | One item; `404` when missing                         |
| PUT    | `/rss/rss/{id}/set-status-read`        | Mark item read                                       |
| POST   | `/rss/rss/{id}/mark-read`              | Mark item read (alias of the endpoint above)         |
| POST   | `/rss/rss/{id}/mark-unread`            | Mark item unread                                     |
| DELETE | `/rss/rss/{id}`                        | Soft delete: item becomes read and a read marker is written |
| POST   | `/rss/rss/{id}/restore`                | Restore a deleted item (back to unread)              |
| POST   | `/rss/rss/{id}/full-text`              | Extract the full text of the item's article page     |
| POST   | `/rss/refresh/{userId}/{rssUuid}`      | Refresh one feed now                                 |
| POST   | `/rss/refresh-all/{userId}`            | Refresh all feeds of a user                          |

Notes:

- A missing item or profile returns `404` with an empty body (never `200` with
  an empty body — that was a past defect, DEF-58/DEF-70).
- Refresh results carry per-feed counters: `added`, `seen`, `skipped`,
  `notModified`, `busy`, and an `error` when the fetch failed.
- `full-text` returns the extracted title/text, a paragraph count, a `truncated`
  flag, and an `error` field when extraction failed (the item itself is still
  returned with `id`/`link`/`title`).

### Read markers — `/read-markers`

| Method | Path                     | Description                                          |
|--------|--------------------------|------------------------------------------------------|
| DELETE | `/read-markers/{userId}` | Forget all read markers of a user (items can reappear as unread) |

## Error handling

`ApiExceptionHandler` (`@RestControllerAdvice`) converts the exception family
into clean JSON bodies (`ApiErrorDto`: `timestamp`, `status`, `error`,
`message`, `path`). Stack traces are never sent to the client.

| Exception                  | Status |
|----------------------------|--------|
| `BusinessRuleException`    | 409 Conflict |
| `ResourceNotFoundException`| 404 Not Found |
| `RssReaderException` (other) | 500 Internal Server Error |

## Feed failure codes

Fetch failures are classified into stable codes stored on the feed configuration
(`lastErrorCode`) and shown in the UI:

| Code              | Meaning                                        |
|-------------------|------------------------------------------------|
| `INVALID_URL`     | The feed URL is not valid                      |
| `DNS_ERROR`       | DNS lookup failed                              |
| `CONNECT_ERROR`   | Could not connect (connection refused, closed) |
| `TIMEOUT`         | Connect or read timeout                        |
| `TLS_ERROR`       | TLS handshake failed                           |
| `NETWORK_ERROR`   | Other I/O errors (reset, etc.)                 |
| `PARSE_ERROR`     | The body is not valid RSS/Atom                 |
| `EMPTY_FEED`      | Valid feed without items                       |
| `HTTP_ERROR`      | Non-2xx HTTP status (message: `HTTP <code>`)   |
| `INVALID_SCHEDULE`| The feed's cron expression is invalid          |
| `FETCH_ERROR`     | Anything else (original message kept)          |

## Configuration

`application.properties` reads environment placeholders with local defaults:

| Property                    | Env var          | Default                                        |
|-----------------------------|------------------|------------------------------------------------|
| `spring.datasource.url`     | `DB_URL`         | `jdbc:h2:file:~/data/rssreader;AUTO_SERVER=TRUE` |
| `spring.datasource.driverClassName` | `DB_DRIVER` | `org.h2.Driver`                               |
| `spring.datasource.username`| `DB_LOGIN`       | `sa`                                           |
| `spring.datasource.password`| `DB_PASS`        | (empty)                                        |
| `spring.jpa.database-platform` | `DB_JPA_PLATFORM` | `org.hibernate.dialect.H2Dialect`           |

The `h2` profile (`application-h2.properties`) enables the H2 web console at
`/h2-console`.

Other fixed settings:

- HTTP client: JDK `HttpClient`, redirects followed, 10 s connect timeout;
  feed requests additionally carry a 20 s request timeout.
- Feed body cap: 5 MB.
- Cache: Caffeine cache `config` (max 5 entries, 60 min expiry), evicted on
  every configuration change.
- Logging: `pl.andriejsoft` at `debug`.

## Database

- Schema managed by Liquibase (`src/main/resources/db/changelog/`), applied
  automatically on start.
- Portable across H2, PostgreSQL, Oracle, MySQL, MS SQL Server, SQLite.
- Tables: `app_config`, `user_config`, `rss_item`, `read_marker` —
  see [architecture.md](architecture.md#data-model).

## Tests

- Unit tests: `src/test/java` — `mvn test` (JUnit 5, Mockito, AssertJ).
- PostgreSQL integration test: `RssreaderPostgresIT` runs under the opt-in
  profile: `mvn verify -Ppostgres-it` (Testcontainers, `postgres:17-alpine`,
  requires Docker).

Details: [testing.md](testing.md).
