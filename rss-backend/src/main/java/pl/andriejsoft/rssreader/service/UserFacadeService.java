package pl.andriejsoft.rssreader.service;

import java.util.HashMap;
import java.util.Map;
import java.util.Objects;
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
    // Конфиг читается ДО сохранения: так видно, какие фиды из него исчезли (DEF-29)
    // и какие переименовали (DEF-30).
    UserConfigDto previous = config.getId() == null
        ? null
        : userConfigService.findConfigById(config.getId());

    userConfigService.saveConfig(config);
    syncItemsWithConfig(config.getId(), previous, config);

    AppConfigDto appConfig = appConfigService.getConfig();
    if (Objects.equals(appConfig.getAppConfigPayload().getDefaultUserId(), config.getId())) {
      dynamicScheduler.startSchedulersForCurrentUser();
    }
  }

  /**
   * Денормализованные поля {@code rss_item} живут по соседству с конфигом и сами не
   * меняются, поэтому сверяются здесь:
   *
   * <p>Удаление фида (или всей группы) приходит сюда как {@code POST /user-config/save}
   * с конфигом, где фида уже нет. Каскада в БД нет, и записи фида вместе с отметками
   * о прочтении оставались в выдаче: были видны в колонке заголовков и в счётчике
   * «Все фиды», но недостижимы из UI — фильтр по такому фиду уже недоступен (DEF-29).
   *
   * <p>Переименование фида uuid не меняет, а {@code feedName} в записях — копия имени на
   * момент загрузки, поэтому подпись источника в колонке заголовков оставалась старой,
   * хотя список фидов и настройки показывали новое имя (DEF-30).
   */
  private void syncItemsWithConfig(Long userId, UserConfigDto previous, UserConfigDto current) {
    if (userId == null || previous == null) {
      return;
    }
    Map<String, String> kept = feedNames(current);
    Map<String, String> before = feedNames(previous);
    if (kept == null || before == null) {
      // Конфиг без payload — это не «все фиды удалены», а неполный запрос: данные не трогаем.
      return;
    }
    for (Map.Entry<String, String> feed : before.entrySet()) {
      String rssUuid = feed.getKey();
      if (!kept.containsKey(rssUuid)) {
        rssItemRepository.deleteAllByUserIdAndRssUuid(userId, rssUuid);
        readMarkerRepository.deleteByUserIdAndRssUuid(userId, rssUuid);
        continue;
      }
      String newName = kept.get(rssUuid);
      // Пустое имя — не новое имя, а отсутствие данных: подписи записей не обнуляем.
      if (StringUtils.hasText(newName) && !newName.equals(feed.getValue())) {
        rssItemRepository.updateFeedNameByUserIdAndRssUuid(userId, rssUuid, newName);
      }
    }
  }

  /** Имена фидов конфига по uuid; {@code null} — если конфиг нельзя считать полным. */
  private Map<String, String> feedNames(UserConfigDto config) {
    UserConfigPayload payload = config.getUserConfigPayload();
    if (payload == null || payload.getGroups() == null) {
      return null;
    }
    Map<String, String> names = new HashMap<>();
    for (Group group : payload.getGroups()) {
      if (group.getRssConfigs() == null) {
        continue;
      }
      for (RssConfig rss : group.getRssConfigs()) {
        if (StringUtils.hasText(rss.getUuid())) {
          names.put(rss.getUuid(), rss.getName());
        }
      }
    }
    return names;
  }

  /**
   * DEF-79: {@code POST /app-config/save} записывал {@code defaultUserId} без проверки
   * пользователя. В гонке (профиль удалён между открытием диалога конфигурации приложения
   * и submit — наблюдение §71) save сохранял «висячий» id, а следующий запрос
   * {@code set-current-user} падал с 404: планировщик оставался под прежним пользователем,
   * а при следующем рестарте {@code DynamicScheduler.init} → {@code getCurrentUserConfig}
   * даёт null → NPE, и приложение не поднимается. Поэтому смена {@code defaultUserId}
   * через save проверяется тем же правилом, что и в {@link #setCurrentUser}: пользователя
   * нет — 404, и конфиг не сохраняется целиком.
   *
   * <p>Проверка только при изменении значения: обычный save (daysForSetRead и т.п.)
   * текущего пользователя не меняет и новой зависимости от репозитория профилей не
   * получает.
   */
  public AppConfigDto saveAppConfig(AppConfigDto appConfigDto) {
    AppConfigEntity current = appConfigService.getAppConfig();
    Long currentDefaultUserId = current == null || current.getAppConfigPayload() == null
        ? null
        : current.getAppConfigPayload().getDefaultUserId();
    Long nextDefaultUserId = appConfigDto.getAppConfigPayload() == null
        ? null
        : appConfigDto.getAppConfigPayload().getDefaultUserId();
    if (nextDefaultUserId != null
        && !Objects.equals(currentDefaultUserId, nextDefaultUserId)
        && userConfigService.findConfigById(nextDefaultUserId) == null) {
      throw new ResourceNotFoundException("UserId: " + nextDefaultUserId + " is not exist!");
    }
    return appConfigService.saveDto(appConfigDto);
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
