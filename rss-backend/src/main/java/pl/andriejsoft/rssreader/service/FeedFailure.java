package pl.andriejsoft.rssreader.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import java.io.IOException;
import java.net.ConnectException;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpTimeoutException;
import java.nio.channels.UnresolvedAddressException;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.SSLException;
import org.springframework.util.StringUtils;
import org.xml.sax.SAXException;

/**
 * DEF-16: текст ошибки загрузки фида должен доходить до UI.
 *
 * {@code HttpClient} на сетевых сбоях бросает цепочку исключений с {@code getMessage() == null}
 * (проверено на JDK 25: {@code ConnectException -> ConnectException -> ClosedChannelException}
 * для отказанного порта и {@code ... -> UnresolvedAddressException} для несуществующего хоста),
 * поэтому {@code e.getMessage()} давал {@code null}: в {@code lastErrorMessage} и в DTO refresh
 * попадала пустота, и UI показывал общую заглушку.
 *
 * Класс превращает {@link Throwable} в пару (стабильный код, человекочитаемое сообщение),
 * которая не бывает пустой и различает причины.
 */
public record FeedFailure(String code, String message) {

  public static final String INVALID_URL = "INVALID_URL";
  public static final String DNS_ERROR = "DNS_ERROR";
  public static final String CONNECT_ERROR = "CONNECT_ERROR";
  public static final String TIMEOUT = "TIMEOUT";
  public static final String TLS_ERROR = "TLS_ERROR";
  public static final String NETWORK_ERROR = "NETWORK_ERROR";
  public static final String PARSE_ERROR = "PARSE_ERROR";
  public static final String EMPTY_FEED = "EMPTY_FEED";
  public static final String HTTP_ERROR = "HTTP_ERROR";
  public static final String FETCH_ERROR = "FETCH_ERROR";
  public static final String INVALID_SCHEDULE = "INVALID_SCHEDULE";

  public static FeedFailure httpError(int status) {
    return new FeedFailure(HTTP_ERROR, "HTTP " + status);
  }

  /**
   * DEF-63: cron, который планировщик отвергает, а рабочего интервала нет —
   * задача обновления не ставится вообще. Вызывается только для непустого cron:
   * пустой cron без интервала — это режим «только вручную», а не ошибка.
   */
  public static FeedFailure invalidSchedule(String cron) {
    return new FeedFailure(INVALID_SCHEDULE, "Feed is not scheduled: refresh cron '" + cron.trim()
        + "' is not valid (Spring expects 6 fields), so it never refreshes automatically");
  }

  /**
   * DEF-15: загрузка прошла (2xx, документ разобран), но ни одной записи в нём нет.
   * Успехом это быть не может: фид либо сломан, либо пуст, и в обоих случаях
   * пользователю об этом надо сказать.
   */
  public static FeedFailure emptyFeed() {
    return new FeedFailure(EMPTY_FEED, "Feed contains no items");
  }

  /** DEF-15: сервер ответил 2xx, но тело ответа пустое. */
  public static FeedFailure emptyResponse() {
    return new FeedFailure(EMPTY_FEED, "Feed returned an empty response");
  }

  /**
   * DEF-15: документ не является разбором — причина из {@code XmlFeedProbe}.
   *
   * Обычного пути «исключение → {@link #of}» для этого случая нет: rss-reader пишет
   * {@code XMLStreamException} в свой лог и заканчивает поток записей, поэтому обрезанный
   * XML приходит в приложение как пустой список.
   */
  public static FeedFailure parseError(String detail) {
    return describe(PARSE_ERROR, "Feed could not be parsed", detail);
  }

  public static FeedFailure of(Throwable error, String feedUrl) {
    String host = host(feedUrl);
    String detail = detail(error);
    List<Throwable> chain = chain(error);

    // Порядок важен: HttpClient оборачивает настоящую причину в ConnectException, поэтому
    // DNS и таймаут ищем по всей цепочке, а не звено за звеном.
    if (any(chain, UnresolvedAddressException.class, UnknownHostException.class)) {
      return describe(DNS_ERROR, "DNS lookup failed for " + host, detail);
    }
    if (any(chain, HttpTimeoutException.class, java.net.SocketTimeoutException.class)) {
      return describe(TIMEOUT, "Request to " + host + " timed out", detail);
    }
    if (any(chain, SSLException.class)) {
      return describe(TLS_ERROR, "TLS handshake failed for " + host, detail);
    }
    if (any(chain, SAXException.class, JsonProcessingException.class)) {
      return describe(PARSE_ERROR, "Feed could not be parsed", detail);
    }
    if (any(chain, ConnectException.class)) {
      return describe(CONNECT_ERROR, "Could not connect to " + host, detail);
    }
    if (any(chain, IllegalArgumentException.class)) {
      return describe(INVALID_URL, "Feed URL is not valid: " + feedUrl, detail);
    }
    if (any(chain, IOException.class)) {
      return describe(NETWORK_ERROR, "Network error while loading " + host, detail);
    }
    return describe(FETCH_ERROR, firstMessage(error), detail);
  }

  private static List<Throwable> chain(Throwable error) {
    List<Throwable> chain = new ArrayList<>();
    for (Throwable cause = error; cause != null; cause = cause.getCause()) {
      chain.add(cause);
    }
    return chain;
  }

  private static boolean any(List<Throwable> chain, Class<?>... types) {
    for (Throwable cause : chain) {
      for (Class<?> type : types) {
        if (type.isInstance(cause)) {
          return true;
        }
      }
    }
    return false;
  }

  /** Сообщение цепочки без дублирования одного и того же текста. */
  private static FeedFailure describe(String code, String reason, String detail) {
    if (!StringUtils.hasText(detail) || detail.equalsIgnoreCase(reason)) {
      return new FeedFailure(code, reason);
    }
    return new FeedFailure(code, reason + " (" + detail + ")");
  }

  /** Первое непустое сообщение в цепочке причин — то, что раньше и было всей диагностикой. */
  private static String firstMessage(Throwable error) {
    for (Throwable cause = error; cause != null; cause = cause.getCause()) {
      if (StringUtils.hasText(cause.getMessage())) {
        return cause.getMessage();
      }
    }
    return error.getClass().getSimpleName();
  }

  /** Сообщения цепочки, начиная с корневой причины: там обычно и есть настоящая причина. */
  private static String detail(Throwable error) {
    List<String> messages = new ArrayList<>();
    for (Throwable cause = error; cause != null; cause = cause.getCause()) {
      if (StringUtils.hasText(cause.getMessage())) {
        String message = cause.getMessage().trim();
        if (!messages.contains(message)) {
          messages.add(message);
        }
      }
    }
    if (messages.isEmpty()) {
      return "";
    }
    java.util.Collections.reverse(messages);
    return String.join("; ", messages);
  }

  private static String host(String feedUrl) {
    if (!StringUtils.hasText(feedUrl)) {
      return "unknown host";
    }
    try {
      URI uri = URI.create(feedUrl.trim());
      String host = uri.getHost();
      if (!StringUtils.hasText(host)) {
        return feedUrl;
      }
      return uri.getPort() > 0 ? host + ":" + uri.getPort() : host;
    } catch (IllegalArgumentException e) {
      return feedUrl;
    }
  }
}
