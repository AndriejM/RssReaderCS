# rss-backend

Spring Boot backend for RssReader: feed fetching on a schedule, storage
(JPA + Liquibase, H2 by default / PostgreSQL supported), and the REST API
used by the frontend and the Chrome extension.

Full documentation: [docs/backend.md](../docs/backend.md) in the repository
root; system design in [docs/architecture.md](../docs/architecture.md).

Quick reference:

```bash
mvn spring-boot:run               # run on http://localhost:8080 (H2 file DB auto-created)
mvn test                          # unit tests
mvn verify -Ppostgres-it          # + PostgreSQL integration test (needs Docker)
mvn spring-boot:run -Dspring-boot.run.profiles=h2   # with the H2 web console
```
