# Передача сессии: портируемость БД (05.12, вечер)

Воркстрим **отличен** от E2E-handoff `handoff-05-12-2026.md` (там дефекты DEF-81/80/… и очередь
пустая). Здесь — отдельная задача: сделать Liquibase-схему переносимой между СУБД и заменить
длинный `link` в `source_id` на фиксированный хэш. Этот файл — статус на конец 05.12 и план на
**06.12: PostgreSQL в Docker + основные тесты**.

> **Статус 06.12: план §2 выполнен полностью** — ворота пройдены, Docker-стенд поднят и проверен.
> Итоги и хвосты — в §4 в конце файла.

## 0. Контекст одной строкой

Цель прошлой сессии: схема корректно создаётся на **Oracle, MySQL, MS SQL Server, PostgreSQL,
SQLite (и H2)** через Liquibase; вместо длинного `link` в `source_id` хранится хэш, колонка
`item_uuid` удалена целиком (снимает лимит индекса MySQL/InnoDB utf8mb4 3072 байта).

## 1. Статус на конец 05.12 — план реализован и проверен

### Что изменено (не закоммичено!)

**Код (backend):**
- Новый `utils/SourceIdHasher.java` — SHA-256 от идентификатора → **64 hex-символа** (полный
  дайджест, без усечения; `HexFormat`, Java 25).
- `entity/RssItem.java` — поле `itemUuid` **удалено**.
- `service/RssLoaderService.java` — `sourceId = hash(guid | link | id | url)` в обоих парсерах;
  убран `.itemUuid(...)`; `isRead`/`exists` — только по `sourceId`.
- `service/ReadMarkerService.java` — удалён link-fallback (`isLinkTheIdentity`, поиск/удаление по
  `link`); `rememberAsRead` хэширует `link`, когда у записи нет своего `sourceId`;
  `remove(userId, sourceId)` — 2 аргумента.
- `repository/ReadMarkerRepository.java` / `RssItemRepository.java` — удалены
  `existsByUserIdAndLink`, `deleteByUserIdAndLink`, `findByLink`.
- `service/RssService.java` — вызовы `remove(...)` приведены к 2 аргументам.

**Changelog'и (`rss-backend/src/main/resources/db/changelog/`):**
- `scheme/changelog-003.xml` — убраны колонка `item_uuid`, индекс `idx_rss_item_link` и
  `item_uuid` из `idx_rss_item_user_group`.
- `scheme/changelog-011.xml` — `source_id` → `VARCHAR(64)` в `rss_item` и `read_marker`;
  backfill упрощён до `fetched_at` (хэш в SQL не вычислить портативно); удалён `idx_read_marker_link`.
- `scheme/changelog-012.xml` — **файл удалён** + include убран из `liquibase-changeLog.xml`
  (единственный changeset был `modifyDataType item_uuid`, он больше не нужен).
- `scheme/changelog-000/001/002/010.xml` — портативные типы/секвенции (сделано раньше в тот же день).

**Тесты:** `ReadMarkerServiceTest`, `RssLoaderServiceTest`, `RssServiceTest` — утверждения
`sourceId` теперь через `SourceIdHasher.hash(...)`, link-fallback-кейсы удалены, `remove`/`isRead`
в 2-аргументной форме.

### Проверки (всё зелёное)

| Проверка | Результат |
|---|---|
| `rtk mvn -pl rss-backend test` | **242 теста, 0 failures, 0 errors, BUILD SUCCESS** |
| Offline-SQL (Liquibase CLI 5.0.4, `updateSQL`) | exit 0 для **h2 / oracle / postgresql / mysql / mssql** |
| Секвенции vs fallback-таблицы | h2/oracle/postgresql/mssql → `CREATE SEQUENCE`; mysql/sqlite → `global_sequence`/`rss_item_sequence` (`global_sequence` стартует с **3**, сид использует id 1, 2) |
| MySQL-скрипт | нет индексов на длинных колонках; все ключи индексов ~264–408 байт ≪ лимита 3072 |
| **SQLite на реальной БД** | `update` exit 0: нет `item_uuid`, `source_id VARCHAR(64)`, лишних индексов, backfill `fetched_at` работает |

> SQLite **offline**-режим падает (`AddColumnStatement requires access to up to date database
> metadata`) — это ограничение Liquibase offline, **не** дефект changelog'а; на реальной БД всё
> проходит. Скрипты проверки: `C:\Users\andi\AppData\Local\Temp\opencode\offline-sql.ps1`,
> `sqlite-real2.ps1`, `SqliteProbe2.java`; сгенерированный SQL — `rss-backend/target/offline-*.sql`.

