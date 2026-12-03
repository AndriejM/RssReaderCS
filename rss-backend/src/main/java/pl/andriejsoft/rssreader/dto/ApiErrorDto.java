package pl.andriejsoft.rssreader.dto;

import lombok.Builder;
import lombok.Value;

/**
 * Body of an error the application itself produced. Deliberately has no `trace`: the
 * Spring default error body carried the exception class name and the whole stack, so a
 * rejected profile deletion leaked `pl.andriejsoft.rssreader.*` internals to the client
 * (DEF-27).
 */
@Value
@Builder
public class ApiErrorDto {

  String timestamp;
  int status;
  String error;
  String message;
  String path;
}
