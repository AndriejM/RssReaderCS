package pl.andriejsoft.rssreader.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.ConnectException;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import pl.andriejsoft.rssreader.entity.RssItem;
import pl.andriejsoft.rssreader.entity.RssItemProjection;
import pl.andriejsoft.rssreader.entity.model.RssConfig;
import pl.andriejsoft.rssreader.enums.RssItemStatus;
import pl.andriejsoft.rssreader.enums.SourceIdType;
import pl.andriejsoft.rssreader.repository.RssItemRepository;
import pl.andriejsoft.rssreader.utils.SourceIdHasher;

@ExtendWith(MockitoExtension.class)
class RssLoaderServiceTest {

  private static final Long USER_ID = 1L;
  private static final String GROUP_UUID = "group-1";
  private static final String FEED_URL = "https://example.com/feed.xml";
  private static final int MAX_FEED_BYTES = 5_000_000;

  @Mock
  private RssItemRepository rssItemRepository;
  @Mock
  private ReadMarkerService readMarkerService;
  @Mock
  private FeedHealthService feedHealthService;
  @Mock
  private FaviconService faviconService;
  @Mock
  private HttpClient httpClient;

  private RssLoaderService service;
  private RssConfig rss;

  @BeforeEach
  void setUp() {
    service = new RssLoaderService(rssItemRepository, readMarkerService, feedHealthService,
        new EncodingService(), faviconService, httpClient, new ObjectMapper());
    rss = RssConfig.builder()
        .uuid("rss-1")
        .name("Example")
        .url(FEED_URL)
        .icon("https://example.com/favicon.ico")
        .build();
  }

