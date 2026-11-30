import java.io.*;
import java.lang.reflect.*;
import java.nio.file.*;
import java.util.*;
import javax.servlet.ReadListener;
import javax.servlet.ServletInputStream;
import javax.servlet.http.HttpServletRequest;
import org.springframework.web.multipart.MultipartHttpServletRequest;
import org.springframework.web.multipart.commons.CommonsMultipartResolver;

/**
 * How the deployed ContentService's multipart resolver reads a form upload
 * (spec 033 T023's review), short of a running service: WebConfig's
 * `multipartResolver` bean (a CommonsMultipartResolver, setMaxUploadSize
 * 52428800) given a POST with the body's type, query and bytes as Tomcat
 * hands them on -- its parameters the query's alone, as Tomcat parses no
 * multipart body itself. Prints, one per line:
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
 */
public class MultipartProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    String type = a[0];
    String query = a[1].equals("-") ? null : a[1];
    byte[] body = Files.readAllBytes(Paths.get(a[2]));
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
    HttpServletRequest request =
        (HttpServletRequest)
            Proxy.newProxyInstance(
                MultipartProbe.class.getClassLoader(), new Class<?>[] {HttpServletRequest.class}, handler);
    CommonsMultipartResolver resolver = new CommonsMultipartResolver();
    resolver.setMaxUploadSize(52428800L);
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
  }
}
