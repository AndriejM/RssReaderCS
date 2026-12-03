package pl.andriejsoft.rssreader.service;

import java.util.HashSet;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import pl.andriejsoft.rssreader.dto.AppConfigDto;
import pl.andriejsoft.rssreader.dto.UserConfigDto;
import pl.andriejsoft.rssreader.entity.AppConfigEntity;
import pl.andriejsoft.rssreader.entity.model.Group;
import pl.andriejsoft.rssreader.entity.model.RssConfig;
import pl.andriejsoft.rssreader.entity.model.UserConfigPayload;
import pl.andriejsoft.rssreader.exception.BusinessRuleException;
import pl.andriejsoft.rssreader.exception.ResourceNotFoundException;
import pl.andriejsoft.rssreader.mapper.AppConfigMapper;
import pl.andriejsoft.rssreader.repository.ReadMarkerRepository;
import pl.andriejsoft.rssreader.repository.RssItemRepository;

@Service
public class UserFacadeService {

  @Autowired
  private UserConfigService userConfigService;

  @Autowired
  private AppConfigService appConfigService;

  @Autowired
  private DynamicScheduler dynamicScheduler;

  @Autowired
  private AppConfigMapper appConfigMapper;

  @Autowired
  private RssItemRepository rssItemRepository;

  @Autowired
  private ReadMarkerRepository readMarkerRepository;

  public void saveConfig(UserConfigDto config) {
    // Конфиг читается ДО сохранения: так видно, какие фиды из него исчезли (DEF-29).
    UserConfigDto previous = config.getId() == null
        ? null
        : userConfigService.findConfigById(config.getId());

    userConfigService.saveConfig(config);
    removeItemsOfDeletedFeeds(config.getId(), previous, config);

    AppConfigDto appConfig = appConfigService.getConfig();
    if (Objects.equals(appConfig.getAppConfigPayload().getDefaultUserId(), config.getId())) {
      dynamicScheduler.startSchedulersForCurrentUser();
    }
  }

  /**
   * Удаление фида (или всей группы) приходит сюда как {@code POST /user-config/save}
   * с конфигом, где фида уже нет. Каскада в БД нет, и записи фида вместе с отметками
   * о прочтении оставались в выдаче: были видны в колонке заголовков и в счётчике
   * «Все фиды», но фильтр по такому фиду уже недоступен (DEF-29).
   */
  private void removeItemsOfDeletedFeeds(Long userId, UserConfigDto previous, UserConfigDto current) {
    if (userId == null || previous == null) {
      return;
    }
    Set<String> kept = feedUuids(current);
    Set<String> before = feedUuids(previous);
    if (kept == null || before == null) {
      // Конфиг без payload — это не «все фиды удалены», а неполный запрос: данные не трогаем.
      return;
    }
    for (String rssUuid : before) {
      if (!kept.contains(rssUuid)) {
        rssItemRepository.deleteAllByUserIdAndRssUuid(userId, rssUuid);
        readMarkerRepository.deleteByUserIdAndRssUuid(userId, rssUuid);
      }
    }
  }

  /** Все uuid фидов конфига; {@code null} — если конфиг нельзя считать полным. */
  private Set<String> feedUuids(UserConfigDto config) {
    UserConfigPayload payload = config.getUserConfigPayload();
    if (payload == null || payload.getGroups() == null) {
      return null;
    }
    Set<String> uuids = new HashSet<>();
    for (Group group : payload.getGroups()) {
      if (group.getRssConfigs() == null) {
        continue;
      }
      for (RssConfig rss : group.getRssConfigs()) {
        if (StringUtils.hasText(rss.getUuid())) {
          uuids.add(rss.getUuid());
        }
      }
    }
    return uuids;
  }

  public void deleteConfigById(Long userId) {
    AppConfigDto appConfig = appConfigService.getConfig();
    if (appConfig.getAppConfigPayload().getDefaultUserId().equals(userId)) {
      throw new BusinessRuleException("You can't delete this config, this is current user!");
    } else {
      rssItemRepository.deleteAllByUserId(userId);
      readMarkerRepository.deleteByUserId(userId);
      userConfigService.deleteConfigById(userId);
    }
  }

  @CacheEvict(value = "config", allEntries = true)
  public AppConfigDto setCurrentUser(Long userId) {
    UserConfigDto userConfig = userConfigService.findConfigById(userId);
    if (userConfig != null) {
      AppConfigEntity appConfigEntity = appConfigService.getAppConfig();
      appConfigEntity.getAppConfigPayload().setDefaultUserId(userId);
      appConfigService.save(appConfigEntity);
      dynamicScheduler.startSchedulersForCurrentUser();
      return appConfigService.getConfig();
    } else {
      throw new ResourceNotFoundException(
          "UserId: " + userId + " is not exist!");
    }
  }
}
