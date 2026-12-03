package pl.andriejsoft.rssreader.exception;

/**
 * The record an endpoint was asked to work with does not exist. Answered as
 * {@code 404 Not Found} rather than as a server failure (DEF-27).
 */
public class ResourceNotFoundException extends RssReaderException {

  public ResourceNotFoundException(String message) {
    super(message);
  }

  public ResourceNotFoundException(String message, Throwable cause) {
    super(message, cause);
  }
}
