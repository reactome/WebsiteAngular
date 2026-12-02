import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import psidev.psi.mi.tab.PsimiTabReader;
import java.nio.file.*;
import java.util.*;

/**
 * psimitab-later-columns.json's lines, each judged by psimitab 1.8.6's
 * PsimiTabReader as an upload's detection reads it (interactor-core's
 * PsimiTabParser calls readLine(String) on each line): "true" when the line
 * is read, "false" when anything is thrown. Each line is the first line of
 * custom-interactors/psimitab-27.txt with "-" up to 46 columns, cut or
 * extended (with empty columns) to its "length", its "columns" (numbered
 * from 1) set. Args: the table, the corpus file the lines start from.
 */
public class MitabLineProbe {
  public static void main(String[] a) throws Exception {
    JsonNode table = new ObjectMapper().readTree(Files.readAllBytes(Paths.get(a[0])));
    String first = new String(Files.readAllBytes(Paths.get(a[1])), "UTF-8").split("\n")[0];
    List<String> base = new ArrayList<>(Arrays.asList(first.split("\t")));
    while (base.size() < 46) base.add("-");
    StringBuilder out = new StringBuilder();
    for (JsonNode entry : table.get("lines")) {
      int length = entry.has("length") ? entry.get("length").asInt() : 46;
      List<String> line = new ArrayList<>(base.subList(0, Math.min(length, 46)));
      while (line.size() < length) line.add("");
      Iterator<Map.Entry<String, JsonNode>> columns = entry.get("columns").fields();
      while (columns.hasNext()) {
        Map.Entry<String, JsonNode> c = columns.next();
        line.set(Integer.parseInt(c.getKey()) - 1, c.getValue().asText());
      }
      boolean read;
      try { new PsimiTabReader().readLine(String.join("\t", line)); read = true; } catch (Throwable e) { read = false; }
      out.append(read).append('\n');
    }
    System.out.print(out);
  }
}
