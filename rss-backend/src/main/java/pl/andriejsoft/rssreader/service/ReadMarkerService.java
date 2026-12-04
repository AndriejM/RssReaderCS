package pl.andriejsoft.rssreader.service;

import java.time.LocalDateTime;
import java.util.List;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import pl.andriejsoft.rssreader.entity.ReadMarker;
import pl.andriejsoft.rssreader.entity.RssItem;
import pl.andriejsoft.rssreader.entity.RssItemProjection;
import pl.andriejsoft.rssreader.enums.SourceIdType;
import pl.andriejsoft.rssreader.repository.ReadMarkerRepository;
import pl.andriejsoft.rssreader.repository.RssItemRepository;

@Service
@RequiredArgsConstructor
@Slf4j
public class ReadMarkerService {

  private static final int MAX_MARKERS_PER_USER = 1000;

  private final ReadMarkerRepository readMarkerRepository;
  private final RssItemRepository rssItemRepository;

  /**
   * Признак прочитанности тоже ищется только по {@code sourceId} (DEF-19). Ссылка
   * подключается лишь тогда, когда она и есть идентификатор записи, — иначе одна
   * прочитанная запись форума съедала бы всех её соседей с тем же {@code <link>}.
   */
  public boolean isRead(Long userId, String sourceId, String link) {
    if (userId == null) {
      return false;
    }
    if (StringUtils.hasText(sourceId) && readMarkerRepository.existsByUserIdAndSourceId(userId, sourceId)) {
      return true;
    }
    return isLinkTheIdentity(sourceId, link)
        && readMarkerRepository.existsByUserIdAndLink(userId, link);
  }

  private boolean isLinkTheIdentity(String sourceId, String link) {
    return StringUtils.hasText(link) && (!StringUtils.hasText(sourceId) || sourceId.equals(link));
  }

  @Transactional
  public ReadMarker markRead(RssItem item) {
    return item == null ? null : rememberAsRead(item.getUserId(), item.getRssUuid(), item.getLink(),
        item.getSourceId(), item.getSourceIdType(), item.getPubDate());
  }

  /**
   * DEF-64: тот же маркер, что пишет {@link #markRead(RssItem)}, но для записи, отданной
   * проекцией. Нужен джобе чистки: она удаляет строку, а вместе с ней исчезает и единственная
   * память о записи, кроме маркера, — без него ближайший refresh возвращает запись в ленту
   * непрочитанной.
   */
  @Transactional
  public ReadMarker rememberAsRead(RssItemProjection item) {
    return item == null ? null : rememberAsRead(item.getUserId(), item.getRssUuid(), item.getLink(),
        item.getSourceId(), item.getSourceIdType(), item.getPubDate());
  }

  private ReadMarker rememberAsRead(Long userId, String rssUuid, String link, String itemSourceId,
      SourceIdType sourceIdType, LocalDateTime pubDate) {
    if (userId == null) {
      return null;
    }
    String sourceId = StringUtils.hasText(itemSourceId) ? itemSourceId : link;
    if (!StringUtils.hasText(sourceId) && !StringUtils.hasText(link)) {
      return null;
    }
    if (isRead(userId, sourceId, link)) {
      return null;
    }
    ReadMarker marker = ReadMarker.builder()
        .userId(userId)
        .rssUuid(rssUuid)
        .link(link)
        .sourceId(sourceId)
        .sourceIdType(sourceIdType)
        .pubDate(pubDate)
        .markedAt(LocalDateTime.now())
        .build();
    return readMarkerRepository.save(marker);
  }

  @Transactional
  public void remove(Long userId, String sourceId, String link) {
    if (userId == null) {
      return;
    }
    if (StringUtils.hasText(sourceId)) {
      readMarkerRepository.deleteByUserIdAndSourceId(userId, sourceId);
    }
    // По ссылке маркеры удаляются только когда ссылка и есть идентификатор: иначе
    // «снять прочтение» с одной записи стирало бы маркеры всех соседей с тем же link.
    if (isLinkTheIdentity(sourceId, link)) {
      readMarkerRepository.deleteByUserIdAndLink(userId, link);
    }
  }

  /**
   * DEF-33: одних маркеров мало — лента ({@code GET /rss/list/…}) отдаёт только {@code NEW},
   * поэтому прочитанная запись после удаления маркеров так и оставалась скрытой. «Забыть
   * прочитанное» сбрасывает статус тех же записей обратно в {@code NEW}: ранее прочитанное
   * возвращается в ленту, а удалённые маркеры больше не мешают ему появиться при следующей
   * загрузке фида (DEF-19).
   */
  @Transactional
  public void forget(Long userId) {
    if (userId == null) {
      return;
    }
    int reset = rssItemRepository.resetReadItemsByUserId(userId);
    readMarkerRepository.deleteByUserId(userId);
    log.info("Forgotten read markers for user {}: {} items returned to the list", userId, reset);
  }

  @Transactional
  public void purgeExpired(Long userId, int ttlDays) {
    if (userId == null || ttlDays <= 0) {
      return;
    }
    readMarkerRepository.deleteByUserIdAndMarkedAtBefore(userId, LocalDateTime.now().minusDays(ttlDays));
  }

  @Transactional
  public void trim(Long userId) {
    if (userId == null) {
      return;
    }
    List<ReadMarker> markers = readMarkerRepository.findByUserIdOrderByMarkedAtDesc(userId);
    if (markers.size() <= MAX_MARKERS_PER_USER) {
      return;
    }
    readMarkerRepository.deleteAll(markers.subList(MAX_MARKERS_PER_USER, markers.size()));
  }
}
