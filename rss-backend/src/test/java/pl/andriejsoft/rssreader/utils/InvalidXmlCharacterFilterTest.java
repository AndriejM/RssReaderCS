package pl.andriejsoft.rssreader.utils;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;

/**
 * DEF-74: {@code read(byte[], off, len)} обязан конвертировать ровно те байты, которые ридер
 * положил в окно {@code [off, off + n)}, и не трогать ничего за его пределами. Текущий StAX-ридер
 * просит данные с {@code off = 0}, поэтому на живых телах дефект не проявлялся — эти тесты
 * фиксируют контракт {@code InputStream} для любого ридера.
 */
class InvalidXmlCharacterFilterTest {

  private static final byte VALID = 0x7F; // байт, который convert() не трогает

  @Test
  void readWithOffsetConvertsExactlyTheRequestedWindow() throws IOException {
    byte[] buffer = filled(VALID);

    int n = filtered(new byte[] {0x02, 0x03, 0x04, 0x05}).read(buffer, 3, 4);

    assertThat(n).isEqualTo(4);
    assertWindow(buffer, 3, 7, (byte) 32, (byte) 32, (byte) 32, (byte) 32);
    assertWindow(buffer, 0, 3, VALID, VALID, VALID);
    assertWindow(buffer, 7, 8, VALID);
  }

  @Test
  void readWithOffsetLeavesControlBytesOutsideWindowUntouched() throws IOException {
    // Зеркальный случай: сами данные чистые, а буфер снаружи окна заполнен управляющими
    // байтами — старый код приводил к пробелу ровно их (b[i] вместо b[off + i]).
    byte[] buffer = filled((byte) 0x01);

    int n = filtered(new byte[] {'A', 'B', 'C', 'D'}).read(buffer, 2, 4);

    assertThat(n).isEqualTo(4);
    assertWindow(buffer, 2, 6, (byte) 'A', (byte) 'B', (byte) 'C', (byte) 'D');
    assertWindow(buffer, 0, 2, (byte) 0x01, (byte) 0x01);
    assertWindow(buffer, 6, 8, (byte) 0x01, (byte) 0x01);
  }

  @Test
  void partialReadWithOffsetConvertsOnlyActuallyReadBytes() throws IOException {
    byte[] buffer = filled(VALID);

    // Окно [3, 8) помещается в массив (off + len ≤ b.length — контракт InputStream),
    // но в потоке лишь 2 байта, поэтому ридер вернёт меньше запрошенного.
    int n = filtered(new byte[] {0x1F, 'X'}).read(buffer, 3, 5);

    assertThat(n).isEqualTo(2);
    assertWindow(buffer, 3, 5, (byte) 32, (byte) 'X');
    assertWindow(buffer, 0, 3, VALID, VALID, VALID);
    assertWindow(buffer, 5, 8, VALID, VALID, VALID);
  }

  @Test
  void singleByteReadStillConvertsControlCharacters() throws IOException {
    InputStream stream = filtered(new byte[] {0x00, 0x01, 'A', 0x1F, 0x7F});

    assertThat(stream.read()).isEqualTo(0x00); // NUL — валидный символ, convert() его не трогает
    assertThat(stream.read()).isEqualTo(32);
    assertThat(stream.read()).isEqualTo((int) 'A');
    assertThat(stream.read()).isEqualTo(32);
    assertThat(stream.read()).isEqualTo(0x7F);
    assertThat(stream.read()).isEqualTo(-1);
  }

  @Test
  void bulkReadFromZeroOffsetStillConverts() throws IOException {
    // Путь, которым сейчас реально пользуется StAX (off = 0): правка не должна менять его поведение.
    byte[] body = "<a>\u0001</a>".getBytes(StandardCharsets.UTF_8);
    byte[] expected = body.clone();
    expected[3] = 32;
    byte[] buffer = filled(VALID);

    int n = filtered(body).read(buffer, 0, buffer.length);

    assertThat(n).isEqualTo(body.length);
    assertWindow(buffer, 0, n, expected);
  }

  @Test
  void endOfStreamReturnsMinusOneWithoutTouchingTheBuffer() throws IOException {
    byte[] buffer = filled(VALID);
    InputStream stream = filtered(new byte[] {'A'});

    assertThat(stream.read(buffer, 2, 4)).isEqualTo(1);
    assertThat(stream.read(buffer, 2, 4)).isEqualTo(-1);
    assertWindow(buffer, 0, 8, VALID, VALID, (byte) 'A', VALID, VALID, VALID, VALID, VALID);
  }

  private static InputStream filtered(byte[] body) {
    return new InvalidXmlCharacterFilter().filter(new ByteArrayInputStream(body));
  }

  private static byte[] filled(byte value) {
    byte[] buffer = new byte[8];
    Arrays.fill(buffer, value);
    return buffer;
  }

  private static void assertWindow(byte[] buffer, int from, int to, byte... expected) {
    byte[] actual = Arrays.copyOfRange(buffer, from, to);
    assertThat(Arrays.equals(actual, expected))
        .as("buffer[%d, %d) = %s, expected %s", from, to, Arrays.toString(actual),
            Arrays.toString(expected))
        .isTrue();
  }
}