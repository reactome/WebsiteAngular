import java.io.*;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.apache.commons.io.IOUtils;
import org.springframework.util.StreamUtils;

/**
 * Bytes as the Java ContentService decodes them (spec 033 T024's fourth
 * review), on JDK 11 with the service's commons-io: each input both as
 * {@code new String(bytes, charset)} (DiskFileItem.getString, a form field),
 * as {@code IOUtils.toString(stream, charset)} (the controller's read of an
 * uploaded file) and as Spring's {@code StreamUtils.copyToString(stream,
 * charset)} (StringHttpMessageConverter's read of a text/plain body),
 * malformed input replaced, as all three do. The last two read through an
 * InputStreamReader, whose JDK 11 StreamDecoder resets the decoder at the
 * end of the stream before decoding what is left: so they can differ from
 * the first.
 *
 * {@code java -cp '<WEB-INF>/lib/*' DecodeProbe <cases file>}: each line of
 * the file a charset name, a tab and the bytes in hexadecimal. Prints one
 * JSON object per line: {@code {"string": <units>, "stream": <units>,
 * "spring": <units>}}, each
 * the text's UTF-16 units as four hexadecimal digits apiece, or
 * {@code {"unsupported": true}} where the JVM has no such charset
 * (record-decoding.ts).
 *
 * {@code java ... DecodeProbe --enumerate <charset> <kind>}: every input of
 * a kind, in order, generated here (record-decoding.ts's multi-byte
 * survey): {@code 1}, every byte; {@code 2}, every two bytes; {@code 3-8f},
 * 8F and every two bytes after it; {@code 3-gb} and {@code 4-gb}, GB18030's
 * three- and four-byte sequences (81-FE, 30-39, 81-FE, 30-39). One line
 * each: the units as {@code new String} reads them, a tab, and the units
 * as a stream reads them where those differ (IOUtils and StreamUtils must
 * agree, or it stops).
 */
public class DecodeProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    if (a[0].equals("--enumerate")) {
      enumerate(Charset.forName(a[1]), a[2]);
      return;
    }
    List<String> lines = Files.readAllLines(Paths.get(a[0]), StandardCharsets.US_ASCII);
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, "US-ASCII");
    for (String line : lines) {
      int tab = line.indexOf('\t');
      String name = line.substring(0, tab);
      byte[] bytes = hex(line.substring(tab + 1));
      Charset charset;
      try {
        charset = Charset.forName(name);
      } catch (Exception e) {
        out.println("{\"unsupported\":true}");
        continue;
      }
      String string = new String(bytes, charset);
      String stream = IOUtils.toString(new ByteArrayInputStream(bytes), charset);
      String spring = StreamUtils.copyToString(new ByteArrayInputStream(bytes), charset);
      out.println(
          "{\"string\":\"" + units(string) + "\",\"stream\":\"" + units(stream) + "\",\"spring\":\"" + units(spring) + "\"}");
    }
  }

  static void enumerate(Charset charset, String kind) throws IOException {
    PrintStream out = new PrintStream(new BufferedOutputStream(new FileOutputStream(FileDescriptor.out), 1 << 20), false, "US-ASCII");
    int[][] ranges;
    switch (kind) {
      case "1": ranges = new int[][] {{0, 255}}; break;
      case "2": ranges = new int[][] {{0, 255}, {0, 255}}; break;
      case "3-8f": ranges = new int[][] {{0x8f, 0x8f}, {0, 255}, {0, 255}}; break;
      case "3-gb": ranges = new int[][] {{0x81, 0xfe}, {0x30, 0x39}, {0x81, 0xfe}}; break;
      case "4-gb": ranges = new int[][] {{0x81, 0xfe}, {0x30, 0x39}, {0x81, 0xfe}, {0x30, 0x39}}; break;
      default: throw new IllegalArgumentException(kind);
    }
    byte[] bytes = new byte[ranges.length];
    int[] at = new int[ranges.length];
    for (int i = 0; i < ranges.length; i++) at[i] = ranges[i][0];
    while (true) {
      for (int i = 0; i < ranges.length; i++) bytes[i] = (byte) at[i];
      String string = new String(bytes, charset);
      String stream = IOUtils.toString(new ByteArrayInputStream(bytes), charset);
      String spring = StreamUtils.copyToString(new ByteArrayInputStream(bytes), charset);
      if (!spring.equals(stream)) throw new IllegalStateException("IOUtils and StreamUtils differ");
      out.print(units(string));
      if (!stream.equals(string)) out.print("\t" + units(stream));
      out.print('\n');
      int i = ranges.length - 1;
      while (i >= 0 && at[i] == ranges[i][1]) {
        at[i] = ranges[i][0];
        i--;
      }
      if (i < 0) break;
      at[i]++;
    }
    out.flush();
  }

  static byte[] hex(String text) {
    byte[] bytes = new byte[text.length() / 2];
    for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
    return bytes;
  }

  static String units(String text) {
    StringBuilder hex = new StringBuilder();
    for (char c : text.toCharArray())
      for (int shift = 12; shift >= 0; shift -= 4) hex.append(Character.forDigit((c >> shift) & 0xf, 16));
    return hex.toString();
  }
}
