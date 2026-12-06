package pl.andriejsoft.rssreader;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.LocalDateTime;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import pl.andriejsoft.rssreader.entity.ReadMarker;
import pl.andriejsoft.rssreader.entity.RssItem;
import pl.andriejsoft.rssreader.enums.RssItemStatus;
import pl.andriejsoft.rssreader.enums.SourceIdType;
import pl.andriejsoft.rssreader.repository.ReadMarkerRepository;
import pl.andriejsoft.rssreader.repository.RssItemRepository;
import pl.andriejsoft.rssreader.utils.SourceIdHasher;

/**
 * Фокусный интеграционный тест переносимости схемы и JPA-путей на PostgreSQL
 * (handoff-05-12-db-portability §2.4–2.5).
 *
 * <p>Контейнер поднимает Testcontainers; {@code @ServiceConnection} contributing
 * connection details (url/driver/login/password) с приоритетом выше, чем
 * {@code spring.datasource.*} из тестового application.properties (там захардкожен H2 —
 * грабля «ложной уверенности» из §2.4). На диалект {@code @ServiceConnection} не влияет,
 * поэтому {@code spring.jpa.database-platform} переопределяется здесь же — как рантайм
 * получает его из {@code DB_JPA_PLATFORM}.
 *
 * <p>Все тесты идут на свежем PostgreSQL: схему с нуля создаёт Liquibase — это и есть
 * проверка переносимости changelog'ов (§2.3). {@code contextLoads} доказывает только
 * «схема создалась»; здесь проверяются реальные JPA-пути: сохранение {@code RssItem}
 * с 64-символьным хэшем {@code sourceId}, дедупликация по нему и round-trip
 * {@code ReadMarker}.
 */
@SpringBootTest
@Testcontainers
class RssreaderPostgresIT {

  // Версия запинена под docker-compose.yml (postgres:17-alpine): тест и стенд гоняются
  // на одной мажорной версии PostgreSQL; образ уже локальный, ничего тянуть не нужно.
  @Container
  @ServiceConnection
  static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:17-alpine");

  @DynamicPropertySource
  static void postgresDialect(DynamicPropertyRegistry registry) {
    registry.add("spring.jpa.database-platform", () -> "org.hibernate.dialect.PostgreSQLDialect");
  }

  @Autowired
  private DataSource dataSource;

  @Autowired
  private RssItemRepository rssItemRepository;

  @Autowired
  private ReadMarkerRepository readMarkerRepository;

  @Test
  void runsAgainstPostgres() throws SQLException {
    try (Connection connection = dataSource.getConnection()) {
      assertThat(connection.getMetaData().getDatabaseProductName()).isEqualTo("PostgreSQL");
    }
  }

  @Test
  void savesRssItemWithHashedSourceId() {
    String sourceId = SourceIdHasher.hash("https://example.com/item-1");
    assertThat(sourceId).hasSize(64);

    RssItem saved = rssItemRepository.save(RssItem.builder()
        .userId(1L)
        .groupUuid("group-1")
        .rssUuid("rss-1")
        .link("https://example.com/item-1")
        .title("Test item")
        .sourceId(sourceId)
        .sourceIdType(SourceIdType.LINK)
        .feedName("Test feed")
        .pubDate(LocalDateTime.now())
        .fetchedAt(LocalDateTime.now())
        .build());

    assertThat(saved.getId()).isNotNull();

    RssItem loaded = rssItemRepository.findById(saved.getId()).orElseThrow();
    assertThat(loaded.getSourceId()).isEqualTo(sourceId);
    assertThat(loaded.getTitle()).isEqualTo("Test item");
    assertThat(loaded.getStatus()).isEqualTo(RssItemStatus.NEW);
    assertThat(loaded.getSourceIdType()).isEqualTo(SourceIdType.LINK);
  }

  @Test
  void deduplicatesBySourceId() {
    String sourceId = SourceIdHasher.hash("https://example.com/item-2");
    rssItemRepository.save(RssItem.builder()
        .userId(2L)
        .groupUuid("group-2")
        .rssUuid("rss-2")
        .link("https://example.com/item-2")
        .sourceId(sourceId)
        .sourceIdType(SourceIdType.LINK)
        .build());

    assertThat(rssItemRepository.findByUserIdAndRssUuidAndSourceId(2L, "rss-2", sourceId))
        .isPresent();
    assertThat(rssItemRepository.findByUserIdAndRssUuidAndSourceId(2L, "rss-2", "other-source"))
        .isEmpty();
  }

  @Test
  void readMarkerRoundTrip() {
    String sourceId = SourceIdHasher.hash("https://example.com/item-3");
    readMarkerRepository.save(ReadMarker.builder()
        .userId(3L)
        .rssUuid("rss-3")
        .link("https://example.com/item-3")
        .sourceId(sourceId)
        .sourceIdType(SourceIdType.LINK)
        .markedAt(LocalDateTime.now())
        .build());

    assertThat(readMarkerRepository.existsByUserIdAndSourceId(3L, sourceId)).isTrue();
    assertThat(readMarkerRepository.existsByUserIdAndSourceId(3L, "missing")).isFalse();
  }
}
