package pl.andriejsoft.rssreader.service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

@Service
@RequiredArgsConstructor
@Slf4j
public class FaviconService {

  private static final Duration TIMEOUT = Duration.ofSeconds(8);
  private static final String USER_AGENT = "RssReader/2.0";

  private final HttpClient httpClient;

  public String fetchIcon(String feedUrl) {
    if (!StringUtils.hasText(feedUrl)) {
      return null;
    }
    try {
      HttpRequest request = HttpRequest.newBuilder(URI.create(feedUrl))
          .timeout(TIMEOUT)
          .header("User-Agent", USER_AGENT)
          .header("Accept", "text/html,application/xhtml+xml")
          .GET()
          .build();
      HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
      if (response.statusCode() >= 400) {
        return fallbackIcon(feedUrl);
      }
      Document document = Jsoup.parse(response.body(), feedUrl);
      List<Element> icons = document.select("link[rel~=icon], link[rel=shortcut icon], link[rel=mask-icon]");
      for (Element icon : icons) {
        String href = icon.attr("abs:href");
        if (StringUtils.hasText(href)) {
          return href;
        }
      }
      return fallbackIcon(feedUrl);
    } catch (Exception e) {
      log.debug("Favicon lookup failed for {}", feedUrl, e);
      return fallbackIcon(feedUrl);
    }
  }

  /**
   * Иконка по умолчанию — {@code /favicon.ico} на том же хосте, что и лента. Порт
   * сохраняется: лента на {@code http://localhost:8081/rss} живёт не на {@code :80},
   * и адрес без порта фронт грузит как картинку, которая не отвечает (DEF-44).
   * Порт схемы по умолчанию (80/443) не дописывается — он не меняет адрес.
   */
  private String fallbackIcon(String feedUrl) {
    try {
      URI uri = URI.create(feedUrl);
      String scheme = uri.getScheme();
      if (scheme == null || uri.getHost() == null) {
        return null;
      }
      StringBuilder icon = new StringBuilder(scheme).append("://").append(uri.getHost());
      int port = uri.getPort();
      if (port != -1 && port != defaultPort(scheme)) {
        icon.append(':').append(port);
      }
      return icon.append("/favicon.ico").toString();
    } catch (Exception e) {
      return null;
    }
  }

  /**
   * DEF-80: до DEF-44 {@link #fallbackIcon} строил адрес без порта
   * ({@code scheme://host/favicon.ico}). Фиды, проглоченные тем кодом, хранят такую
   * иконку в конфиге, а {@link RssLoaderService} перепрашивает только пустую — битый
   * адрес сам не лечится. Иконка считается устаревшей, только если она в точности равна
   * старому фолбэку И у URL ленты нестандартный порт: иначе старый и новый фолбэк
   * совпадают, и чинить нечего (иначе перепрашивали бы корректную иконку на каждом
   * refresh). Метод чистый и статический — формат старого фолбэка заморожен и живёт
   * здесь же, рядом с {@link #fallbackIcon}.
   */
  public static boolean isStaleFallbackIcon(String feedUrl, String icon) {
    if (!StringUtils.hasText(feedUrl) || !StringUtils.hasText(icon)) {
      return false;
    }
    try {
      URI uri = URI.create(feedUrl);
      String scheme = uri.getScheme();
      if (scheme == null || uri.getHost() == null) {
        return false;
      }
      int port = uri.getPort();
      if (port == -1 || port == defaultPort(scheme)) {
        return false;
      }
      return (scheme + "://" + uri.getHost() + "/favicon.ico").equals(icon);
    } catch (Exception e) {
      return false;
    }
  }

  private static int defaultPort(String scheme) {
    if ("http".equalsIgnoreCase(scheme)) {
      return 80;
    }
    if ("https".equalsIgnoreCase(scheme)) {
      return 443;
    }
    return -1;
  }
}
