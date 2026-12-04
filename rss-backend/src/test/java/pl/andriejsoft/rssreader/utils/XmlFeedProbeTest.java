package pl.andriejsoft.rssreader.utils;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.io.ByteArrayInputStream;
import java.time.Duration;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import org.junit.jupiter.api.Test;

/**
 * DEF-15: проба обязана различать «битый XML» и «исправный, но пустой» фид — rss-reader
 * оба случая отдаёт пустым потоком записей, и без пробы приложение не могло сказать
 * пользователю, что с фидом не так.
 */
class XmlFeedProbeTest {

  private static Optional<String> probe(String xml) {
    InputStream stream = new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8));
    return XmlFeedProbe.firstProblem(stream);
  }

  @Test
  void truncatedDocumentIsAProblem() {
    Optional<String> problem = probe("""
        <?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Example</title>
        <item><title>First</title><link>https://example.com/1</li""");

    assertThat(problem).isPresent();
    assertThat(problem.get()).contains("must be terminated");
  }

  @Test
  void mismatchedTagsAreAProblem() {
    assertThat(probe("<rss><channel><title>Example</title></wrong></rss>")).isPresent();
  }

  @Test
  void textInsteadOfXmlIsAProblem() {
    Optional<String> problem = probe("404 Not Found");

    assertThat(problem).isPresent();
    assertThat(problem.get()).contains("prolog");
  }

  @Test
  void emptyBodyIsAProblem() {
    assertThat(probe("")).isPresent();
  }

  @Test
  void validRssWithoutItemsIsNotAProblem() {
    // Это уже другой диагноз — EMPTY_FEED, а не ошибка разбора.
    assertThat(probe("""
        <?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>Example</title>
        <link>https://example.com</link><description>Empty</description></channel></rss>"""))
        .isEmpty();
  }

  @Test
  void validAtomDocumentIsNotAProblem() {
    assertThat(probe("<feed xmlns=\"http://www.w3.org/2005/Atom\"><title>Example</title></feed>")).isEmpty();
  }

  @Test
  void rdfRootIsRecognisedAsFeed() {
    assertThat(probe("<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">"
        + "<channel rdf:about=\"https://example.com\"/></rdf:RDF>")).isEmpty();
  }

  @Test
  void htmlPageNamesItsRootElement() {
    // Частый случай «фид сломан»: URL отдаёт страницу сайта, а она well-formed как XML.
    Optional<String> problem = probe("<!DOCTYPE html><html><body><p>News</p></body></html>");

    assertThat(problem).isPresent();
    assertThat(problem.get()).isEqualTo("not an RSS/Atom document (root element <html>)");
  }

  /**
   * Регресс-защита от зависания: `hasNext()` остаётся `true`, пока поток не дочитан, поэтому
   * `next()` обязан вызываться безусловно. Первый вариант пробы пропускал его после первого
   * элемента — проба крутилась вхолостую и вешала прогон тестов на HTML-ответе.
   */
  @Test
  void probeTerminatesInsteadOfSpinning() {
    StringBuilder many = new StringBuilder("<rss><channel>");
    for (int i = 0; i < 500; i++) {
      many.append("<item><title>").append(i).append("</title></item>");
    }
    many.append("</channel></rss>");

    assertTimeoutPreemptively(Duration.ofSeconds(10), () -> probe(many.toString()));
  }

  @Test
  void messageIsSingleLine() {
    // StAX пишет многострочное «ParseError at [row,col]… Message: …», а сообщение
    // уходит в lastErrorMessage и показывается в тултипе одной строкой.
    Optional<String> problem = probe("<rss><channel><title>a</title>");

    assertThat(problem.get()).doesNotContain("\n").doesNotContain("\r");
  }
}
