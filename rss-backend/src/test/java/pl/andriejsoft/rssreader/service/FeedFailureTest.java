package pl.andriejsoft.rssreader.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.core.JsonParseException;
import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.net.http.HttpTimeoutException;
import java.nio.channels.ClosedChannelException;
import java.nio.channels.UnresolvedAddressException;
import javax.net.ssl.SSLHandshakeException;
import org.junit.jupiter.api.Test;
import org.xml.sax.SAXParseException;

/**
 * DEF-16: сообщение об ошибке загрузки фида не бывает пустым и различает причины.
 *
 * Цепочки ниже — те, что реально кидает {@code java.net.http.HttpClient} на JDK 25
 * (проверено прогоном на живом стенде): у всех звеньев {@code getMessage() == null},
 * поэтому прежний {@code e.getMessage()} давал пустоту и в DTO, и в UI.
 */
class FeedFailureTest {

  private static final String URL = "http://localhost:9/feed.xml";

  @Test
  void refusedPortGetsConnectErrorWithHostAndPort() {
    // Точно та же цепочка, что кидает HttpClient на отказанном порту: три звена,
    // у всех getMessage() == null.
    ConnectException failure = new ConnectException();
    ConnectException middle = new ConnectException();
    middle.initCause(new ClosedChannelException());
    failure.initCause(middle);

    FeedFailure result = FeedFailure.of(wrapped(failure), URL);

    assertThat(result.code()).isEqualTo(FeedFailure.CONNECT_ERROR);
    assertThat(result.message()).contains("Could not connect to localhost:9");
  }

  @Test
  void unresolvableHostGetsDnsError() {
    ConnectException failure = new ConnectException();
    failure.initCause(new UnresolvedAddressException());

    FeedFailure result = FeedFailure.of(wrapped(failure), "http://no-such-host.invalid/feed.xml");

    assertThat(result.code()).isEqualTo(FeedFailure.DNS_ERROR);
    assertThat(result.message()).contains("DNS lookup failed for no-such-host.invalid");
  }

  @Test
  void unknownHostExceptionIsAlsoDnsError() {
    FeedFailure result = FeedFailure.of(new UnknownHostException("no-such-host.invalid"),
        "http://no-such-host.invalid/feed.xml");

    assertThat(result.code()).isEqualTo(FeedFailure.DNS_ERROR);
    assertThat(result.message()).contains("no-such-host.invalid");
  }

  @Test
  void timeoutsGetTheirOwnCode() {
    assertThat(FeedFailure.of(new HttpTimeoutException("request timed out"), URL).code())
        .isEqualTo(FeedFailure.TIMEOUT);
    assertThat(FeedFailure.of(new SocketTimeoutException("read timed out"), URL).code())
        .isEqualTo(FeedFailure.TIMEOUT);
  }

  @Test
  void tlsFailuresGetTheirOwnCode() {
    FeedFailure result = FeedFailure.of(new SSLHandshakeException("handshake failed"), URL);

    assertThat(result.code()).isEqualTo(FeedFailure.TLS_ERROR);
    assertThat(result.message()).contains("TLS handshake failed for localhost:9");
  }

  @Test
  void parseFailuresAreSeparatedFromNetworkOnes() {
    assertThat(FeedFailure.of(new SAXParseException("junk after document", null, null), URL).code())
        .isEqualTo(FeedFailure.PARSE_ERROR);
    assertThat(FeedFailure.of(new JsonParseException("Unexpected character", null), URL).code())
        .isEqualTo(FeedFailure.PARSE_ERROR);
  }

  @Test
  void malformedUrlGetsInvalidUrlCode() {
    FeedFailure result = FeedFailure.of(new IllegalArgumentException("Illegal character in authority"),
        "http://bad host/feed.xml");

    assertThat(result.code()).isEqualTo(FeedFailure.INVALID_URL);
    assertThat(result.message()).contains("Feed URL is not valid");
  }

