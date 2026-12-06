# Бэкенд (rss-backend)

Сервис на Spring Boot: загрузка фидов, хранение и REST API, которым пользуются
фронтенд и расширение Chrome.

- Java 25, Spring Boot 4.2, Maven
- Персистентность: Spring Data JPA + Liquibase; по умолчанию H2, поддерживается PostgreSQL
- Сборка: `mvn package` из корня репозитория или из `rss-backend/`
- Запуск: `mvn spring-boot:run` (слушает `http://localhost:8080`)

## Структура модуля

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

### Сервисы

| Сервис              | Ответственность                                               |
|----------------------|----------------------------------------------------------------|
| `AppConfigService`   | Единственная конфигурация приложения (таблица `app_config`)    |
| `UserConfigService`  | Профили, настройки профиля, кэшированная конфигурация текущего пользователя |
| `UserFacadeService`  | Операции между сущностями с валидацией (сохранение конфигурации, смена текущего пользователя, удаление профиля) |
| `FeedService`        | Список фидов, экспорт/импорт списка фидов в JSON               |
| `RssLoaderService`   | Конвейер загрузки фида: HTTP, парсинг, дедупликация, сохранение |
| `RssRefreshService`  | Ручное обновление одного фида или всех фидов пользователя      |
| `RssService`         | Запросы записей и смена статусов (прочитано/не прочитано/удалить/восстановить) |
| `ReadMarkerService`  | Отметки о прочитанном: запомнить, проверить, забыть, очистить по TTL |
| `DynamicScheduler`   | Cron-задачи по фидам и задача очистки                          |
| `FeedLockService`    | Блокировки занятости по фидам (одна загрузка фида за раз)      |
| `FeedHealthService`  | Статистика состояния фидов (последняя проверка/успех/ошибка, счётчик сбоев) |
| `FaviconService`     | Загрузка иконок фидов и обнаружение устаревшего запасного варианта |
| `EncodingService`    | Определение кодировки для тел фидов                            |
| `ArticleExtractor`   | Извлечение полного текста со страницы статьи (jsoup)           |

## REST API

