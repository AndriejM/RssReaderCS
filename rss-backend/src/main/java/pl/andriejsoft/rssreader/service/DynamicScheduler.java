package pl.andriejsoft.rssreader.service;

import jakarta.annotation.PostConstruct;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ScheduledFuture;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.scheduling.support.CronTrigger;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import org.springframework.web.servlet.View;
import pl.andriejsoft.rssreader.dto.UserConfigDto;
import pl.andriejsoft.rssreader.entity.AppConfigEntity;
import pl.andriejsoft.rssreader.entity.model.Group;
import pl.andriejsoft.rssreader.entity.model.JobParams;
import pl.andriejsoft.rssreader.entity.model.RssConfig;
import pl.andriejsoft.rssreader.entity.model.UserConfigPayload;
import pl.andriejsoft.rssreader.entity.model.UserSettingsPayload;
import pl.andriejsoft.rssreader.utils.LogHelper;

@Service
@Slf4j
public class DynamicScheduler {

  @Autowired
  private ThreadPoolTaskScheduler scheduler;

  @Autowired
  private UserConfigService userConfigService;

  @Autowired
  private AppConfigService appConfigService;

  @Autowired
  private RssLoaderService rssLoaderService;

  @Autowired
  private ReadMarkerService readMarkerService;

  @Autowired
  private FeedLockService feedLockService;

  @Autowired
  private FeedHealthService feedHealthService;

  private final Map<String, ScheduledFuture<?>> scheduledTasks = new ConcurrentHashMap<>();
  @Autowired
  private View error;

  @PostConstruct
  public void init() {
    startSchedulersForCurrentUser();
  }

  @Scheduled(fixedDelay = 15 * 60 * 1000, initialDelay = 5 * 60 * 1000)
  public void startCleaning() {
    log.info("Starting cleaning ...");
    feedLockService.cleanup();
    AppConfigEntity appConfig = appConfigService.getAppConfig();

    for (UserConfigDto userConfig : userConfigService.findConfigAll()) {
      cleanUser(userConfig, appConfig);
    }
  }

  private void cleanUser(UserConfigDto userConfig, AppConfigEntity appConfig) {
    Long userId = userConfig.getId();

    cleanOldRssRecords(userId,
        appConfig.getAppConfigPayload().getDaysForSetRead(),
        appConfig.getAppConfigPayload().getDaysForCleanRssItems());

    cleanFeedsByMinutes(userId, userConfig);

    int readTtlDays = Optional.ofNullable(userConfig.getUserConfigPayload())
        .map(payload -> payload.getSettings())
        .map(UserSettingsPayload::getReadTtlDays)
        .orElse(appConfig.getAppConfigPayload().getDaysForSetRead());
    readMarkerService.purgeExpired(userId, readTtlDays);
    readMarkerService.trim(userId);
  }

  private void cleanFeedsByMinutes(Long userId, UserConfigDto userConfig) {
    UserConfigPayload payload = userConfig.getUserConfigPayload();
    if (payload == null || payload.getGroups() == null) {
      return;
    }
    LocalDateTime now = LocalDateTime.now();
    for (Group group : payload.getGroups()) {
      if (group.getRssConfigs() == null) {
        continue;
      }
      for (RssConfig rss : group.getRssConfigs()) {
        if (rss.getCleanMinutes() != null && rss.getCleanMinutes() > 0) {
          rssLoaderService.deleteFeedItemsBefore(userId, rss.getUuid(),
              now.minusMinutes(rss.getCleanMinutes()));
        }
      }
    }
  }

  public void cleanOldRssRecords(Long currentUserId, Integer daysForSetRead, Integer daysForClean) {
    try {
      rssLoaderService.setReadStatusForExpiredItems(currentUserId,
          LocalDateTime.now().minusDays(daysForSetRead));
      rssLoaderService.deleteForExpiredItems(currentUserId,
          LocalDateTime.now().minusDays(daysForClean));
    } catch (Exception e) {
      log.error("Error of cleaning data.", e);
      throw new RuntimeException(e);
    }
  }