  @Test
  void otherIoErrorsAreNetworkErrors() {
    FeedFailure result = FeedFailure.of(new IOException("connection reset"), URL);

    assertThat(result.code()).isEqualTo(FeedFailure.NETWORK_ERROR);
    assertThat(result.message()).contains("connection reset");
  }

  @Test
  void httpStatusKeepsItsOwnCodeAndShortMessage() {
    FeedFailure result = FeedFailure.httpError(503);

    assertThat(result.code()).isEqualTo(FeedFailure.HTTP_ERROR);
    assertThat(result.message()).isEqualTo("HTTP 503");
  }

  @Test
  void messageIsNeverBlankEvenWhenWholeChainHasNoText() {
    FeedFailure result = FeedFailure.of(wrapped(new IllegalStateException()), URL);

    assertThat(result.code()).isEqualTo(FeedFailure.FETCH_ERROR);
    assertThat(result.message()).isNotBlank();
  }

  @Test
  void originalMessageIsKeptForUnknownFailures() {
    FeedFailure result = FeedFailure.of(new IllegalStateException("Feed is too large"), URL);

    assertThat(result.code()).isEqualTo(FeedFailure.FETCH_ERROR);
    assertThat(result.message()).isEqualTo("Feed is too large");
  }

  @Test
  void deepestCauseWinsInTheDetailAndDuplicatesAreNotRepeated() {
    ConnectException failure = new ConnectException("Connection refused: connect");
    failure.initCause(new ClosedChannelException());

    FeedFailure result = FeedFailure.of(failure, URL);

    assertThat(result.message()).contains("Connection refused: connect");
    assertThat(result.message()).doesNotContain("()");
  }

  @Test
  void missingUrlDoesNotBreakTheHostHint() {
    FeedFailure result = FeedFailure.of(new ConnectException(), null);

    assertThat(result.code()).isEqualTo(FeedFailure.CONNECT_ERROR);
    assertThat(result.message()).contains("unknown host");
  }

  @Test
  void invalidScheduleNamesTheBrokenCronVerbatim() {
    // DEF-63: 5-полевой unix-cron проходит UI-валидатор, но Spring его отвергает,
    // а интервала нет — планировщик молча не ставил задачу вовсе. Сообщение должно
    // называть ровно то, что пользователь вписал в поле, — иначе «невалидный cron»
    // без значения невозможно починить.
    FeedFailure result = FeedFailure.invalidSchedule("  0 0 32 * *  ");

    assertThat(result.code()).isEqualTo(FeedFailure.INVALID_SCHEDULE);
    assertThat(result.message())
        .contains("'0 0 32 * *'")
        .contains("6 fields")
        .contains("never refreshes automatically");
  }

  @Test
  void parseErrorCarriesTheReasonFromTheProbe() {
    // DEF-15: rss-reader не бросает ошибку разбора, поэтому причину приносит XmlFeedProbe —
    // и она обязана дойти до пользователя, а не превратиться в «пустой фид».
    FeedFailure result = FeedFailure.parseError("XML document structures must start and end within the same entity");

    assertThat(result.code()).isEqualTo(FeedFailure.PARSE_ERROR);
    assertThat(result.message())
        .startsWith("Feed could not be parsed")
        .contains("XML document structures must start and end within the same entity");
  }

  @Test
  void emptyFeedAndEmptyResponseShareTheCodeButSayDifferentThings() {
    // DEF-15: «загрузилось, но записей нет» и «сервер ничего не прислал» — один код
    // (пользователю важно, что фид не работает), но разные сообщения.
    assertThat(FeedFailure.emptyFeed().code()).isEqualTo(FeedFailure.EMPTY_FEED);
    assertThat(FeedFailure.emptyFeed().message()).isEqualTo("Feed contains no items");
    assertThat(FeedFailure.emptyResponse().code()).isEqualTo(FeedFailure.EMPTY_FEED);
    assertThat(FeedFailure.emptyResponse().message()).isEqualTo("Feed returned an empty response");
  }

  /** HttpClient бросает своё исключение поверх, поэтому оборачиваем в RuntimeException. */
  private static Exception wrapped(Exception cause) {
    return new RuntimeException(cause);
  }
}
