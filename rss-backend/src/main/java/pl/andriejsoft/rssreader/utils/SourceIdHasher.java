package pl.andriejsoft.rssreader.utils;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * Turns an item identity (guid, link, feed id or url) into a fixed-length hash so that
 * {@code rss_item.source_id} and {@code read_marker.source_id} stay short enough to be indexed
 * on every supported DBMS. MySQL/InnoDB caps an index key at 3072 bytes (utf8mb4), so a full
 * {@code VARCHAR(1024)} link could never be indexed there; a fixed 64-char digest can.
 */
public final class SourceIdHasher {

  private SourceIdHasher() {
  }

  /**
   * @param source raw identity (guid / link / id / url); may be {@code null}
   * @return lower-case hex SHA-256 (64 chars), or {@code null} when {@code source} is {@code null}
   */
  public static String hash(String source) {
    if (source == null) {
      return null;
    }
    try {
      MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(sha256.digest(source.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 is not available", e);
    }
  }
}