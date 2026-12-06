# Развёртывание

Стратегия развёртывания RssReader — Docker-first: два образа приложений и база
PostgreSQL, скоординированные `docker-compose.yml` в корне репозитория.

## Стек

```
docker-compose.yml
├── postgres   postgres:17-alpine            (volume: postgres-data)
├── backend    rss-backend/Dockerfile        host port 8080
└── frontend   rss-frontend/Dockerfile       host port 3000 → container 8080
```

| Сервис   | Контекст сборки | Порт на хосте | Окружение                                     |
|----------|------------------|---------------|------------------------------------------------|
| postgres | официальный образ | –           | `POSTGRES_DB/USER/PASSWORD = rssreader`        |
| backend  | `./rss-backend`  | 8080          | `DB_URL`, `DB_DRIVER`, `DB_LOGIN`, `DB_PASS`, `DB_JPA_PLATFORM` (заданы на PostgreSQL) |
| frontend | `./rss-frontend` | 3000          | –                                              |

Контейнер фронтенда — чистый nginx; с бэкендом он не общается. **Браузер**
обращается к бэкенду напрямую по адресу `http://localhost:8080` (URL
компилируется в бандл — см. предупреждение ниже).

## Команды

```bash
# Собрать и запустить всё в фоне
docker compose up -d --build

# Статус и логи
docker compose ps
docker compose logs -f backend

# Остановить (том с базой данных сохраняется)
docker compose down

# Остановить и удалить все данные
docker compose down -v
```

## Образы

### Бэкенд (`rss-backend/Dockerfile`)

Два этапа:

1. **Сборка** — `maven:3.10.2-eclipse-temurin-25-alpine`; зависимости
   разрешаются в отдельном слое (`dependency:go-offline`), который
   инвалидируется только при изменении `pom.xml`; `mvn package -DskipTests`.
2. **Рантайм** — `eclipse-temurin:25-jre-alpine`, работает под непривилегированным
   пользователем, слушает 8080.

Тесты при сборке образа пропускаются; запускайте их в CI или перед сборкой
(`mvn test`, опционально `mvn verify -Ppostgres-it`).

### Фронтенд (`rss-frontend/Dockerfile`)

Два этапа:

1. **Сборка** — `node:24-alpine`; `npm ci` в кэшируемом слое, затем
   `npm run build` (`tsc -b` + `vite build`). Сборка принимает build-аргумент
   `VITE_API_BASE_URL` (по умолчанию: `http://localhost:8080`) — базовый URL API
   компилируется в бандл.
2. **Рантайм** — `nginx/nginx-unprivileged:alpine-slim` (непривилегированный,
   слушает 8080). `nginx.conf` добавляет SPA-fallback (`try_files ... /index.html`)
   и годовое immutable-кэширование для хэшированных ассетов.

`.dockerignore` не пускает `node_modules/` и `dist/` в контекст сборки.

## База данных

- Docker Compose использует PostgreSQL 17; данные хранятся в именованном томе
  `postgres-data`.
- Запуск бэкенда **без** Docker (`java -jar app.jar`) откатывается на файловую
  базу H2 по пути `~/data/rssreader`, если не заданы переменные `DB_*`.
- Резервная копия (Compose-стек):

```bash
docker compose exec postgres pg_dump -U rssreader rssreader > backup.sql
```

- Восстановление:

```bash
docker compose exec -T postgres psql -U rssreader rssreader < backup.sql
```

## Обновление

```bash
git pull
docker compose up -d --build
```

Liquibase применяет миграции схемы автоматически при старте бэкенда.

## Заметки для продакшена

Приложение спроектировано как **локальный инструмент доверенной сети**. Перед
выставлением за пределы localhost разберитесь с этими пунктами:

1. **Нет аутентификации.** Все эндпоинты открыты (`WebConfig` разрешает каждый
   запрос, CSRF отключён). Любой, кто может достучаться до порта 8080, может
   читать и изменять все профили. Поставьте бэкенд за reverse-proxy с
   аутентификацией или ограничьте его правилами firewall.
2. **CORS открыт полностью** (любой origin). Та же рекомендация, что выше.
3. **URL API компилируется в бандл фронтенда на этапе сборки.** По умолчанию это
   `http://localhost:8080`, что работает, когда каждый пользователь запускает
   стек на своей машине. Для развёртывания на общем сервере соберите фронтенд с
   публичным адресом бэкенда:

   ```bash
   docker compose build --build-arg VITE_API_BASE_URL=https://api.example.com frontend
   ```

   или задайте `VITE_API_BASE_URL` в окружении сборки / файле `.env` (см.
   `rss-frontend/.env.example`). Явно пустое значение делает запросы same-origin
   относительными — так нужно, когда reverse-proxy отдаёт фронтенд и бэкенд под
   одним именем хоста.
4. **HTTPS** нигде не настроен; завершайте TLS на reverse-proxy, если стек
   выходит в локальную сеть.
5. **Секреты** в `docker-compose.yml` — значения по умолчанию для локального
   использования. Поменяйте учётные данные PostgreSQL для всего, что
   используется не только локально.