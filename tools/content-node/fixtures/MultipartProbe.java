import java.io.*;
import java.lang.reflect.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.util.*;
import javax.servlet.ReadListener;
import javax.servlet.ServletInputStream;
import javax.servlet.http.HttpServletRequest;
import org.apache.commons.io.IOUtils;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.multipart.commons.CommonsMultipartResolver;

/**
 * How the deployed ContentService's multipart resolver reads a form upload
 * (spec 033 T023's review, T024), short of a running service: WebConfig's
 * `multipartResolver` bean (a CommonsMultipartResolver, setMaxUploadSize
 * 52428800) given a POST with the body's type, query and bytes as Tomcat
 * hands them on -- its parameters the query's alone, as Tomcat parses no
 * multipart body itself, and its character encoding UTF-8, as Spring Boot's
 * CharacterEncodingFilter forces it on every request before the resolver
 * reads one (so a part's headers are read as UTF-8, whatever the type's
 * `charset` says). Prints, one per line:
 *   multipart  isMultipart(request): whether DispatcherServlet resolves it
 *              before any mapping is chosen
 *   resolved   resolveMultipart(request): "ok", or the exception
 *   name       getParameterValues("name"), joined by "," as Spring joins a
 *              String parameter's values, or "null"
 *   file       getFile("file")'s original file name, or "null"
 *
 * Run on JDK 11 against the service's libraries and Tomcat's servlet API:
 * {@code java -cp '<WEB-INF>/lib/*:<tomcat>/lib/servlet-api.jar' MultipartProbe.java
 * <content type> <query or -> <body file>}.
 *
 * {@code MultipartProbe batch <cases file>} reads many requests, each three
 * lines of hexadecimal (the type, the query or empty for none, the body), and
 * prints one JSON object per request: `multipart`; `resolved` ("ok", or the
 * exception's `class` and `message`, the message Spring's handlers answer);
 * `name` (the values as above, or null); and `file`: null, or its original
 * file name (or the exception getOriginalFilename throws), its size, the
 * SHA-256 of its bytes, and the SHA-256 of its text as the controller reads
 * it (IOUtils.toString(stream, UTF_8)), as UTF-16BE (record-multipart.ts).
 */