  @Test
  void loadRssRejectsMissingFeedConfig() {
    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, null);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("Feed URL is empty");
    verifyNoInteractions(httpClient);
  }

  @Test
  void loadRssRejectsBlankUrl() {
    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID,
        RssConfig.builder().uuid("rss-1").url("   ").build());

    assertThat(result.isOk()).isFalse();
    verifyNoInteractions(httpClient);
  }

  @Test
  void conditionalGetSendsValidators() throws Exception {
    rss.setEtag("\"etag-1\"");
    rss.setLastModified("Mon, 02 Jan 2006 15:04:05 GMT");
    stubResponse(304, new byte[0], null, null, null);

    service.loadRss(USER_ID, GROUP_UUID, rss);

    ArgumentCaptor<HttpRequest> captor = ArgumentCaptor.forClass(HttpRequest.class);
    verify(httpClient).send(captor.capture(), any(HttpResponse.BodyHandler.class));
    HttpRequest request = captor.getValue();
    assertThat(request.headers().firstValue("If-None-Match")).contains("\"etag-1\"");
    assertThat(request.headers().firstValue("If-Modified-Since")).contains("Mon, 02 Jan 2006 15:04:05 GMT");
  }

  @Test
  void conditionalGetReturnsNotModifiedWithoutTouchingRepository() throws Exception {
    rss.setEtag("\"etag-1\"");
    rss.setLastModified("old-date");
    LocalDateTime previousFetch = LocalDateTime.now().minusDays(1);
    rss.setLastFetchedAt(previousFetch);
    stubResponse(304, new byte[0], null, null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isTrue();
    assertThat(result.isNotModified()).isTrue();
    assertThat(result.getSeen()).isZero();
    verifyNoInteractions(rssItemRepository);
    verify(feedHealthService).recordSuccess(USER_ID, "rss-1", "\"etag-1\"", "old-date", previousFetch);
  }

  @Test
  void httpErrorIsRecordedAsFailure() throws Exception {
    stubResponse(503, "<html/>".getBytes(StandardCharsets.UTF_8), "text/html", null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("HTTP 503");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", "HTTP_ERROR", "HTTP 503");
    verifyNoInteractions(rssItemRepository);
  }

  @Test
  void savesNewItemsFromRssFeed() throws Exception {
    stubXml(200, rssXml(
        itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "desc 1"),
        itemXml("Second", "https://example.com/2", "guid-2", "Tue, 03 Jan 2006 15:04:05 GMT", "desc 2")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isTrue();
    assertThat(result.getAdded()).isEqualTo(2);
    assertThat(result.getSeen()).isEqualTo(2);
    assertThat(result.getSkipped()).isZero();
    verify(rssItemRepository, times(2)).save(any(RssItem.class));
  }

  @Test
  void mapsGuidAndLinkToSourceIdType() throws Exception {
    stubXml(200, rssXml(
        itemXml("With guid", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d1"),
        itemXmlWithoutGuid("Without guid", "https://example.com/2", "Tue, 03 Jan 2006 15:04:05 GMT", "d2")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    List<RssItem> saved = captureSaved();
    RssItem guidItem = saved.stream()
        .filter(i -> SourceIdHasher.hash("guid-1").equals(i.getSourceId())).findFirst().orElseThrow();
    RssItem linkItem = saved.stream()
        .filter(i -> SourceIdHasher.hash("https://example.com/2").equals(i.getSourceId())).findFirst().orElseThrow();

    assertThat(guidItem.getSourceIdType()).isEqualTo(SourceIdType.GUID);
    assertThat(linkItem.getSourceIdType()).isEqualTo(SourceIdType.LINK);
    assertThat(guidItem.getGroupUuid()).isEqualTo(GROUP_UUID);
    assertThat(guidItem.getUserId()).isEqualTo(USER_ID);
    assertThat(guidItem.getFeedName()).isEqualTo("Example");
    assertThat(guidItem.getFetchedAt()).isNotNull();
  }

  @Test
  void skipsItemsWithoutAnyIdentifier() throws Exception {
    stubXml(200, rssXml(itemXml("Orphan", "", "", "Mon, 02 Jan 2006 15:04:05 GMT", "no ids")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSeen()).isZero();
    assertThat(result.getAdded()).isZero();
    verifyNoInteractions(rssItemRepository);
  }

  @Test
  void skipsAlreadyStoredItemBySourceId() throws Exception {
    when(rssItemRepository.findByUserIdAndRssUuidAndSourceId(USER_ID, "rss-1",
        SourceIdHasher.hash("guid-1")))
        .thenReturn(Optional.of(RssItem.builder().id(7L).build()));
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSkipped()).isEqualTo(1);
    assertThat(result.getAdded()).isZero();
    verify(rssItemRepository, never()).save(any());
  }

  @Test
  void skipsAlreadyStoredItemWhenLinkIsTheIdentifier() throws Exception {
    // Без <guid> идентификатором записи становится сама ссылка (SourceIdType.LINK),
    // поэтому и дедупликация идёт по sourceId — отдельной проверки по link больше нет.
    when(rssItemRepository.findByUserIdAndRssUuidAndSourceId(USER_ID, "rss-1",
        SourceIdHasher.hash("https://example.com/1")))
        .thenReturn(Optional.of(RssItem.builder().id(7L).build()));
    stubXml(200, rssXml(itemXmlWithoutGuid("First", "https://example.com/1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSkipped()).isEqualTo(1);
    verify(rssItemRepository, never()).save(any());
  }

  @Test
  void keepsDistinctGuidItemsSharingOneLink() throws Exception {
    // DEF-19: форумный тред — у всех записей свой <guid>, но один <link>. Проверка по
    // ссылке съедала все записи, кроме первой.
    String link = "https://example.com/thread";
    stubXml(200, rssXml(
        itemXml("First", link, "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d1"),
        itemXml("Second", link, "guid-2", "Tue, 03 Jan 2006 15:04:05 GMT", "d2"),
        itemXml("Third", link, "guid-3", "Wed, 04 Jan 2006 15:04:05 GMT", "d3")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSeen()).isEqualTo(3);
    assertThat(result.getAdded()).isEqualTo(3);
    assertThat(result.getSkipped()).isZero();
    assertThat(captureSaved()).extracting(RssItem::getSourceId)
        .containsExactly(SourceIdHasher.hash("guid-3"), SourceIdHasher.hash("guid-2"),
            SourceIdHasher.hash("guid-1"));
  }

  @Test
  void skipsItemsTheUserAlreadyRead() throws Exception {
    when(readMarkerService.isRead(USER_ID, SourceIdHasher.hash("guid-1"))).thenReturn(true);
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSkipped()).isEqualTo(1);
    verify(rssItemRepository, never()).save(any());
    verify(rssItemRepository, never()).findByUserIdAndRssUuidAndSourceId(any(), anyString(), anyString());
  }

  @Test
  void respectsPerFeedItemCap() throws Exception {
    when(rssItemRepository.countByUserIdAndRssUuid(USER_ID, "rss-1")).thenReturn(250L);
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSkipped()).isEqualTo(1);
    verify(rssItemRepository, never()).save(any());
  }

  @Test
  void respectsTotalItemCap() throws Exception {
    when(rssItemRepository.countByUserId(USER_ID)).thenReturn(2000L);
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getSkipped()).isEqualTo(1);
    verify(rssItemRepository, never()).save(any());
  }

  @Test
  void truncatesOverlongDescriptions() throws Exception {
    stubXml(200, rssXml(itemXml("Long", "https://example.com/1", "guid-1",
        "Mon, 02 Jan 2006 15:04:05 GMT", "x".repeat(9000))));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(captureSaved().getFirst().getItemPayload().getDescription()).hasSize(8000);
  }

  @Test
  void replacesBracesInDescriptions() throws Exception {
    stubXml(200, rssXml(itemXml("Braces", "https://example.com/1", "guid-1",
        "Mon, 02 Jan 2006 15:04:05 GMT", "a{b}c")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(captureSaved().getFirst().getItemPayload().getDescription()).isEqualTo("a[b]c");
  }

  @Test
  void parsesJsonFeed() throws Exception {
    String json = """
        {"version":"https://jsonfeed.org/version/1","title":"JSON feed","items":[
          {"id":"json-1","url":"https://example.com/j1","title":"J1",
           "content_text":"hello","date_published":"2024-01-02T15:04:05Z"}
        ]}""";
    stubResponse(200, json.getBytes(StandardCharsets.UTF_8), "application/feed+json", null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.getAdded()).isEqualTo(1);
    RssItem saved = captureSaved().getFirst();
    assertThat(saved.getSourceId()).isEqualTo(SourceIdHasher.hash("json-1"));
    assertThat(saved.getSourceIdType()).isEqualTo(SourceIdType.JSON_ID);
    assertThat(saved.getTitle()).isEqualTo("J1");
    assertThat(saved.getItemPayload().getDescription()).isEqualTo("hello");
    // DEF-62: дата из ленты приводится к зоне сервера, а не сохраняется своим wall-clock.
    assertThat(saved.getPubDate()).isEqualTo(inServerZone("2024-01-02T15:04:05Z"));
  }

  @Test
  void pubDateOfFreshGmtItemIsNotOlderThanTheServerClock() throws Exception {
    // DEF-62: `toLocalDateTime()` без смены зоны сохранял wall-clock ленты. При зоне
    // сервера UTC+1 запись, опубликованная «только что» (pubDate в GMT), лежала в БД
    // часовой давности — и джоба чистки с cleanMinutes=60 срезала её как просроченную.
    String gmtNow = java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME
        .format(ZonedDateTime.now(ZoneOffset.UTC));
    stubXml(200, rssXml(itemXml("Fresh", "https://example.com/1", "guid-1", gmtNow, "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    LocalDateTime saved = captureSaved().getFirst().getPubDate();
    assertThat(Duration.between(saved, LocalDateTime.now()).abs().toMinutes()).isLessThan(5);
  }

  @Test
  void sameInstantInDifferentOffsetsIsStoredAsOneLocalDateTime() throws Exception {
    // Одна и та же секунда, записанная в GMT и в +0500. До правки в БД ложились два
    // разных wall-clock — на 5 часов друг от друга (A3 харнеса def62-pubdate-tz.js).
    stubXml(200, rssXml(
        itemXml("Gmt", "https://example.com/g", "guid-gmt", "Mon, 02 Jan 2006 15:04:05 GMT", "d"),
        itemXml("Offset", "https://example.com/o", "guid-off", "Mon, 02 Jan 2006 20:04:05 +0500", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    List<RssItem> saved = captureSaved();
    assertThat(saved).hasSize(2);
    LocalDateTime expected = inServerZone("2006-01-02T15:04:05Z");
    assertThat(saved).allSatisfy(item -> assertThat(item.getPubDate()).isEqualTo(expected));
  }

  @Test
  void updatedDateIsUsedAsFallbackAndConvertedToServerZone() throws Exception {
    // У Atom-записи нет <pubDate>, планировщик возраста опирается на <updated> —
    // и этот путь обязан приводиться к зоне сервера так же.
    String atom = """
        <?xml version="1.0" encoding="utf-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>Atom feed</title><link href="https://example.com"/>
          <updated>2006-01-02T15:04:05Z</updated>
          <entry>
            <title>A1</title><link href="https://example.com/a1"/>
            <id>atom-1</id><updated>2006-01-02T20:04:05+05:00</updated>
            <summary>summary</summary>
          </entry>
        </feed>""";
    stubXml(200, atom);

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(captureSaved().getFirst().getPubDate()).isEqualTo(inServerZone("2006-01-02T15:04:05Z"));
  }

  @Test
  void jsonFeedDateWithOffsetIsConvertedToServerZone() throws Exception {
    String json = """
        {"version":"https://jsonfeed.org/version/1","title":"JSON feed","items":[
          {"id":"json-2","url":"https://example.com/j2","title":"J2",
           "date_published":"2024-01-02T15:04:05+05:00"}
        ]}""";
    stubResponse(200, json.getBytes(StandardCharsets.UTF_8), "application/feed+json", null, null);

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(captureSaved().getFirst().getPubDate()).isEqualTo(inServerZone("2024-01-02T10:04:05Z"));
  }

  /** Момент из ISO-строки в wall-clock зоны сервера — та же шкала, что у `LocalDateTime.now()`. */
  private static LocalDateTime inServerZone(String instant) {
    return LocalDateTime.ofInstant(Instant.parse(instant), ZoneId.systemDefault());
  }

  @Test
  void jsonFeedWithoutItemsIsRecordedAsEmptyFeed() throws Exception {
    stubResponse(200, "{\"title\":\"no items\"}".getBytes(StandardCharsets.UTF_8), "application/json", null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("Feed contains no items");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.EMPTY_FEED, result.getError());
    verifyNoInteractions(rssItemRepository);
  }

  @Test
  void blankBodyIsRecordedAsEmptyResponse() throws Exception {
    stubXml(200, "");

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("Feed returned an empty response");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.EMPTY_FEED, result.getError());
    verifyNoInteractions(rssItemRepository);
  }

  /**
   * DEF-15: обрезанный XML. rss-reader проглатывает {@code XMLStreamException} и отдаёт
   * пустой поток, поэтому раньше этот случай доходил до UI как успешная загрузка
   * ({@code ok:true, seen:0}) и фид выглядел здоровым.
   */
  @Test
  void truncatedXmlIsRecordedAsParseError() throws Exception {
    String truncated = rssXml(
        itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d"));
    truncated = truncated.substring(0, truncated.indexOf("<pubDate>"));
    stubXml(200, truncated);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).startsWith("Feed could not be parsed");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.PARSE_ERROR, result.getError());
    verifyNoInteractions(rssItemRepository);
  }

  @Test
  void validFeedWithoutItemsIsRecordedAsEmptyFeed() throws Exception {
    stubXml(200, rssXml());

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("Feed contains no items");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.EMPTY_FEED, result.getError());
  }

  @Test
  void htmlPageInsteadOfFeedIsRecordedAsParseError() throws Exception {
    stubResponse(200, "<!DOCTYPE html><html><body><p>News</p></body></html>".getBytes(StandardCharsets.UTF_8),
        "text/html", null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).contains("not an RSS/Atom document (root element <html>)");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.PARSE_ERROR, result.getError());
  }

  /**
   * Пустой фид не должен выглядеть как успех ни в одном из его признаков: ни
   * {@code lastOkAt}, ни иконка, ни счётчик прочитанного.
   */
  @Test
  void emptyFeedDoesNotRecordSuccess() throws Exception {
    rss.setIcon(null);
    stubXml(200, rssXml());

    service.loadRss(USER_ID, GROUP_UUID, rss);

    verify(feedHealthService, never()).recordSuccess(any(), anyString(), any(), any(), any());
    verify(feedHealthService, never()).updateIcon(any(), anyString(), anyString());
    verifyNoInteractions(faviconService, rssItemRepository);
  }

  @Test
  void rejectsOversizedFeed() throws Exception {
    stubResponse(200, new byte[MAX_FEED_BYTES + 1], "application/xml", null, null);

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isEqualTo("Feed is too large");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", "FETCH_ERROR", "Feed is too large");
  }

  @Test
  void recordsFetchErrorOnTransportFailure() throws Exception {
    when(httpClient.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
        .thenThrow(new IOException("connection reset"));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).contains("connection reset");
    verify(feedHealthService).recordFailure(eq(USER_ID), eq("rss-1"), eq(FeedFailure.NETWORK_ERROR),
        eq(result.getError()));
  }

  @Test
  void transportFailureWithoutAnyMessageStillReachesTheUi() throws Exception {
    // DEF-16: на отказанном порту HttpClient кидает цепочку, у всех звеньев которой
    // getMessage() == null. Раньше в DTO и в lastErrorMessage уходила пустота.
    ConnectException failure = new ConnectException();
    ConnectException middle = new ConnectException();
    middle.initCause(new java.nio.channels.ClosedChannelException());
    failure.initCause(middle);
    when(httpClient.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
        .thenThrow(new RuntimeException(failure));

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isFalse();
    assertThat(result.getError()).isNotBlank();
    assertThat(result.getError()).contains("Could not connect to example.com");
    verify(feedHealthService).recordFailure(USER_ID, "rss-1", FeedFailure.CONNECT_ERROR,
        result.getError());
  }

  @Test
  void storesValidatorsFromResponseOnSuccess() throws Exception {
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")),
        "\"etag-2\"", "Tue, 03 Jan 2006 15:04:05 GMT");

    RssLoadResult result = service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(result.isOk()).isTrue();
    ArgumentCaptor<LocalDateTime> fetchedAt = ArgumentCaptor.forClass(LocalDateTime.class);
    verify(feedHealthService).recordSuccess(eq(USER_ID), eq("rss-1"), eq("\"etag-2\""),
        eq("Tue, 03 Jan 2006 15:04:05 GMT"), fetchedAt.capture());
    assertThat(rss.getLastFetchedAt()).isEqualTo(fetchedAt.getValue());
  }

  @Test
  void fetchesIconOnlyWhenFeedHasNone() throws Exception {
    rss.setIcon(null);
    when(faviconService.fetchIcon(FEED_URL)).thenReturn("https://example.com/favicon.ico");
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    verify(feedHealthService).updateIcon(USER_ID, "rss-1", "https://example.com/favicon.ico");
    assertThat(rss.getIcon()).isEqualTo("https://example.com/favicon.ico");
  }

  @Test
  void keepsExistingIcon() throws Exception {
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    verifyNoInteractions(faviconService);
  }

  @Test
  void refetchesIconWhenStoredIconIsLegacyBroken() throws Exception {
    // DEF-80: до DEF-44 fallbackIcon строил адрес без порта (scheme://host/favicon.ico).
    // Фиды, проглоченные тем кодом, хранят такую иконку в конфиге, а загрузчик перепрашивает
    // только пустую — битый адрес сам не лечится.
    rss.setUrl("http://localhost:8081/feed.xml");
    rss.setIcon("http://localhost/favicon.ico");
    lenient().when(faviconService.fetchIcon("http://localhost:8081/feed.xml"))
        .thenReturn("http://localhost:8081/favicon.ico");
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(rss.getIcon()).isEqualTo("http://localhost:8081/favicon.ico");
    verify(feedHealthService).updateIcon(USER_ID, "rss-1", "http://localhost:8081/favicon.ico");
  }

  @Test
  void keepsIconWhenFeedHasNonDefaultPortButIconIsNotLegacy() throws Exception {
    // Иконка с портом (корректная) или объявленная сайтом — не устаревший фолбэк, не трогаем.
    rss.setUrl("http://localhost:8081/feed.xml");
    rss.setIcon("http://localhost:8081/favicon.ico");
    stubXml(200, rssXml(itemXml("First", "https://example.com/1", "guid-1", "Mon, 02 Jan 2006 15:04:05 GMT", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    verifyNoInteractions(faviconService);
    assertThat(rss.getIcon()).isEqualTo("http://localhost:8081/favicon.ico");
  }

  @Test
  void storesNewestItemFirst() throws Exception {
    stubXml(200, rssXml(
        itemXml("Older", "https://example.com/1", "guid-old", "Mon, 02 Jan 2006 15:04:05 GMT", "d"),
        itemXml("Newer", "https://example.com/2", "guid-new", "Fri, 06 Jan 2006 15:04:05 GMT", "d")));

    service.loadRss(USER_ID, GROUP_UUID, rss);

    assertThat(captureSaved().getFirst().getSourceId()).isEqualTo(SourceIdHasher.hash("guid-new"));
  }

  @Test
  void delegatesExpiredItemCleanup() {
    LocalDateTime cutoff = LocalDateTime.now().minusDays(3);

    service.setReadStatusForExpiredItems(USER_ID, cutoff);
    service.deleteForExpiredItems(USER_ID, cutoff);

    verify(rssItemRepository).setStatusByUserIdAndStatusAndPubDate(USER_ID, cutoff);
    verify(rssItemRepository).deleteByUserIdAndStatusAndPubDate(USER_ID, cutoff);
  }

  @Test
  void marksExpiredItemsReadBeforeDeletingThem() {
    // DEF-64: после удаления строки память о записи держится только на read-маркере.
    // Без него saveIfNew на ближайшем refresh возвращает запись в ленту непрочитанной,
    // и цикл «удалили — добавили» повторяется каждые 15 минут.
    LocalDateTime cutoff = LocalDateTime.now().minusDays(4);
    when(rssItemRepository.findReadItemsOlderThan(USER_ID, cutoff))
        .thenReturn(List.of(projection("guid-old"), projection("guid-ancient")));

    service.deleteForExpiredItems(USER_ID, cutoff);

    InOrder inOrder = inOrder(rssItemRepository, readMarkerService);
    inOrder.verify(rssItemRepository).findReadItemsOlderThan(USER_ID, cutoff);
    inOrder.verify(readMarkerService).rememberAsRead(projectionEq("guid-old"));
    inOrder.verify(readMarkerService).rememberAsRead(projectionEq("guid-ancient"));
    inOrder.verify(rssItemRepository).deleteByUserIdAndStatusAndPubDate(USER_ID, cutoff);
  }

  @Test
  void marksFeedItemsReadBeforeDeletingThem() {
    LocalDateTime cutoff = LocalDateTime.now().minusHours(60);
    when(rssItemRepository.findFeedItemsOlderThan(USER_ID, "rss-1", cutoff))
        .thenReturn(List.of(projection("guid-90m")));

    service.deleteFeedItemsBefore(USER_ID, "rss-1", cutoff);

    InOrder inOrder = inOrder(rssItemRepository, readMarkerService);
    inOrder.verify(rssItemRepository).findFeedItemsOlderThan(USER_ID, "rss-1", cutoff);
    inOrder.verify(readMarkerService).rememberAsRead(projectionEq("guid-90m"));
    inOrder.verify(rssItemRepository).deleteByUserIdAndRssUuidAndPubDateBefore(USER_ID, "rss-1", cutoff);
  }

  @Test
  void cleanupWritesNoMarkersWhenNothingIsExpired() {
    LocalDateTime cutoff = LocalDateTime.now().minusDays(4);

    service.deleteForExpiredItems(USER_ID, cutoff);
    service.deleteFeedItemsBefore(USER_ID, "rss-1", cutoff);

    verify(readMarkerService, never()).rememberAsRead(any(RssItemProjection.class));
  }

  private static RssItemProjection projection(String sourceId) {
    return new RssItemProjection() {
      @Override
      public Long getId() {
        return 7L;
      }

      @Override
      public Long getUserId() {
        return USER_ID;
      }

      @Override
      public String getGroupUuid() {
        return GROUP_UUID;
      }

      @Override
      public String getRssUuid() {
        return "rss-1";
      }

      @Override
      public RssItemStatus getStatus() {
        return RssItemStatus.READ;
      }

      @Override
      public String getLink() {
        return "https://example.com/" + sourceId;
      }

      @Override
      public String getTitle() {
        return sourceId;
      }

      @Override
      public LocalDateTime getPubDate() {
        return LocalDateTime.now().minusDays(5);
      }

      @Override
      public String getSourceId() {
        return sourceId;
      }

      @Override
      public SourceIdType getSourceIdType() {
        return SourceIdType.GUID;
      }

      @Override
      public String getFeedName() {
        return "Example";
      }

      @Override
      public LocalDateTime getFetchedAt() {
        return LocalDateTime.now().minusDays(5);
      }
    };
  }

  private static RssItemProjection projectionEq(String sourceId) {
    return argThat((RssItemProjection item) -> sourceId.equals(item.getSourceId()));
  }

  private void stubXml(int status, String xml) throws Exception {
    stubXml(status, xml, null, null);
  }

  private void stubXml(int status, String xml, String etag, String lastModified) throws Exception {
    stubResponse(status, xml.getBytes(StandardCharsets.UTF_8), "application/rss+xml;charset=UTF-8",
        etag, lastModified);
  }

  @SuppressWarnings("unchecked")
  private void stubResponse(int status, byte[] body, String contentType, String etag, String lastModified)
      throws Exception {
    HttpResponse<byte[]> response = mock(HttpResponse.class);
    HttpHeaders headers = mock(HttpHeaders.class);
    when(headers.firstValue("ETag")).thenReturn(Optional.ofNullable(etag));
    when(headers.firstValue("Last-Modified")).thenReturn(Optional.ofNullable(lastModified));
    when(headers.firstValue("Content-Type")).thenReturn(Optional.ofNullable(contentType));
    when(response.headers()).thenReturn(headers);
    lenient().when(response.statusCode()).thenReturn(status);
    when(response.body()).thenReturn(body);
    when(httpClient.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);
  }

  private List<RssItem> captureSaved() {
    ArgumentCaptor<RssItem> captor = ArgumentCaptor.forClass(RssItem.class);
    verify(rssItemRepository, atLeastOnce()).save(captor.capture());
    return captor.getAllValues();
  }

  private static String rssXml(String... items) {
    return """
        <?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Example</title>
        <link>https://example.com</link><description>Example feed</description>
        %s
        </channel></rss>
        """.formatted(String.join("\n", items));
  }

  private static String itemXml(String title, String link, String guid, String pubDate, String description) {
    return """
        <item><title>%s</title><link>%s</link><guid isPermaLink="false">%s</guid>
        <pubDate>%s</pubDate><description>%s</description></item>
        """.formatted(title, link, guid, pubDate, description);
  }

  private static String itemXmlWithoutGuid(String title, String link, String pubDate, String description) {
    return """
        <item><title>%s</title><link>%s</link>
        <pubDate>%s</pubDate><description>%s</description></item>
        """.formatted(title, link, pubDate, description);
  }
}
