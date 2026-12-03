package pl.andriejsoft.rssreader.exception;

import jakarta.servlet.http.HttpServletRequest;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import pl.andriejsoft.rssreader.dto.ApiErrorDto;

/**
 * Turns {@link RssReaderException} into a status the client can act on. Without it every
 * such exception left the service as an unhandled {@code 500}, and the Spring error body
 * (stack traces are on while devtools runs) carried the exception class name and the full
 * call stack to the browser — DEF-27.
 */
@RestControllerAdvice
public class ApiExceptionHandler {

  private static final Logger LOG = LoggerFactory.getLogger(ApiExceptionHandler.class);

  @ExceptionHandler(BusinessRuleException.class)
  public ResponseEntity<ApiErrorDto> onBusinessRule(BusinessRuleException e,
      HttpServletRequest request) {
    // A rule the client can trip over by design — a warning, not a failure.
    return build(HttpStatus.CONFLICT, e, request);
  }

  @ExceptionHandler(ResourceNotFoundException.class)
  public ResponseEntity<ApiErrorDto> onNotFound(ResourceNotFoundException e,
      HttpServletRequest request) {
    return build(HttpStatus.NOT_FOUND, e, request);
  }

  /**
   * Fallback for an {@code RssReaderException} the code did not classify: still a clean
   * body, still no stack trace in it.
   */
  @ExceptionHandler(RssReaderException.class)
  public ResponseEntity<ApiErrorDto> onRssReader(RssReaderException e,
      HttpServletRequest request) {
    LOG.error("{} {} failed", request.getMethod(), request.getRequestURI(), e);
    return build(HttpStatus.INTERNAL_SERVER_ERROR, e, request);
  }

  private ResponseEntity<ApiErrorDto> build(HttpStatus status, RssReaderException e,
      HttpServletRequest request) {
    if (status.is4xxClientError()) {
      LOG.warn("{} {} rejected ({}): {}", request.getMethod(), request.getRequestURI(),
          status.value(), e.getMessage());
    }
    return ResponseEntity.status(status).body(ApiErrorDto.builder()
        .timestamp(Instant.now().toString())
        .status(status.value())
        .error(status.getReasonPhrase())
        .message(e.getMessage())
        .path(request.getRequestURI())
        .build());
  }
}
