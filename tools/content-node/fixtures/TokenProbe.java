// The two token forms as the Java ContentService computes them (spec 033
// T020), for custom-interactors-store.spec.ts: an upload's,
// DigestUtils.md5DigestAsHex((name + content).getBytes(charset)) as
// CustomInteractorManager.getUserDataContainer computes it with the default
// charset, here for each charset the service might run with; and a custom
// PSICQUIC service's, "PSI-" + name.hashCode() * url.hashCode() after the
// "/" ParserUtils.processCustomPsicquic adds. Placeholder names only.
//
// Run with JDK 11 (11.0.33 wrote custom-interactors-tokens.tsv):
//   java TokenProbe.java > custom-interactors-tokens.tsv
import java.security.MessageDigest;

public class TokenProbe {
  static final String[][] UPLOADS = {
    {"placeholder", "P04637\tQ14204\n"},
    {"placeholder-é", "P04637\tQ14204 é中\n"},
    {"placeholder", "a\uD800bé中😀"},
  };
  static final String[][] SERVICES = {
    {"placeholder-psicquic", "http://127.0.0.1:41861/psicquic"},
    {"placeholder-psicquic", "http://127.0.0.1:41861/psicquic/"},
    {"", "https://example.org/psicquic/webservices/current/search/query"},
    {"placeholder é 😀", "https://example.org/a"},
    {"placeholder-service-with-a-longer-name", "https://example.org/psicquic/webservices/current/search/query/"},
  };

  public static void main(String[] args) throws Exception {
    for (String[] u : UPLOADS)
      for (String cs : new String[] {"UTF-8", "ISO-8859-1", "US-ASCII"})
        System.out.println("upload\t" + escape(u[0]) + "\t" + escape(u[1]) + "\t" + cs + "\t"
            + md5((u[0] + u[1]).getBytes(cs)));
    for (String[] s : SERVICES) {
      String url = s[1].endsWith("/") ? s[1] : s[1] + "/";
      System.out.println("psicquic\t" + escape(s[0]) + "\t" + escape(s[1]) + "\tPSI-"
          + (s[0].hashCode() * url.hashCode()));
    }
  }

  static String md5(byte[] bytes) throws Exception {
    StringBuilder out = new StringBuilder();
    for (byte b : MessageDigest.getInstance("MD5").digest(bytes)) out.append(String.format("%02x", b));
    return out.toString();
  }

  /** Each character outside printable ASCII as \\uXXXX, a tab as \\t, a newline as \\n. */
  static String escape(String text) {
    StringBuilder out = new StringBuilder();
    for (char c : text.toCharArray()) {
      if (c == '\t') out.append("\\t");
      else if (c == '\n') out.append("\\n");
      else if (c < 0x20 || c > 0x7e || c == '\\') out.append(String.format("\\u%04x", (int) c));
      else out.append(c);
    }
    return out.toString();
  }
}
