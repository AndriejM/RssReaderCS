package pl.andriejsoft.rssreader.service;

import com.apptasticsoftware.rssreader.Item;
import com.apptasticsoftware.rssreader.RssReader;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import pl.andriejsoft.rssreader.entity.RssItem;
import pl.andriejsoft.rssreader.entity.RssItemProjection;
import pl.andriejsoft.rssreader.entity.model.JobParams;
import pl.andriejsoft.rssreader.entity.model.RssConfig;
import pl.andriejsoft.rssreader.entity.model.RssItemPayload;
import pl.andriejsoft.rssreader.enums.SourceIdType;
import pl.andriejsoft.rssreader.repository.RssItemRepository;
import pl.andriejsoft.rssreader.utils.InvalidXmlCharacterFilter;
import pl.andriejsoft.rssreader.utils.SourceIdHasher;
import pl.andriejsoft.rssreader.utils.XmlFeedProbe;

@Service
@RequiredArgsConstructor
@Slf4j
public class RssLoaderService {

  private static final int MAX_ITEMS_PER_FEED = 250;
  private static final int MAX_ITEMS_TOTAL = 2000;
  private static final int MAX_PREVIEW_CHARS = 8000;
  private static final int MAX_FEED_BYTES = 5_000_000;
  private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(20);
  private static final String USER_AGENT = "RssReader/2.0";

  private final RssItemRepository rssItemRepository;
  private final ReadMarkerService readMarkerService;
  private final FeedHealthService feedHealthService;
  private final EncodingService encodingService;
  private final FaviconService faviconService;
  private final HttpClient httpClient;
  private final ObjectMapper objectMapper;

  public RssLoadResult loadRss(JobParams jobParams) {
    return loadRss(jobParams.getUserId(), jobParams.getGroupUuid(), jobParams.getRss());
  }

  public RssLoadResult loadRss(Long userId, String groupUuid, RssConfig rss) {
    if (rss == null || !StringUtils.hasText(rss.getUrl())) {
      return RssLoadResult.builder().ok(false).error("Feed URL is empty").build();
    }
    try {
      FetchResponse response = fetch(rss);
      if (response.notModified()) {
        feedHealthService.recordSuccess(userId, rss.getUuid(), rss.getEtag(), rss.getLastModified(),
            rss.getLastFetchedAt());
        return RssLoadResult.builder().ok(true).notModified(true).build();
      }
      if (response.status() >= 400) {
        FeedFailure failure = FeedFailure.httpError(response.status());
        feedHealthService.recordFailure(userId, rss.getUuid(), failure.code(), failure.message());
        return RssLoadResult.builder().ok(false).error(failure.message()).build();
      }

      String decoded = encodingService.decode(response.body(), response.contentType());
      List<FeedEntry> entries = parse(decoded, response.contentType());
      if (entries.isEmpty()) {
        // DEF-15: ни одной записи — это не успех. RSS-ридер не отдаёт ошибку разбора
        // наружу, поэтому обрезанный XML приходил сюда как пустой список, и фид
        // выглядел здоровым: ok:true, lastOkAt обновлён, бейдж «ОК».
        FeedFailure failure = emptyFeedFailure(decoded, response.contentType());
        log.warn("Feed {} yielded no items [{}] {}", rss.getUrl(), failure.code(), failure.message());
        feedHealthService.recordFailure(userId, rss.getUuid(), failure.code(), failure.message());
        return RssLoadResult.builder().ok(false).error(failure.message()).build();
      }
      entries.sort(Comparator.comparing(FeedEntry::pubDate,
          Comparator.nullsFirst(Comparator.naturalOrder())).reversed());

      int added = 0;
      int skipped = 0;
      for (FeedEntry entry : entries) {
        if (saveIfNew(userId, groupUuid, rss, entry)) {
          added++;
        } else {
          skipped++;
        }
      }

      // DEF-80: перепрашиваем не только пустую иконку, но и устаревший фолбэк без порта,
      // который до DEF-44 сохранил загрузчик (иначе битый адрес не лечится сам).
      if (!StringUtils.hasText(rss.getIcon())
          || FaviconService.isStaleFallbackIcon(rss.getUrl(), rss.getIcon())) {
        String icon = faviconService.fetchIcon(rss.getUrl());
        if (StringUtils.hasText(icon)) {
          rss.setIcon(icon);
          feedHealthService.updateIcon(userId, rss.getUuid(), icon);
        }
      }

      LocalDateTime fetchedAt = LocalDateTime.now();
      rss.setLastFetchedAt(fetchedAt);
      feedHealthService.recordSuccess(userId, rss.getUuid(), response.etag(), response.lastModified(),
          fetchedAt);
      return RssLoadResult.builder()
          .ok(true)
          .added(added)
          .skipped(skipped)
          .seen(entries.size())
          .build();
    } catch (Exception e) {
      FeedFailure failure = FeedFailure.of(e, rss.getUrl());
      log.warn("Failed to load feed {} [{}] {}", rss.getUrl(), failure.code(), failure.message(), e);
      feedHealthService.recordFailure(userId, rss.getUuid(), failure.code(), failure.message());
      return RssLoadResult.builder().ok(false).error(failure.message()).build();
    }
  }

