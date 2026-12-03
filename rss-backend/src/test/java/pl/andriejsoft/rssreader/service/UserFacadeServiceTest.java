package pl.andriejsoft.rssreader.service;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import pl.andriejsoft.rssreader.dto.AppConfigDto;
import pl.andriejsoft.rssreader.dto.UserConfigDto;
import pl.andriejsoft.rssreader.entity.AppConfigEntity;
import pl.andriejsoft.rssreader.entity.model.AppConfigPayload;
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

  private AppConfigDto appConfig(Long defaultUserId) {
    return AppConfigDto.builder()
        .appConfigPayload(AppConfigPayload.builder().defaultUserId(defaultUserId).build())
        .build();
  }
}