  public void startSchedulersForCurrentUser() {
    log.info("Starting scheduler for current user ...");
    UserConfigDto userConfig = userConfigService.getCurrentUserConfig();

    List<JobParams> jobParams = userConfig.getUserConfigPayload().getGroups().stream()
        .flatMap(group -> {
              return group.getRssConfigs().stream().map(rss ->
                  JobParams.builder()
                      .userId(userConfig.getId())
                      .groupUuid(group.getUuid())
                      .rss(rss)
                      .build()
              );
            }
        ).toList();

    if (!jobParams.isEmpty()) {
      update(jobParams);
    }
  }

  private void update(List<JobParams> taskList) {
    for (JobParams task : taskList) {
      LogHelper.info("Start scheduling rss:{}", task);
      String id = task.getRss().getUuid();
      String cron = task.getRss().getRefreshCronExpression();

      cancelIfExists(id);

      Runnable job = () -> runJob(task);
      if (isValid(cron)) {
        CronTrigger trigger = new CronTrigger(cron);
        ScheduledFuture<?> future = scheduler.schedule(job, trigger);
        scheduledTasks.put(id, future);
        updateNextRunAt(task, nextCronRun(cron));
      } else if (task.getRss().getRefreshMinutes() != null && task.getRss().getRefreshMinutes() > 0) {
        Duration interval = Duration.ofMinutes(task.getRss().getRefreshMinutes());
        ScheduledFuture<?> future = scheduler.scheduleWithFixedDelay(job, interval);
        scheduledTasks.put(id, future);
        updateNextRunAt(task, LocalDateTime.now().plus(interval));
      } else {
        reportUnschedulable(task, cron);
      }
    }

    // cancel jobs that no longer exist in the database
    scheduledTasks.keySet().removeIf(id -> {
      boolean noLongerInDb = taskList.stream()
          .noneMatch(t -> t.getRss().getUuid().equals(id));
      if (noLongerInDb) {
        cancelIfExists(id);
      }
      return noLongerInDb;
    });
  }

  private ScheduledFuture<?> cancelIfExists(String id) {
    ScheduledFuture<?> existing = scheduledTasks.get(id);
    if (existing != null) {
      existing.cancel(false);
    }
    return existing;
  }

  private void runJob(JobParams task) {
    String id = task.getRss().getUuid();
    if (feedHealthService.shouldWait(task.getUserId(), id)) {
      log.debug("Skipping feed {} until next retry", id);
      return;
    }
    if (!feedLockService.tryLock(id)) {
      log.debug("Skipping busy feed {}", id);
      return;
    }
    try {
      LogHelper.info("Loading RSS Items for {}", task);
      rssLoaderService.loadRss(task);
    } finally {
      feedLockService.unlock(id);
    }
  }

  /**
   * DEF-63: ни cron, ни интервал не подошли — задача не поставлена, и раньше об этом
   * не сообщалось никогда (`nextRunAt=null`, ответ импорта `ok:true`).
   *
   * Пустые `refreshCronExpression` и `refreshMinutes` (в том числе `refreshMinutes=0`) —
   * осознанный режим «только вручную», он ошибкой не считается. А вот незавершённую
   * конфигурацию — битый cron без рабочего интервала — планировщик обязан показать
   * в диагностике фида.
   */
  private void reportUnschedulable(JobParams task, String cron) {
    String id = task.getRss().getUuid();
    Integer refreshMinutes = task.getRss().getRefreshMinutes();
    if (!StringUtils.hasText(cron) && (refreshMinutes == null || refreshMinutes <= 0)) {
      log.debug("Feed {} has no refresh schedule — manual refresh only", id);
      return;
    }

    FeedFailure failure = FeedFailure.invalidSchedule(cron);
    log.warn("Cannot schedule feed {} [{}] {}", id, failure.code(), failure.message());
    feedHealthService.recordScheduleError(task.getUserId(), id, failure.code(), failure.message());
  }

  private void updateNextRunAt(JobParams task, LocalDateTime nextRunAt) {
    userConfigService.updateRssConfig(task.getUserId(), task.getRss().getUuid(),
        rss -> rss.setNextRunAt(nextRunAt));
  }

  private LocalDateTime nextCronRun(String cron) {
    try {
      return CronExpression.parse(cron).next(LocalDateTime.now());
    } catch (Exception e) {
      return null;
    }
  }

  private boolean isValid(String expression) {
    return CronExpression.isValidExpression(expression);
  }
}