### Состояние

- **H2-БД `~/data/rssreader` удалена пользователем** — пересоздастся заново при следующем старте
  (именно этот сценарий changelog'и и проектируют; проблема контрольных сумм снята).
- **Изменения НЕ закоммичены** (17 modified + 1 deleted + 1 новый файл). Последний коммит — `71bc3ab`.
  Первый шаг завтра (или сейчас) — закоммитить по слоям.

## 2. План на 06.12: PostgreSQL в Docker + основные тесты

### 2.0. Предшественник (обязательно)

В `rss-backend/pom.xml` **нет PostgreSQL-драйвера** (единственный — H2). Добавить (версия
управляется BOM Spring Boot 4.2.0, без `<version>`):

```xml
<dependency>
  <groupId>org.postgresql</groupId>
  <artifactId>postgresql</artifactId>
  <scope>runtime</scope>
</dependency>
```

### 2.1. Что реально проверяется на PostgreSQL

Из 242 тестов **только `RssreaderApplicationTests.contextLoads()` трогает БД** (поднимает контекст
→ Liquibase создаёт схему → валидация). Остальные 241 — Mockito-юниты, БД-независимы, на PostgreSQL
ничего не доказывают. Поэтому «основные тесты на PostgreSQL» = **`contextLoads` + (желательно)
новый фокусный интеграционный тест**. Честно зафиксировать: прогон юнит-_suite'а на PostgreSQL —
это не проверка переносимости, проверка — только схема + JPA-пути.

### 2.2. Поднять PostgreSQL в Docker

Вариант A — ручной контейнер (можно инспектировать/переиспользовать):

```powershell
docker run --name rssreader-pg -e POSTGRES_DB=rssreader `
  -e POSTGRES_USER=rssreader -e POSTGRES_PASSWORD=rssreader `
  -p 5432:5432 -d postgres:16
# остановка/очистка: docker rm -f rssreader-pg
```

Вариант B — **Testcontainers (рекомендуется)**: контейнер поднимается сам, тест воспроизводим,
нет ручного состояния. Зависимости (test scope): `spring-boot-testcontainers`,
`org.testcontainers:postgresql`, `org.testcontainers:junit-jupiter`.

### 2.3. Подключение (рантайм-приложение читает эти env)

`rss-backend/src/main/resources/application.properties` уже параметризован:

```
DB_URL=jdbc:postgresql://localhost:5432/rssreader
DB_DRIVER=org.postgresql.Driver
DB_JPA_PLATFORM=org.hibernate.dialect.PostgreSQLDialect
DB_LOGIN=rssreader
DB_PASS=rssreader
```

### 2.4. Как прогнать тесты на PostgreSQL

Тестовый `src/test/resources/application.properties` **хардкодит H2 in-memory** — его нужно
переопределить. Два рабочих пути:

**Путь 1 — Testcontainers + `@ServiceConnection` (рекомендуется).** Новый тест, который сам
поднимает PG-контейнер и подставляет datasource:

```java
@SpringBootTest
@Testcontainers
class RssreaderPostgresIT {
  @Container
  @ServiceConnection
  static PostgreSQLContainer<?> pg = new PostgreSQLContainer<>("postgres:16");

  @Test void liquibaseCreatesSchemaOnPostgres() { /* контекст + Liquibase уже отработали */ }
}
```

`@ServiceConnection` автоматически проставляет `spring.datasource.*` и драйвер из контейнера —
H2-конфиг из test-properties не мешает.

**Путь 2 — ручной Docker + переопределение datasource.** Поднять контейнер (2.2A) и запустить
`contextLoads` с переопределением URL/драйвера/диалекта (через `@DynamicPropertySource` или
отдельный тестовый профиль), чтобы не трогать H2-конфиг по умолчанию.

### 2.5. Фокусный интеграционный тест (целесообразно добавить)

`contextLoads` доказывает только «схема создалась». Чтобы проверить переносимость **поведения**,
добавить на PostgreSQL (через Testcontainers) 2–3 кейса на реальные JPA-пути:
- сохранение `RssItem` с `sourceId` = 64-символьный хэш (влезает в `VARCHAR(64)`);
- дедупликация по `sourceId` (`findByUserIdAndRssUuidAndSourceId`);
- `ReadMarker` + `existsByUserIdAndSourceId` (индекс `idx_read_marker_source`).

### 2.6. Ворота в конце сессии

`rtk mvn -pl rss-backend test` (юнит-suite на H2 должен остаться зелёным — 242) + новый
PG-интеграционный тест зелёный. Затем коммит по слоям и обновление этого файла.

## 3. Грабли / на что обратить внимание

- **PostgreSQL-драйвера нет в pom** — без него и рантайм, и тесты на PG не стартуют (п. 2.0).
- **Test-конфиг хардкодит H2** — не забыть переопределить datasource для PG-теста (п. 2.4), иначе
  «зелёный» тест будет гонять H2, а не PostgreSQL (ложная уверенность).
- **`DB_JPA_PLATFORM`** должен быть `org.hibernate.dialect.PostgreSQLDialect` (в рантайм-env),
  иначе Hibernate подставит H2-диалект.
- **Liquibase на пустой PG создаёт схему с нуля** — это и есть проверка переносимости; на уже
  существующей БД с чужой историей будут расхождения контрольных сумм (как было с H2).
- **`global_sequence` стартует с 3** (сид changelog-010 использует id 1, 2) — не «чинить» в 1.
- **Хэш — на уровне приложения** (`SourceIdHasher`), в SQL его не воспроизвести: backfill
  `source_id` сознательно не делается, старые строки получают `NULL source_id` до следующего
  refresh фида. На свежей PG-БД таких строк нет.
- **CRLF**: правки через `edit` сохраняют EOL; диагностика `rtk git ls-files --eol --modified`
  (смотреть `w/mixed`, не `w/crlf`).
- **Изменения не закоммичены** — первый шаг завтра закоммитить (иначе handoff ссылается на
  «воздух»).

## 4. Статус 06.12 — план §2 выполнен

### Что сделано (закоммичено)

| Коммит | Содержание |
|---|---|
| `e3df022` | §2.0: PostgreSQL-драйвер + Testcontainers в pom; PG-IT под opt-in профилем `postgres-it` (failsafe привязан к фазам только внутри профиля — обычный `mvn test`/`verify` Docker не требует) |
| `ed2a71b` | §2.5: `RssreaderPostgresIT` — Testcontainers + `@ServiceConnection` + `@DynamicPropertySource` для диалекта (грабля «ложной уверенности» из §2.4 закрыта). 4 кейса: `runsAgainstPostgres` (доказывает, что гоняется реально на PG, а не на H2 из test-конфига), сохранение `RssItem` с 64-символьным хэшем, дедупликация по `sourceId`, round-trip `ReadMarker` |
| `362c37c` | Docker-окружение: Dockerfile backend (maven 3.10.2/temurin 25 → jre-alpine, non-root, кэш зависимостей отдельным слоем), frontend (node 24 → nginx-unprivileged, SPA-fallback + кэш hashed-ассетов), `docker-compose.yml`: PostgreSQL 17-alpine + healthcheck, backend с `DB_*`-env, публикация 8080 (фронтенд ходит в API напрямую на `localhost:8080`) |
| `104421f` | Версия контейнера в `RssreaderPostgresIT` запинена на `postgres:17-alpine` — та же мажорная версия, что в compose (раньше был `postgres:latest`) |

### Ворота §2.6 — пройдены (прогон 06.12)

| Проверка | Результат |
|---|---|
| `rtk mvn -pl rss-backend verify -Ppostgres-it` | **BUILD SUCCESS**: юнит-suite **242/242**, PG-IT **4/4** (failsafe: ~26 с, реальный PostgreSQL) |
| `rtk npm test` (frontend) | **168/168** (18 файлов) |
| Docker-стенд (`docker compose up -d`) | postgres (healthy) + backend + frontend — все Up |
| Liquibase на пустой PG | схема с нуля: 6 таблиц (`rss_item`, `read_marker`, `app_config`, `user_config` + changelog-таблицы) |
| API-смоук на PG | `/app-config/get` → 200 с конфигом; `/user/find` → 200 (сид-пользователь DEFAULT) |
| Фронтенд | nginx-unprivileged → 200 на :3000 |

### Хвосты (не блокирующие)

- **E2E в браузере против Docker-стенда не гонялся** — API-смоук прошёл, полный UI-флоу
  (фронт → бэк → PG) в браузере не проверялся.
- Контейнер `some-postgres` (postgres:19, user `test`) — остаток, к проекту не относится;
  можно `docker rm -f some-postgres`.
- Maven-предупреждение `parent.relativePath` в `rss-backend/pom.xml` (указывает на `rss-reader`,
  а не на spring-boot-starter-parent) — существовало до этого воркстрима, не блокирует.