Все эндпоинты возвращают JSON. Аутентификации и префикса API нет;
CORS разрешает любой origin (см. [architecture.md](architecture.md#безопасность)).

### Конфигурация приложения — `/app-config`

| Метод | Путь                          | Описание                                       |
|--------|-------------------------------|-------------------------------------------------|
| GET    | `/app-config/get`             | Текущая конфигурация приложения                 |
| GET    | `/app-config/set-current-user/{userId}` | Сменить текущий профиль                |
| POST   | `/app-config/save`            | Сохранить конфигурацию приложения (тело: `AppConfigDto`) |

### Пользователи — `/user`

| Метод | Путь          | Описание                                         |
|--------|---------------|---------------------------------------------------|
| GET    | `/user/find`  | Список всех пользователей (id + имя)             |
| POST   | `/user/create`| Создать пользователя (тело: `UserDto`); получает группу и расписание по умолчанию |
| PUT    | `/user/update`| Переименовать пользователя (тело: `UserDto`)     |

### Профили — `/user-config`

| Метод | Путь                        | Описание                                       |
|--------|-----------------------------|-------------------------------------------------|
| GET    | `/user-config/find`         | Список всех профилей                           |
| GET    | `/user-config/find/{id}`    | Один профиль; `404`, если отсутствует          |
| POST   | `/user-config/save`         | Сохранить профиль (тело: `UserConfigDto`)      |
| DELETE | `/user-config/delete/{id}`  | Удалить профиль вместе с фидами и записями     |
| GET    | `/user-config/{id}/settings`| Настройки читалки профиля; `404`, если отсутствует |
| PUT    | `/user-config/{id}/settings`| Сохранить настройки профиля (тело: `UserSettingsPayload`) |

### Фиды — `/feeds`

| Метод | Путь                       | Описание                                             |
|--------|----------------------------|-------------------------------------------------------|
| GET    | `/feeds/{userId}`          | Список фидов пользователя (с полями состояния)        |
| GET    | `/feeds/export/{userId}`   | Экспорт списка фидов в JSON (`FeedExportDto`)         |
| POST   | `/feeds/import/{userId}`   | Импорт фидов (тело: `FeedExportDto`); пустые и уже известные URL пропускаются |

### Записи — `/rss`

| Метод | Путь                                   | Описание                                             |
|--------|----------------------------------------|-------------------------------------------------------|
| GET    | `/rss/list/{userId}`                   | Все непрочитанные (`NEW`) записи пользователя         |
| GET    | `/rss/list/{userId}/{groupUuid}`       | Непрочитанные записи одной группы                     |
| GET    | `/rss/unread-count/{userId}`           | Счётчик непрочитанных (используется расширением Chrome) |
| GET    | `/rss/read-count/{userId}`             | Счётчик прочитанных                                   |
| GET    | `/rss/rss/{id}`                        | Одна запись; `404`, если отсутствует                  |
| PUT    | `/rss/rss/{id}/set-status-read`        | Отметить запись прочитанной                           |
| POST   | `/rss/rss/{id}/mark-read`              | Отметить запись прочитанной (альиас эндпоинта выше)   |
| POST   | `/rss/rss/{id}/mark-unread`            | Отметить запись непрочитанной                         |
| DELETE | `/rss/rss/{id}`                        | Мягкое удаление: запись становится прочитанной, пишется отметка о прочитанном |
| POST   | `/rss/rss/{id}/restore`                | Восстановить удалённую запись (снова непрочитанная)   |
| POST   | `/rss/rss/{id}/full-text`              | Извлечь полный текст страницы статьи записи           |
| POST   | `/rss/refresh/{userId}/{rssUuid}`      | Обновить один фид прямо сейчас                        |
| POST   | `/rss/refresh-all/{userId}`            | Обновить все фиды пользователя                        |

Заметки:

- Отсутствующая запись или профиль возвращают `404` с пустым телом (никогда не
  `200` с пустым телом — это был прошлый дефект, DEF-58/DEF-70).
- Результаты обновления несут счётчики по фиду: `added`, `seen`, `skipped`,
  `notModified`, `busy` и `error`, если загрузка не удалась.
- `full-text` возвращает извлечённые заголовок/текст, число абзацев, флаг
  `truncated` и поле `error`, если извлечение не удалось (сама запись всё равно
  возвращается с `id`/`link`/`title`).

### Отметки о прочитанном — `/read-markers`

| Метод | Путь                     | Описание                                                 |
|--------|--------------------------|-----------------------------------------------------------|
| DELETE | `/read-markers/{userId}` | Забыть все отметки о прочитанном пользователя (записи могут снова появиться как непрочитанные) |

## Обработка ошибок

`ApiExceptionHandler` (`@RestControllerAdvice`) преобразует семейство исключений
в чистые JSON-тела (`ApiErrorDto`: `timestamp`, `status`, `error`, `message`,
`path`). Стектрейсы клиенту никогда не отправляются.

| Исключение                  | Статус |
|-----------------------------|--------|
| `BusinessRuleException`     | 409 Conflict |
| `ResourceNotFoundException` | 404 Not Found |
| `RssReaderException` (прочие) | 500 Internal Server Error |

## Коды ошибок фидов

Сбои загрузки классифицируются в стабильные коды, которые хранятся в конфигурации
фида (`lastErrorCode`) и показываются в UI:

| Код               | Значение                                             |
|-------------------|-------------------------------------------------------|
| `INVALID_URL`     | URL фида некорректен                                 |
| `DNS_ERROR`       | Не удалось разрешить DNS                             |
| `CONNECT_ERROR`   | Не удалось подключиться (соединение отклонено, закрыто) |
| `TIMEOUT`         | Таймаут подключения или чтения                       |
| `TLS_ERROR`       | Сбой TLS handshake                                   |
| `NETWORK_ERROR`   | Прочие I/O-ошибки (reset и т. п.)                    |
| `PARSE_ERROR`     | Тело не является валидным RSS/Atom                   |
| `EMPTY_FEED`      | Валидный фид без записей                             |
| `HTTP_ERROR`      | HTTP-статус не 2xx (сообщение: `HTTP <код>`)         |
| `INVALID_SCHEDULE`| Cron-выражение фида некорректно                      |
| `FETCH_ERROR`     | Всё остальное (исходное сообщение сохраняется)       |

## Конфигурация

`application.properties` читает плейсхолдеры окружения с локальными значениями
по умолчанию:

| Свойство                       | Переменная         | По умолчанию                                   |
|--------------------------------|--------------------|-------------------------------------------------|
| `spring.datasource.url`        | `DB_URL`           | `jdbc:h2:file:~/data/rssreader;AUTO_SERVER=TRUE` |
| `spring.datasource.driverClassName` | `DB_DRIVER`  | `org.h2.Driver`                                 |
| `spring.datasource.username`   | `DB_LOGIN`         | `sa`                                            |
| `spring.datasource.password`   | `DB_PASS`          | (пусто)                                         |
| `spring.jpa.database-platform` | `DB_JPA_PLATFORM`  | `org.hibernate.dialect.H2Dialect`               |

Профиль `h2` (`application-h2.properties`) включает веб-консоль H2 по адресу
`/h2-console`.

### Другие СУБД

Схема Liquibase переносима и проверена на H2, PostgreSQL, Oracle, MySQL,
MS SQL Server и SQLite. Переключение на другой движок занимает два шага:

1. Раскомментируйте зависимость драйвера в `rss-backend/pom.xml` (драйверы для
   Oracle, MySQL, MS SQL Server и SQLite уже там, закомментированы; версии
   управляются BOM Spring Boot, тег `<version>` не нужен).
2. Задайте переменные окружения `DB_*`, включая диалект в `DB_JPA_PLATFORM` —
   по умолчанию в `application.properties` стоит диалект H2, его нужно
   переопределить явно.

| Движок       | Зависимость драйвера (раскомментировать в pom.xml)              | `DB_JPA_PLATFORM`                        | Пример `DB_URL`                          |
|--------------|-------------------------------------------------------------------|-------------------------------------------|-------------------------------------------|
| H2 (по умолчанию) | встроена                                                    | `org.hibernate.dialect.H2Dialect`         | `jdbc:h2:file:~/data/rssreader;AUTO_SERVER=TRUE` |
| PostgreSQL   | `org.postgresql:postgresql` (уже подключена)                     | `org.hibernate.dialect.PostgreSQLDialect` | `jdbc:postgresql://localhost:5432/rssreader` |
| Oracle       | `com.oracle.database.jdbc:ojdbc17`                               | `org.hibernate.dialect.OracleDialect`     | `jdbc:oracle:thin:@//localhost:1521/FREEPDB1` |
| MySQL        | `com.mysql:mysql-connector-j`                                    | `org.hibernate.dialect.MySQLDialect`      | `jdbc:mysql://localhost:3306/rssreader`   |
| MS SQL Server | `com.microsoft.sqlserver:mssql-jdbc`                            | `org.hibernate.dialect.SQLServerDialect`  | `jdbc:sqlserver://localhost:1433;databaseName=rssreader` |
| SQLite       | `org.xerial:sqlite-jdbc` + `org.hibernate.orm:hibernate-community-dialects` | `org.hibernate.community.dialect.SQLiteDialect` | `jdbc:sqlite:rssreader.db` |

Заметки:

- Oracle: `ojdbc17` — линейка драйвера для JDK 17+ (этот проект работает на Java
  25); для старых JDK существует `ojdbc11`. Обе управляются BOM.
- SQLite: класс диалекта живёт в артефакте `hibernate-community-dialects`
  (`org.hibernate.community.dialect.SQLiteDialect`), а не в hibernate-core —
  обе зависимости нужно раскомментировать вместе.
- У MySQL и SQLite нет нативных последовательностей: Liquibase создаёт запасную
  таблицу `global_sequence` для id. Она начинается с 3, потому что сид использует
  id 1–2 — это намеренно, не «чините» это.
- Юнит-тесты всегда работают на H2 (`src/test/resources/application.properties`
  запинен на H2 in-memory). Единственный не-H2 автотест — интеграционный тест на
  PostgreSQL (`mvn verify -Ppostgres-it`).
- Что проверено на каждом движке: создание схемы (Liquibase offline SQL для
  H2/Oracle/PostgreSQL/MySQL/MS SQL Server плюс прогон на реальной базе для
  SQLite). Рантайм-поведение интеграционно протестировано только на PostgreSQL.

Прочие фиксированные настройки:

- HTTP-клиент: JDK `HttpClient`, редиректы следуются, таймаут подключения 10 с;
  запросы фидов дополнительно несут таймаут запроса 20 с.
- Лимит тела фида: 5 МБ.
- Кэш: Caffeine-кэш `config` (максимум 5 записей, истечение 60 мин), сбрасывается
  при каждом изменении конфигурации.
- Логирование: `pl.andriejsoft` на уровне `debug`.

## База данных

- Схема управляется Liquibase (`src/main/resources/db/changelog/`), применяется
  автоматически при старте.
- Переносима между H2, PostgreSQL, Oracle, MySQL, MS SQL Server, SQLite.
- Таблицы: `app_config`, `user_config`, `rss_item`, `read_marker` —
  см. [architecture.md](architecture.md#модель-данных).

## Тесты

- Юнит-тесты: `src/test/java` — `mvn test` (JUnit 5, Mockito, AssertJ).
- Интеграционный тест на PostgreSQL: `RssreaderPostgresIT` запускается под
  opt-in профилем: `mvn verify -Ppostgres-it` (Testcontainers, `postgres:17-alpine`,
  нужен Docker).

Подробнее: [testing.md](testing.md).