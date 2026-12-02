import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.commons.io.FilenameUtils;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * How content-service 7b9eceb's CustomInteractorManager reads an address it
 * is given, short of fetching it (spec 033 T023), on JDK 11 with the deployed
 * service's commons-io: for each line of the file (an address, its escapes
 * \n, \r, \t, \0, \\ and \\uXXXX read as JSON reads them), as JSON:
 *   url        new URL(address): its getFile, or the exception
 *   fileName   getFileNameFromURL: FilenameUtils.getName(new URL(address).getFile()),
 *              "" when the address is malformed, or the exception
 *   rewritten  getUserDataContainerFromURL's address: the file name, unless
 *              URLDecoder finds it encoded, replaced by its URLEncoder form
 *              (`+` as %20); or the exception
 *   fetchable  new URL(rewritten) then, as for an upload, or the exception
 *   registered new URL(address) then, unless its protocol contains "https",
 *              openConnection(), as a custom PSICQUIC registration does; or
 *              the exception
 */
public class UrlProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    ObjectMapper json = new ObjectMapper();
    List<Map<String, Object>> out = new ArrayList<>();
    for (String line : Files.readAllLines(Paths.get(a[0]), StandardCharsets.UTF_8)) {
      String address = json.readValue(line, String.class);
      Map<String, Object> row = new LinkedHashMap<>();
      row.put("address", address);
      try {
        row.put("url", new URL(address).getFile());
      } catch (Exception e) {
        row.put("url", e.toString());
      }
      String fileName;
      try {
        fileName = fileName(address);
        row.put("fileName", fileName);
      } catch (Exception e) {
        row.put("fileName", e.toString());
        out.add(row);
        continue;
      }
      try {
        String url = address;
        String decoded = URLDecoder.decode(fileName, "UTF-8");
        if (fileName.equals(decoded)) {
          String encoded = URLEncoder.encode(fileName, "UTF-8").replaceAll("\\+", "%20");
          url = url.replace(fileName, encoded);
        }
        row.put("rewritten", url);
        try {
          row.put("fetchable", new URL(url).toString());
        } catch (Exception e) {
          row.put("fetchable", e.toString());
        }
      } catch (Exception e) {
        row.put("rewritten", e.toString());
      }
      try {
        URL aux = new URL(address);
        if (!aux.getProtocol().contains("https")) aux.openConnection();
        row.put("registered", true);
      } catch (Exception e) {
        row.put("registered", e.toString());
      }
      out.add(row);
    }
    System.out.println(json.writerWithDefaultPrettyPrinter().writeValueAsString(out));
  }

  /** CustomInteractorManager.getFileNameFromURL. */
  static String fileName(String url) {
    String name = "";
    if (url != null && !url.isEmpty()) {
      try {
        name = FilenameUtils.getName((new URL(url)).getFile());
      } catch (MalformedURLException e) {
        /* Nothing here */
      }
    }
    return name;
  }
}
