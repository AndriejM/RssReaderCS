package pl.andriejsoft.rssreader.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class FaviconServiceTest {

  @Mock
  private HttpClient httpClient;

  private FaviconService service;

  @BeforeEach
  void setUp() {
    service = new FaviconService(httpClient);
  }

  @SuppressWarnings("unchecked")
  private void respond(int status, String body) throws Exception {
    HttpResponse<String> response = mock(HttpResponse.class);
    when(response.statusCode()).thenReturn(status);
    // На 4xx/5xx тело не читается — stub нужен только успешным ответам.
    lenient().when(response.body()).thenReturn(body);
    when(httpClient.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
        .thenReturn(response);
  }

  @SuppressWarnings("unchecked")
  private void failWith(IOException error) throws Exception {
    when(httpClient.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class)))
        .thenThrow(error);
  }

  @Test
  void returnsIconLinkDeclaredByThePage() throws Exception {
    respond(200, "<html><head><link rel='icon' href='/static/app.ico'></head></html>");

    assertThat(service.fetchIcon("http://127.0.0.1:8081/feed.xml"))
        .isEqualTo("http://127.0.0.1:8081/static/app.ico");
  }

  @Test
  void fallbackKeepsNonDefaultPort() throws Exception {
    failWith(new IOException("no route"));

    assertThat(service.fetchIcon("http://localhost:8081/rss/feed.xml"))
        .isEqualTo("http://localhost:8081/favicon.ico");
  }

  @Test
  void fallbackKeepsPortOfUnreachableHost() throws Exception {
    respond(404, "not found");

    assertThat(service.fetchIcon("https://example.org:8443/feed.xml"))
        .isEqualTo("https://example.org:8443/favicon.ico");
  }

  @Test
  void fallbackDropsDefaultHttpPort() throws Exception {
    failWith(new IOException("no route"));

    assertThat(service.fetchIcon("http://example.com:80/feed.xml"))
        .isEqualTo("http://example.com/favicon.ico");
  }

  @Test
  void fallbackDropsDefaultHttpsPort() throws Exception {
    failWith(new IOException("no route"));

    assertThat(service.fetchIcon("https://example.com:443/feed.xml"))
        .isEqualTo("https://example.com/favicon.ico");
  }

  @Test
  void fallbackKeepsUrlWithoutPortUnchanged() throws Exception {
    failWith(new IOException("no route"));

    assertThat(service.fetchIcon("https://example.com/feed.xml"))
        .isEqualTo("https://example.com/favicon.ico");
  }

  @Test
  void fallbackKeepsIpv6HostBrackets() throws Exception {
    failWith(new IOException("no route"));

    assertThat(service.fetchIcon("http://[::1]:8082/feed.xml"))
        .isEqualTo("http://[::1]:8082/favicon.ico");
  }

  @Test
  void returnsNullWhenUrlHasNoHost() throws Exception {
    assertThat(service.fetchIcon("file:///tmp/feed.xml")).isNull();
  }

  @Test
  void returnsNullForBlankUrl() {
    assertThat(service.fetchIcon(null)).isNull();
    assertThat(service.fetchIcon("  ")).isNull();
  }
}