  public void setReadStatusForExpiredItems(Long userId, LocalDateTime expiredDate) {
    rssItemRepository.setStatusByUserIdAndStatusAndPubDate(userId, expiredDate);
  }

  /**
   * DEF-64: до удаления строки оставляем о ней read-маркер. Иначе джоба чистки стирает
   * запись вместе с единственной памятью о ней, а {@code saveIfNew} на ближайшем refresh
   * не находит ни маркера, ни строки и возвращает её в ленту непрочитанной — цикл
   * повторяется каждые 15 минут, пока лента отдаёт эти записи.
   */
  @Transactional
  public void deleteForExpiredItems(Long userId, LocalDateTime expiredDate) {
    for (RssItemProjection item : rssItemRepository.findReadItemsOlderThan(userId, expiredDate)) {
      readMarkerService.rememberAsRead(item);
    }
    rssItemRepository.deleteByUserIdAndStatusAndPubDate(userId, expiredDate);
  }

  @Transactional
  public void deleteFeedItemsBefore(Long userId, String rssUuid, LocalDateTime expiredDate) {
    for (RssItemProjection item
        : rssItemRepository.findFeedItemsOlderThan(userId, rssUuid, expiredDate)) {
      readMarkerService.rememberAsRead(item);
    }
    rssItemRepository.deleteByUserIdAndRssUuidAndPubDateBefore(userId, rssUuid, expiredDate);
  }

  public void deleteAllItemsBefore(Long userId, LocalDateTime expiredDate) {
    rssItemRepository.deleteAllByUserIdAndPubDateBefore(userId, expiredDate);
  }

  private FetchResponse fetch(RssConfig rss) throws Exception {
    HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(rss.getUrl()))
        .timeout(REQUEST_TIMEOUT)
        .header("User-Agent", USER_AGENT)
        .header("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.8")
        .header("Accept-Encoding", "identity")
        .GET();
    if (StringUtils.hasText(rss.getEtag())) {
      builder.header("If-None-Match", rss.getEtag());
    }
    if (StringUtils.hasText(rss.getLastModified())) {
      builder.header("If-Modified-Since", rss.getLastModified());
    }

