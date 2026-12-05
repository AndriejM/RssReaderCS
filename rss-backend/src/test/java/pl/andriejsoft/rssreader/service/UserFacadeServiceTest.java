package pl.andriejsoft.rssreader.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Arrays;
import java.util.List;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import pl.andriejsoft.rssreader.dto.AppConfigDto;
import pl.andriejsoft.rssreader.dto.UserConfigDto;
import pl.andriejsoft.rssreader.entity.AppConfigEntity;
import pl.andriejsoft.rssreader.entity.model.AppConfigPayload;
import pl.andriejsoft.rssreader.entity.model.Group;
import pl.andriejsoft.rssreader.entity.model.RssConfig;
import pl.andriejsoft.rssreader.entity.model.UserConfigPayload;
import pl.andriejsoft.rssreader.exception.BusinessRuleException;
import pl.andriejsoft.rssreader.exception.ResourceNotFoundException;
import pl.andriejsoft.rssreader.mapper.AppConfigMapper;
import pl.andriejsoft.rssreader.repository.ReadMarkerRepository;
import pl.andriejsoft.rssreader.repository.RssItemRepository;

@ExtendWith(MockitoExtension.class)
class UserFacadeServiceTest {

  @Mock
  private UserConfigService userConfigService;
  @Mock
  private AppConfigService appConfigService;
  @Mock
  private DynamicScheduler dynamicScheduler;
  @Mock
  private AppConfigMapper appConfigMapper;
  @Mock
  private RssItemRepository rssItemRepository;
  @Mock
  private ReadMarkerRepository readMarkerRepository;

  @InjectMocks
  private UserFacadeService service;

  @Test
  void deletingTheCurrentProfileIsABusinessRuleViolation() {
    when(appConfigService.getConfig()).thenReturn(appConfig(1L));

    assertThatThrownBy(() -> service.deleteConfigById(1L))
        .isInstanceOf(BusinessRuleException.class)
        .hasMessage("You can't delete this config, this is current user!");

    // The refusal has to happen before anything is removed.
    verify(rssItemRepository, never()).deleteAllByUserId(anyLong());
    verify(readMarkerRepository, never()).deleteByUserId(anyLong());
    verify(userConfigService, never()).deleteConfigById(anyLong());
  }

  @Test
  void deletingAnotherProfileStillCascades() {
    when(appConfigService.getConfig()).thenReturn(appConfig(1L));

    service.deleteConfigById(2L);

    verify(rssItemRepository).deleteAllByUserId(2L);
    verify(readMarkerRepository).deleteByUserId(2L);
    verify(userConfigService).deleteConfigById(2L);
  }

  @Test
  void selectingAnUnknownProfileIsNotFound() {
    when(userConfigService.findConfigById(99L)).thenReturn(null);

    assertThatThrownBy(() -> service.setCurrentUser(99L))
        .isInstanceOf(ResourceNotFoundException.class)
        .hasMessage("UserId: 99 is not exist!");
  }

  @Test
  void selectingAKnownProfileSwitchesIt() {
    when(userConfigService.findConfigById(2L)).thenReturn(UserConfigDto.builder().id(2L).build());
    when(appConfigService.getAppConfig())
        .thenReturn(AppConfigEntity.builder()
            .appConfigPayload(AppConfigPayload.builder().defaultUserId(1L).build())
            .build());

    service.setCurrentUser(2L);

    verify(dynamicScheduler).startSchedulersForCurrentUser();
  }

  @Test
  void saveAppConfigWithUnknownDefaultUserIsNotFoundAndPersistsNothing() {
    when(appConfigService.getAppConfig()).thenReturn(entity(1L));
    when(userConfigService.findConfigById(999999L)).thenReturn(null);

    // DEF-79: гонка §71 — профиль удалён между открытием диалога конфигурации и submit.
    assertThatThrownBy(() -> service.saveAppConfig(appConfig(999999L)))
        .isInstanceOf(ResourceNotFoundException.class)
        .hasMessage("UserId: 999999 is not exist!");

    // Отказ должен произойти до того, как что-либо сохранено.
    verify(appConfigService, never()).saveDto(any());
  }

  @Test
  void saveAppConfigWithKnownDefaultUserPersists() {
    when(appConfigService.getAppConfig()).thenReturn(entity(1L));
    when(userConfigService.findConfigById(2L)).thenReturn(UserConfigDto.builder().id(2L).build());
    when(appConfigService.saveDto(any())).thenReturn(appConfig(2L));

    AppConfigDto result = service.saveAppConfig(appConfig(2L));

    assertThat(result.getAppConfigPayload().getDefaultUserId()).isEqualTo(2L);
    verify(appConfigService).saveDto(any());
  }

  @Test
  void saveAppConfigWithoutChangingDefaultUserSkipsValidation() {
    when(appConfigService.getAppConfig()).thenReturn(entity(1L));
    when(appConfigService.saveDto(any())).thenReturn(appConfig(1L));

    service.saveAppConfig(appConfig(1L));

    // Обычный save (daysForSetRead и т.п.) текущего пользователя не меняет —
    // новой зависимости от репозитория профилей у него нет.
    verify(userConfigService, never()).findConfigById(anyLong());
    verify(appConfigService).saveDto(any());
  }

