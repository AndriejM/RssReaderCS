package pl.andriejsoft.rssreader.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import pl.andriejsoft.rssreader.dto.UserConfigDto;
import pl.andriejsoft.rssreader.entity.model.Group;
import pl.andriejsoft.rssreader.entity.model.UserConfigPayload;
import pl.andriejsoft.rssreader.entity.model.UserSettingsPayload;
import pl.andriejsoft.rssreader.exception.ApiExceptionHandler;
import pl.andriejsoft.rssreader.exception.BusinessRuleException;
import pl.andriejsoft.rssreader.exception.ResourceNotFoundException;
import pl.andriejsoft.rssreader.exception.RssReaderException;
import pl.andriejsoft.rssreader.service.UserConfigService;
import pl.andriejsoft.rssreader.service.UserFacadeService;

@ExtendWith(MockitoExtension.class)
class UserConfigControllerTest {

  @Mock
  private UserConfigService userConfigService;
  @Mock
  private UserFacadeService userFacadeService;

  @InjectMocks
  private UserConfigController controller;

  private MockMvc mockMvc;

  @BeforeEach
  void setUp() {
    mockMvc = MockMvcBuilders.standaloneSetup(controller)
        .setControllerAdvice(new ApiExceptionHandler())
        .build();
  }

  @Test
  void findReturnsAllConfigs() throws Exception {
    when(userConfigService.findConfigAll()).thenReturn(List.of(config()));

    mockMvc.perform(get("/user-config/find")).andExpect(status().isOk());
  }

  @Test
  void findByIdReturnsConfig() throws Exception {
    when(userConfigService.findConfigById(7L)).thenReturn(config());

    mockMvc.perform(get("/user-config/find/7")).andExpect(status().isOk());
  }

  @Test
  void findByIdReturnsNotFoundForUnknownUser() throws Exception {
    when(userConfigService.findConfigById(7L)).thenReturn(null);

    mockMvc.perform(get("/user-config/find/7")).andExpect(status().isNotFound());
  }

  @Test
  void settingsReturnsPayload() throws Exception {
    when(userConfigService.findSettingsById(7L)).thenReturn(UserSettingsPayload.builder().build());

    mockMvc.perform(get("/user-config/7/settings")).andExpect(status().isOk());
  }

  @Test
  void settingsReturnsNotFoundForUnknownUser() throws Exception {
    when(userConfigService.findSettingsById(7L)).thenReturn(null);

    mockMvc.perform(get("/user-config/7/settings")).andExpect(status().isNotFound());
  }

  @Test
  void deleteCurrentUserIsRejectedAsConflict() throws Exception {
    doThrow(new BusinessRuleException("You can't delete this config, this is current user!"))
        .when(userFacadeService).deleteConfigById(1L);

    mockMvc.perform(delete("/user-config/delete/1"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.status").value(409))
        .andExpect(jsonPath("$.error").value("Conflict"))
        .andExpect(jsonPath("$.message").value("You can't delete this config, this is current user!"))
        .andExpect(jsonPath("$.path").value("/user-config/delete/1"));
  }

  @Test
  void rejectedDeletionLeaksNoStacktrace() throws Exception {
    doThrow(new BusinessRuleException("You can't delete this config, this is current user!"))
        .when(userFacadeService).deleteConfigById(1L);

    String body = mockMvc.perform(delete("/user-config/delete/1"))
        .andReturn().getResponse().getContentAsString();

    // The whole point of DEF-27: the client gets the rule, not the Java internals.
    assertThat(body).doesNotContain("pl.andriejsoft");
    assertThat(body).doesNotContain("trace");
    assertThat(body).doesNotContain("at java.");
  }

  @Test
  void unknownUserIsReportedAsNotFound() throws Exception {
    doThrow(new ResourceNotFoundException("UserId: 99 is not exist!"))
        .when(userFacadeService).deleteConfigById(99L);

    mockMvc.perform(delete("/user-config/delete/99"))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.status").value(404))
        .andExpect(jsonPath("$.message").value("UserId: 99 is not exist!"));
  }

  @Test
  void unclassifiedFailureKeepsAQuietBody() throws Exception {
    doThrow(new RssReaderException("boom")).when(userFacadeService).deleteConfigById(7L);

    String body = mockMvc.perform(delete("/user-config/delete/7"))
        .andReturn().getResponse().getContentAsString();

    assertThat(body).doesNotContain("pl.andriejsoft");
    assertThat(body).doesNotContain("trace");
  }

  private UserConfigDto config() {
    return UserConfigDto.builder()
        .id(7L)
        .userName("user")
        .userConfigPayload(UserConfigPayload.builder()
            .defaultCronExpression("0 */15 * ? * *")
            .groups(List.of(Group.builder().name("DEFAULT").build()))
            .build())
        .build();
  }
}