    HttpResponse<byte[]> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofByteArray());
    String etag = response.headers().firstValue("ETag").orElse(null);
    String lastModified = response.headers().firstValue("Last-Modified").orElse(null);
    String contentType = response.headers().firstValue("Content-Type").orElse(null);
    byte[] body = response.body() == null ? new byte[0] : response.body();
    if (body.length > MAX_FEED_BYTES) {
      throw new IllegalStateException("Feed is too large");
    }
    return new FetchResponse(response.statusCode(), contentType, etag, lastModified, body,
        response.statusCode() == 304);
  }

  private List<FeedEntry> parse(String decoded, String contentType) throws Exception {
    if (!StringUtils.hasText(decoded)) {
      return new ArrayList<>();
    }
    String trimmed = decoded.trim();
    if (isJson(contentType, trimmed)) {
      return parseJsonFeed(trimmed);
    }
    return parseXmlFeed(decoded);
  }

  /**
   * DEF-15: почему из фида не прочиталось ни одной записи. JSON-разбор (Jackson) ошибку
   * бросает, и она уходит в общий {@code catch}, а XML-ридер — нет, поэтому кривой XML
   * различаем отдельной пробой ({@code XmlFeedProbe}).
   */
  private FeedFailure emptyFeedFailure(String decoded, String contentType) {
    if (!StringUtils.hasText(decoded)) {
      return FeedFailure.emptyResponse();
    }
    if (isJson(contentType, decoded.trim())) {
      return FeedFailure.emptyFeed();
    }
    InputStream stream = new InvalidXmlCharacterFilter()
        .filter(new ByteArrayInputStream(decoded.getBytes(StandardCharsets.UTF_8)));
    return XmlFeedProbe.firstProblem(stream)
        .map(FeedFailure::parseError)
        .orElseGet(FeedFailure::emptyFeed);
  }

  private boolean isJson(String contentType, String trimmed) {
    if (StringUtils.hasText(contentType) && contentType.toLowerCase().contains("json")) {
      return true;
    }
    return trimmed.startsWith("{");
  }

  private List<FeedEntry> parseXmlFeed(String decoded) throws Exception {
    RssReader rssReader = new RssReader();
    byte[] bytes = decoded.getBytes(StandardCharsets.UTF_8);
    InputStream stream = new InvalidXmlCharacterFilter().filter(new ByteArrayInputStream(bytes));
    List<Item> items = rssReader.read(stream).toList();
    List<FeedEntry> entries = new ArrayList<>(items.size());
    for (Item item : items) {
      String link = item.getLink().filter(StringUtils::hasText).orElse(null);
      String guid = item.getGuid().filter(StringUtils::hasText).orElse(null);
      String identity = StringUtils.hasText(guid) ? guid : link;
      if (!StringUtils.hasText(identity)) {
        continue;
      }
      entries.add(new FeedEntry(
          SourceIdHasher.hash(identity),
          StringUtils.hasText(guid) ? SourceIdType.GUID : SourceIdType.LINK,
          link,
          item.getTitle().orElse(null),
          getPubDate(item),
          cleanDescription(item.getDescription().orElse(item.getContent().orElse(null)))
      ));
    }
    return entries;
  }

  private List<FeedEntry> parseJsonFeed(String decoded) throws Exception {
    JsonNode root = objectMapper.readTree(decoded);
    JsonNode items = root.path("items");
    if (!items.isArray()) {
      return new ArrayList<>();
    }
    List<FeedEntry> entries = new ArrayList<>();
    for (JsonNode item : items) {
      String id = text(item, "id");
      String url = text(item, "url");
      String externalUrl = text(item, "external_url");
      String identity = StringUtils.hasText(id) ? id : url;
      if (!StringUtils.hasText(identity)) {
        continue;
      }
      String link = StringUtils.hasText(url) ? url : externalUrl;
      String description = cleanDescription(firstText(item, "content_text", "content_html"));
      entries.add(new FeedEntry(
          SourceIdHasher.hash(identity),
          SourceIdType.JSON_ID,
          link,
          text(item, "title"),
          parseDate(firstText(item, "date_published", "date_modified")),
          description
      ));
    }
    return entries;
  }

  private boolean saveIfNew(Long userId, String groupUuid, RssConfig rss, FeedEntry entry) {
    String sourceId = entry.sourceId();
    String link = entry.link();
    if (!StringUtils.hasText(sourceId)) {
      return false;
    }

    if (readMarkerService.isRead(userId, sourceId)) {
      log.trace("Item {} is already read, skipped.", sourceId);
      return false;
    }

    if (exists(userId, rss.getUuid(), sourceId)) {
      log.trace("Item {} is exists, skipped.", sourceId);
      return false;
    }

    if (rssItemRepository.countByUserIdAndRssUuid(userId, rss.getUuid()) >= MAX_ITEMS_PER_FEED
        || rssItemRepository.countByUserId(userId) >= MAX_ITEMS_TOTAL) {
      log.trace("Item cap reached for user {} feed {}", userId, rss.getUuid());
      return false;
    }

    RssItemPayload rssItemPayload = RssItemPayload.builder()
        .title(entry.title())
        .link(link)
        .description(entry.description())
        .pubDate(entry.pubDate())
        .build();

    RssItem rssItem = RssItem.builder()
        .userId(userId)
        .groupUuid(groupUuid)
        .rssUuid(rss.getUuid())
        .sourceId(sourceId)
        .sourceIdType(entry.sourceIdType())
        .feedName(rss.getName())
        .link(link)
        .title(entry.title())
        .pubDate(entry.pubDate())
        .fetchedAt(LocalDateTime.now())
        .itemPayload(rssItemPayload)
        .build();

    rssItemRepository.save(rssItem);
    log.info("Rss item loaded successfully for {}", sourceId);
    return true;
  }

  /**
   * Дедупликация — только по {@code sourceId}. Ссылка на неё не тянет: у форума или
   * рассылки десятки разных записей с одним и тем же {@code <link>}, и проверка по ссылке
   * съедала все, кроме первой (DEF-19). Когда {@code <guid>} у записи нет, парсер делает
   * идентификатором саму ссылку ({@link SourceIdType#LINK}), так что и этот случай закрыт
   * поиском по {@code sourceId}.
   */
  private boolean exists(Long userId, String rssUuid, String sourceId) {
    return StringUtils.hasText(sourceId)
        && rssItemRepository.findByUserIdAndRssUuidAndSourceId(userId, rssUuid, sourceId).isPresent();
  }

  private LocalDateTime getPubDate(Item item) {
    return item.getPubDateZonedDateTime()
        .map(RssLoaderService::toServerZone)
        .orElseGet(() -> item.getUpdatedZonedDateTime().map(RssLoaderService::toServerZone).orElse(null));
  }

  private LocalDateTime parseDate(String value) {
    if (!StringUtils.hasText(value)) {
      return null;
    }
    try {
      return toServerZone(OffsetDateTime.parse(value));
    } catch (DateTimeParseException e) {
      return null;
    }
  }

  /**
   * Момент из ленты приводится к зоне сервера (DEF-62). В {@code rss_item.pub_date}
   * лежит {@code LocalDateTime}, а сравнивается он с {@code LocalDateTime.now()} —
   * то есть вся шкала приложения местная. {@code toLocalDateTime()} без смены зоны
   * отбрасывает смещение ленты, не погасив его: запись, опубликованная «только что»
   * ({@code pubDate} в GMT), при зоне сервера UTC+1 хранилась часовой давности, и
   * джоба чистки с {@code cleanMinutes=60} срезала её как просроченную.
   */
  private static LocalDateTime toServerZone(ZonedDateTime value) {
    return value.withZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime();
  }

  private static LocalDateTime toServerZone(OffsetDateTime value) {
    return value.atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime();
  }

  private String firstText(JsonNode node, String... fields) {
    for (String field : fields) {
      String value = text(node, field);
      if (StringUtils.hasText(value)) {
        return value;
      }
    }
    return null;
  }

  private String text(JsonNode node, String field) {
    return Optional.ofNullable(node.get(field))
        .filter(JsonNode::isTextual)
        .map(JsonNode::asText)
        .orElse(null);
  }

  private String cleanDescription(String description) {
    if (description == null) {
      return null;
    }
    String cleaned = description.trim().replaceAll("\\{", "[").replaceAll("}", "]");
    if (cleaned.length() > MAX_PREVIEW_CHARS) {
      return cleaned.substring(0, MAX_PREVIEW_CHARS);
    }
    return cleaned;
  }

  private record FetchResponse(
      int status,
      String contentType,
      String etag,
      String lastModified,
      byte[] body,
      boolean notModified) {

  }
}