  @Test
  void savingConfigWithoutFeedRemovesItsItemsAndMarkers() {
    when(userConfigService.findConfigById(1L)).thenReturn(config(1L, group("g1", "rss-a", "rss-b")));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    service.saveConfig(config(1L, group("g1", "rss-b")));

    verify(rssItemRepository).deleteAllByUserIdAndRssUuid(1L, "rss-a");
    verify(readMarkerRepository).deleteByUserIdAndRssUuid(1L, "rss-a");
    // Фид, который остался в конфиге, терять свои записи не должен.
    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), eq("rss-b"));
    verify(readMarkerRepository, never()).deleteByUserIdAndRssUuid(anyLong(), eq("rss-b"));
  }

  @Test
  void removingAGroupRemovesItemsOfItsFeeds() {
    when(userConfigService.findConfigById(1L))
        .thenReturn(config(1L, group("g1", "rss-a"), group("g2", "rss-b")));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    service.saveConfig(config(1L, group("g1", "rss-a")));

    verify(rssItemRepository).deleteAllByUserIdAndRssUuid(1L, "rss-b");
    verify(readMarkerRepository).deleteByUserIdAndRssUuid(1L, "rss-b");
  }

  @Test
  void savingConfigWithTheSameFeedsTouchesNoData() {
    when(userConfigService.findConfigById(1L)).thenReturn(config(1L, group("g1", "rss-a", "rss-b")));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    service.saveConfig(config(1L, group("g1", "rss-b", "rss-a")));

    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), anyString());
    verify(readMarkerRepository, never()).deleteByUserIdAndRssUuid(anyLong(), anyString());
  }

  @Test
  void incompleteConfigDoesNotPruneAnything() {
    when(userConfigService.findConfigById(1L)).thenReturn(config(1L, group("g1", "rss-a")));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    // Конфиг без payload — это не «все фиды удалены», а неполный запрос.
    service.saveConfig(UserConfigDto.builder().id(1L).build());

    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), anyString());
    verify(readMarkerRepository, never()).deleteByUserIdAndRssUuid(anyLong(), anyString());
  }

  @Test
  void renamingAFeedRenewsFeedNameOfItsItems() {
    when(userConfigService.findConfigById(1L)).thenReturn(
        config(1L, group("g1", feed("rss-a", "E2E OK"), feed("rss-b", "E2E Keep"))));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    service.saveConfig(config(1L, group("g1", feed("rss-a", "E2E OK renamed"), feed("rss-b", "E2E Keep"))));

    verify(rssItemRepository).updateFeedNameByUserIdAndRssUuid(1L, "rss-a", "E2E OK renamed");
    // Фид, имени которого не касались, свои подписи не теряет; записи никто не удаляет.
    verify(rssItemRepository, never()).updateFeedNameByUserIdAndRssUuid(anyLong(), eq("rss-b"), anyString());
    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), anyString());
    verify(readMarkerRepository, never()).deleteByUserIdAndRssUuid(anyLong(), anyString());
  }

  @Test
  void sameFeedNameTouchesNothing() {
    when(userConfigService.findConfigById(1L)).thenReturn(
        config(1L, group("g1", feed("rss-a", "E2E OK"))));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    service.saveConfig(config(1L, group("g1", feed("rss-a", "E2E OK"))));

    verify(rssItemRepository, never()).updateFeedNameByUserIdAndRssUuid(anyLong(), anyString(), anyString());
    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), anyString());
  }

  @Test
  void blankFeedNameDoesNotWipeItemFeedNames() {
    when(userConfigService.findConfigById(1L)).thenReturn(
        config(1L, group("g1", feed("rss-a", "E2E OK"))));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    // Пустое имя — отсутствие данных, а не новое имя: подписи записей не обнуляются.
    service.saveConfig(config(1L, group("g1", feed("rss-a", ""))));

    verify(rssItemRepository, never()).updateFeedNameByUserIdAndRssUuid(anyLong(), anyString(), anyString());
    verify(rssItemRepository, never()).deleteAllByUserIdAndRssUuid(anyLong(), anyString());
  }

  @Test
  void renamedAndRemovedFeedIsOnlyRemovedOnce() {
    when(userConfigService.findConfigById(1L)).thenReturn(
        config(1L, group("g1", feed("rss-a", "E2E OK"), feed("rss-b", "E2E Keep"))));
    when(appConfigService.getConfig()).thenReturn(appConfig(2L));

    // Фид переименовали И удалили другим запросом: каскад не должен превратиться в правку имени.
    service.saveConfig(config(1L, group("g1", feed("rss-b", "E2E Keep"))));

    verify(rssItemRepository).deleteAllByUserIdAndRssUuid(1L, "rss-a");
    verify(rssItemRepository, never()).updateFeedNameByUserIdAndRssUuid(anyLong(), anyString(), anyString());
  }

  private UserConfigDto config(Long id, Group... groups) {
    return UserConfigDto.builder()
        .id(id)
        .userConfigPayload(UserConfigPayload.builder().groups(List.of(groups)).build())
        .build();
  }

  private Group group(String uuid, String... rssUuids) {
    return Group.builder()
        .uuid(uuid)
        .rssConfigs(Arrays.stream(rssUuids)
            .map(rssUuid -> RssConfig.builder().uuid(rssUuid).build())
            .collect(Collectors.toList()))
        .build();
  }

  private Group group(String uuid, RssConfig... rssConfigs) {
    return Group.builder().uuid(uuid).rssConfigs(List.of(rssConfigs)).build();
  }

  private RssConfig feed(String rssUuid, String name) {
    return RssConfig.builder().uuid(rssUuid).name(name).build();
  }

  private AppConfigDto appConfig(Long defaultUserId) {
    return AppConfigDto.builder()
        .appConfigPayload(AppConfigPayload.builder().defaultUserId(defaultUserId).build())
        .build();
  }

  private AppConfigEntity entity(Long defaultUserId) {
    return AppConfigEntity.builder()
        .appConfigPayload(AppConfigPayload.builder().defaultUserId(defaultUserId).build())
        .build();
  }
}
