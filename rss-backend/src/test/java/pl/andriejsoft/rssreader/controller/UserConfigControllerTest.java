package pl.andriejsoft.rssreader.controller;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
    mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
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
