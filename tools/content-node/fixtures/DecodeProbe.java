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
 */
public class DecodeProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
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

  static byte[] hex(String text) {
    byte[] bytes = new byte[text.length() / 2];
    for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
    return bytes;
  }

  static String units(String text) {
    StringBuilder hex = new StringBuilder();
    for (char c : text.toCharArray()) hex.append(String.format("%04x", (int) c));
    return hex.toString();
  }
}
