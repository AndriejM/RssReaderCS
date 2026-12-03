package pl.andriejsoft.rssreader.exception;

/**
 * A request that is well formed but conflicts with the state of the data — deleting the
 * profile the application is currently using, for example. The client could have avoided
 * it, so it is answered as {@code 409 Conflict} with the message and nothing else
 * (DEF-27).
 */
public class BusinessRuleException extends RssReaderException {

  public BusinessRuleException(String message) {
    super(message);
  }

  public BusinessRuleException(String message, Throwable cause) {
    super(message, cause);
  }
}
