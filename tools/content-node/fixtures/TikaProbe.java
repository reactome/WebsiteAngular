import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.apache.tika.detect.DefaultDetector;
import org.apache.tika.detect.Detector;
import org.apache.tika.detect.MagicDetector;
import org.apache.tika.io.TikaInputStream;
import org.apache.tika.metadata.Metadata;
import org.apache.tika.mime.MimeTypes;

/**
 * The content sniffing of content-service 7b9eceb's CustomInteractorManager
 * (tika-core 2.0.0's DefaultDetector over MimeTypes.getDefaultMimeTypes()),
 * for spec 033 T023, run on JDK 11 against the deployed service's tika-core.
 *
 *   dump              Tika's magics, in the order MimeTypes tries them, as
 *                     JSON: each one's type, priority and clause, each match
 *                     as MagicDetector holds it (its pattern and mask, the
 *                     offsets, whether a regular expression or a string
 *                     ignoring case). snapshot-tika-magic.ts writes it out.
 *   verdicts <file>   For each line of the file (bytes in base64), the type
 *                     the service's detector gives, as the service asks it:
 *                     detectMimeType(TikaInputStream.get(stream)), one a line.
 */
public class TikaProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    if (a[0].equals("dump")) dump();
    else verdicts(Paths.get(a[1]));
  }

  static void verdicts(Path file) throws IOException {
    StringBuilder out = new StringBuilder();
    for (String line : Files.readAllLines(file, StandardCharsets.US_ASCII)) {
      byte[] bytes = Base64.getDecoder().decode(line.trim());
      Detector detector = new DefaultDetector(MimeTypes.getDefaultMimeTypes());
      try (TikaInputStream stream = TikaInputStream.get(new ByteArrayInputStream(bytes))) {
        out.append(detector.detect(stream, new Metadata()).toString()).append('\n');
      }
    }
    System.out.print(out);
  }

  static Object field(Object owner, Class<?> type, String name) throws ReflectiveOperationException {
    Field f = type.getDeclaredField(name);
    f.setAccessible(true);
    return f.get(owner);
  }

  static void dump() throws Exception {
    MimeTypes types = MimeTypes.getDefaultMimeTypes();
    List<?> magics = (List<?>) field(types, MimeTypes.class, "magics");
    Class<?> magic = Class.forName("org.apache.tika.mime.Magic");
    StringBuilder out = new StringBuilder("{\"magics\":[\n");
    boolean first = true;
    for (Object m : magics) {
      if (!first) out.append(",\n");
      first = false;
      Object type = field(m, magic, "type");
      out.append("{\"type\":").append(quote(type.toString()))
          .append(",\"priority\":").append(field(m, magic, "priority"))
          .append(",\"clause\":");
      clause(field(m, magic, "clause"), out);
      out.append('}');
    }
    out.append("\n]}\n");
    System.out.print(out);
  }

  static void clause(Object c, StringBuilder out) throws Exception {
    String name = c.getClass().getSimpleName();
    switch (name) {
      case "AndClause": {
        Object[] clauses = (Object[]) field(c, c.getClass(), "clauses");
        list("and", Arrays.asList(clauses), out);
        return;
      }
      case "OrClause":
        list("or", (List<?>) field(c, c.getClass(), "clauses"), out);
        return;
      case "MinShouldMatchClause": {
        out.append("{\"min\":").append(field(c, c.getClass(), "min")).append(",\"of\":[");
        List<?> clauses = (List<?>) field(c, c.getClass(), "clauses");
        for (int i = 0; i < clauses.size(); i++) {
          if (i > 0) out.append(',');
          clause(clauses.get(i), out);
        }
        out.append("]}");
        return;
      }
      case "MagicMatch": {
        Method get = c.getClass().getDeclaredMethod("getDetector");
        get.setAccessible(true);
        MagicDetector d = (MagicDetector) get.invoke(c);
        byte[] pattern = (byte[]) field(d, MagicDetector.class, "pattern");
        byte[] mask = (byte[]) field(d, MagicDetector.class, "mask");
        boolean regex = (Boolean) field(d, MagicDetector.class, "isRegex");
        out.append("{\"match\":").append(quote(field(d, MagicDetector.class, "type").toString()))
            .append(",\"begin\":").append(field(d, MagicDetector.class, "offsetRangeBegin"))
            .append(",\"end\":").append(field(d, MagicDetector.class, "offsetRangeEnd"))
            .append(",\"length\":").append(field(d, MagicDetector.class, "length"))
            .append(",\"ignoreCase\":").append(field(d, MagicDetector.class, "isStringIgnoreCase"));
        if (regex) out.append(",\"regex\":").append(quote(new String(pattern, StandardCharsets.UTF_8)));
        else out.append(",\"pattern\":\"").append(hex(pattern)).append("\",\"mask\":\"").append(hex(mask)).append('"');
        out.append('}');
        return;
      }
      default:
        throw new IllegalStateException("a clause of an unknown kind: " + name);
    }
  }

  static void list(String key, List<?> clauses, StringBuilder out) throws Exception {
    out.append("{\"").append(key).append("\":[");
    for (int i = 0; i < clauses.size(); i++) {
      if (i > 0) out.append(',');
      clause(clauses.get(i), out);
    }
    out.append("]}");
  }

  static String hex(byte[] bytes) {
    StringBuilder b = new StringBuilder();
    for (byte x : bytes) b.append(String.format("%02x", x & 0xff));
    return b.toString();
  }

  static String quote(String s) {
    StringBuilder b = new StringBuilder("\"");
    for (char ch : s.toCharArray()) {
      if (ch == '"' || ch == '\\') b.append('\\').append(ch);
      else if (ch < 0x20 || ch > 0x7e) b.append(String.format("\\u%04x", (int) ch));
      else b.append(ch);
    }
    return b.append('"').toString();
  }
}
