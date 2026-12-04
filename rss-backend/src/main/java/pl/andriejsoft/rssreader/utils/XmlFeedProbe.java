package pl.andriejsoft.rssreader.utils;

import java.io.InputStream;
import java.util.Optional;
import java.util.Set;
import javax.xml.stream.XMLInputFactory;
import javax.xml.stream.XMLStreamConstants;
import javax.xml.stream.XMLStreamException;
import javax.xml.stream.XMLStreamReader;

/**
 * DEF-15: различает «битый XML» и «исправный, но пустой» фид.
 *
 * rss-reader 3.12.0 не отдаёт ошибку разбора наружу:
 * {@code AbstractRssReader.RssItemIterator.next()} перехватывает {@code XMLStreamException},
 * пишет её в свой лог и бросает {@code NoSuchElementException}, то есть поток записей
 * просто заканчивается. Обрезанный на середине XML, HTML-страница вместо ленты и пустой
 * {@code <channel>} выглядят для вызывающего кода одинаково — как пустой список.
 *
 * Проверка дешёвая (StAX из JDK, потоково, без DOM) и вызывается только тогда, когда
 * записей не нашлось, — на исправном фиде она не выполняется вовсе.
 */
public final class XmlFeedProbe {

  /** Корни документов, которые вообще могут содержать записи ленты. */
  private static final Set<String> FEED_ROOTS = Set.of("rss", "RDF", "feed");

  private XmlFeedProbe() {
  }

  /**
   * @return текст первой найденной проблемы или {@link Optional#empty()}, если это
   *     корректный XML-документ с корнем ленты
   */
  public static Optional<String> firstProblem(InputStream inputStream) {
    XMLStreamReader reader = null;
    try {
      XMLInputFactory factory = XMLInputFactory.newInstance();
      // Те же ограничения, что ставит rss-reader (XMLInputFactorySecurity): внешние
      // сущности не читаем — проба вызывается на данных из чужого ответа.
      factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
      factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
      reader = factory.createXMLStreamReader(inputStream);

      String root = null;
      while (reader.hasNext()) {
        // next() вызывается безусловно: иначе после первого элемента поток не читается
        // дальше, hasNext() остаётся true, и проба крутится вхолостую.
        int event = reader.next();
        if (root == null && event == XMLStreamConstants.START_ELEMENT) {
          root = reader.getLocalName();
        }
      }
      if (root == null) {
        return Optional.of("document has no elements");
      }
      if (!FEED_ROOTS.contains(root)) {
        return Optional.of("not an RSS/Atom document (root element <" + root + ">)");
      }
      return Optional.empty();
    } catch (XMLStreamException e) {
      return Optional.of(message(e));
    } finally {
      close(reader);
    }
  }

  /** Сообщение StAX — многострочное («ParseError at [row,col]… Message: …»), сворачиваем в одну строку. */
  private static String message(XMLStreamException e) {
    String text = e.getMessage();
    if (text == null || text.isBlank()) {
      return e.getClass().getSimpleName();
    }
    String flat = text.replaceAll("\\s+", " ").trim();
    int marker = flat.indexOf("Message:");
    return marker >= 0 ? flat.substring(marker + "Message:".length()).trim() : flat;
  }

  private static void close(XMLStreamReader reader) {
    if (reader == null) {
      return;
    }
    try {
      reader.close();
    } catch (XMLStreamException ignored) {
      // закрытие потока не входит в ответ фида — нам важен только вердикт
    }
  }
}
