package pl.andriejsoft.rssreader.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Value;

/**
 * Число записей со статусом {@code READ} пользователя — те самые записи, которые
 * «Забыть прочитанное» возвращает в ленту (DEF-33). Диалог подтверждения показывает
 * это число до подтверждения, поэтому счётчик отдаётся отдельным дешёвым GET, а не
 * ответом самого {@code DELETE /read-markers/{userId}}.
 */
@Value
@Builder
@AllArgsConstructor
public class RssReadCountDto {

  long read;
}