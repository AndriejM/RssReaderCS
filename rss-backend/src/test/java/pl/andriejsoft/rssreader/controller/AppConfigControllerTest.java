package pl.andriejsoft.rssreader.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import pl.andriejsoft.rssreader.dto.AppConfigDto;
import pl.andriejsoft.rssreader.entity.model.AppConfigPayload;
import pl.andriejsoft.rssreader.exception.ApiExceptionHandler;
import pl.andriejsoft.rssreader.exception.ResourceNotFoundException;
import pl.andriejsoft.rssreader.service.AppConfigService;
import pl.andriejsoft.rssreader.service.UserFacadeService;

@ExtendWith(MockitoExtension.class)
class AppConfigControllerTest {

  @Mock
  private AppConfigService appConfigService;
  @Mock
  private UserFacadeService userFacadeService;

  @InjectMocks
  private AppConfigController controller;

  private MockMvc mockMvc;

  @BeforeEach
  void setUp() {
    mockMvc = MockMvcBuilders.standaloneSetup(controller)
        .setControllerAdvice(new ApiExceptionHandler())
        .build();
  }

  @Test
  void saveWithUnknownDefaultUserIsRejectedAsNotFound() throws Exception {
    // DEF-79: save идёт через UserFacadeService.saveAppConfig, который отвергает
    // «висячего» пользователя (профиль удалён между открытием диалога и submit, §71).
    doThrow(new ResourceNotFoundException("UserId: 999999 is not exist!"))
        .when(userFacadeService).saveAppConfig(any());

    mockMvc.perform(post("/app-config/save")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"id\":2,\"appConfigPayload\":{\"defaultUserId\":999999,"
                + "\"daysForSetRead\":3,\"daysForCleanRssItems\":4,"
                + "\"isSetClickedRssToRead\":true}}"))
        .andExpect(status().isNotFound())
        .andExpect(jsonPath("$.status").value(404))
        .andExpect(jsonPath("$.message").value("UserId: 999999 is not exist!"));
  }

  @Test
  void saveWithKnownDefaultUserStillWorks() throws Exception {
    when(userFacadeService.saveAppConfig(any())).thenReturn(appConfig(1L));

    mockMvc.perform(post("/app-config/save")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"id\":2,\"appConfigPayload\":{\"defaultUserId\":1,"
                + "\"daysForSetRead\":3,\"daysForCleanRssItems\":4,"
                + "\"isSetClickedRssToRead\":true}}"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.appConfigPayload.defaultUserId").value(1));
  }

  private AppConfigDto appConfig(Long defaultUserId) {
    return AppConfigDto.builder()
        .id(2L)
        .appConfigPayload(AppConfigPayload.builder().defaultUserId(defaultUserId).build())
        .build();
  }
}