public class MultipartProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    if (a[0].equals("batch")) {
      batch(a[1]);
      return;
    }
    String type = a[0];
    String query = a[1].equals("-") ? null : a[1];
    byte[] body = Files.readAllBytes(Paths.get(a[2]));
    CommonsMultipartResolver resolver = resolver();
    HttpServletRequest request = request(type, query, body);
    System.out.println("multipart " + resolver.isMultipart(request));
    MultipartHttpServletRequest resolved;
    try {
      resolved = resolver.resolveMultipart(request);
      System.out.println("resolved ok");
    } catch (Exception e) {
      System.out.println("resolved " + e);
      return;
    }
    String[] names = resolved.getParameterValues("name");
    System.out.println("name " + (names == null ? "null" : String.join(",", names)));
    System.out.println(
        "file " + (resolved.getFile("file") == null ? "null" : resolved.getFile("file").getOriginalFilename()));
    resolver.cleanupMultipart(resolved);
  }

  static CommonsMultipartResolver resolver() {
    CommonsMultipartResolver resolver = new CommonsMultipartResolver();
    resolver.setMaxUploadSize(52428800L);
    return resolver;
  }

  static void batch(String file) throws Exception {
    List<String> lines = Files.readAllLines(Paths.get(file), StandardCharsets.US_ASCII);
    PrintStream out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8");
    CommonsMultipartResolver resolver = resolver();
    for (int i = 0; i + 2 < lines.size(); i += 3) {
      String type = new String(hex(lines.get(i)), StandardCharsets.ISO_8859_1);
      String query = lines.get(i + 1).isEmpty() ? null : new String(hex(lines.get(i + 1)), StandardCharsets.ISO_8859_1);
      byte[] body = hex(lines.get(i + 2));
      HttpServletRequest request = request(type, query, body);
      StringBuilder json = new StringBuilder("{\"multipart\":").append(resolver.isMultipart(request));
      MultipartHttpServletRequest resolved = null;
      try {
        resolved = resolver.resolveMultipart(request);
        json.append(",\"resolved\":\"ok\"");
      } catch (Exception e) {
        json.append(",\"resolved\":").append(thrown(e));
      }
      if (resolved != null) {
        String[] names = resolved.getParameterValues("name");
        json.append(",\"name\":").append(names == null ? "null" : quote(String.join(",", names)));
        MultipartFile got = resolved.getFile("file");
        json.append(",\"file\":");
        if (got == null) json.append("null");
        else {
          json.append("{\"name\":");
          try {
            json.append(quote(got.getOriginalFilename()));
          } catch (RuntimeException e) {
            json.append(thrown(e));
          }
          byte[] bytes = got.getBytes();
          StringBuilder sha = new StringBuilder();
          for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) sha.append(String.format("%02x", b));
          String text = IOUtils.toString(got.getInputStream(), StandardCharsets.UTF_8);
          StringBuilder textSha = new StringBuilder();
          for (byte b : MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_16BE)))
            textSha.append(String.format("%02x", b));
          json.append(",\"size\":").append(bytes.length).append(",\"sha256\":\"").append(sha);
          json.append("\",\"text\":\"").append(textSha).append("\"}");
        }
        resolver.cleanupMultipart(resolved);
      }
      out.println(json.append('}'));
    }
  }

  static String thrown(Exception e) {
    return "{\"class\":" + quote(e.getClass().getName()) + ",\"message\":" + (e.getMessage() == null ? "null" : quote(e.getMessage())) + "}";
  }

  static byte[] hex(String text) {
    byte[] bytes = new byte[text.length() / 2];
    for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(text.substring(2 * i, 2 * i + 2), 16);
    return bytes;
  }

  /** A JSON string: every character outside printable ASCII escaped, lone surrogates among them. */
  static String quote(String text) {
    StringBuilder json = new StringBuilder("\"");
    for (char c : text.toCharArray()) {
      if (c == '"' || c == '\\') json.append('\\').append(c);
      else if (c >= 0x20 && c < 0x7f) json.append(c);
      else json.append(String.format("\\u%04x", (int) c));
    }
    return json.append('"').toString();
  }

  static HttpServletRequest request(String type, String query, byte[] body) {
    Map<String, String[]> parameters = new LinkedHashMap<>();
    if (query != null)
      for (String pair : query.split("&")) {
        int eq = pair.indexOf('=');
        String key = eq < 0 ? pair : pair.substring(0, eq);
        String value = eq < 0 ? "" : pair.substring(eq + 1);
        String[] was = parameters.getOrDefault(key, new String[0]);
        String[] now = Arrays.copyOf(was, was.length + 1);
        now[was.length] = value;
        parameters.put(key, now);
      }
    ByteArrayInputStream bytes = new ByteArrayInputStream(body);
    ServletInputStream input =
        new ServletInputStream() {
          public int read() { return bytes.read(); }
          public int read(byte[] b, int off, int len) { return bytes.read(b, off, len); }
          public boolean isFinished() { return bytes.available() == 0; }
          public boolean isReady() { return true; }
          public void setReadListener(ReadListener listener) {}
        };
    InvocationHandler handler =
        (proxy, method, args) -> {
          switch (method.getName()) {
            case "getMethod": return "POST";
            case "getContentType": return type;
            case "getCharacterEncoding": return "UTF-8";
            case "getContentLength": return body.length;
            case "getContentLengthLong": return (long) body.length;
            case "getInputStream": return input;
            case "getQueryString": return query;
            case "getParameterValues": return parameters.get((String) args[0]);
            case "getParameter": {
              String[] values = parameters.get((String) args[0]);
              return values == null ? null : values[0];
            }
            case "getParameterMap": return parameters;
            case "getParameterNames": return Collections.enumeration(parameters.keySet());
            case "getHeader":
              if ("content-type".equalsIgnoreCase((String) args[0])) return type;
              if ("content-length".equalsIgnoreCase((String) args[0])) return String.valueOf(body.length);
              return null;
            case "hashCode": return System.identityHashCode(proxy);
            case "equals": return proxy == args[0];
            case "toString": return "probe request";
            default: {
              Class<?> r = method.getReturnType();
              if (r == boolean.class) return false;
              if (r == int.class) return 0;
              if (r == long.class) return 0L;
              return null;
            }
          }
        };
    return (HttpServletRequest)
        Proxy.newProxyInstance(
            MultipartProbe.class.getClassLoader(), new Class<?>[] {HttpServletRequest.class}, handler);
  }
}
