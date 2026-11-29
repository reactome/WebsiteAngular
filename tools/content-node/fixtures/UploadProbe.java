import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.googlecode.concurrenttrees.radix.RadixTree;
import org.apache.commons.io.IOUtils;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.custom.TreeInteraction;
import org.reactome.server.interactors.tuple.exception.ParserException;
import org.reactome.server.interactors.tuple.exception.TupleParserException;
import org.reactome.server.interactors.tuple.model.TupleResult;
import org.reactome.server.interactors.tuple.util.ParserUtils;
import org.springframework.util.DigestUtils;
import java.io.*;
import java.lang.reflect.Field;
import java.nio.charset.*;
import java.nio.file.*;
import java.util.*;

/**
 * An upload as content-service 7b9eceb's CustomInteractorManager parses it,
 * without storing it: the token (MD5 of name + content), ParserUtils on the
 * content, the answer as the service's Jackson writes it (NON_EMPTY), or the
 * exception; then the stored CustomResource, key by key, each key's set in
 * its own iteration order. Args: file (read as UTF-8), name, fileName or "-".
 */
public class UploadProbe {
  public static void main(String[] a) throws Exception {
    String content = new String(Files.readAllBytes(Paths.get(a[0])), StandardCharsets.UTF_8);
    String name = a[1];
    String fileName = a[2].equals("-") ? null : a[2];
    ObjectMapper mapper = new ObjectMapper();
    mapper.setSerializationInclusion(JsonInclude.Include.NON_EMPTY);
    Map<String, Object> out = new LinkedHashMap<>();
    String token = DigestUtils.md5DigestAsHex((name + content).getBytes());
    try {
      InputStream is = IOUtils.toInputStream(content, Charset.defaultCharset());
      TupleResult result = ParserUtils.getUserDataContainer(name, fileName, is);
      result.getSummary().setToken(token);
      out.put("status", 200);
      out.put("body", mapper.writeValueAsString(result));
      out.put("store", store(result.getCustomResource()));
    } catch (TupleParserException e) {
      out.put("status", 400);
      out.put("messages", e.getErrorMessages());
    } catch (ParserException e) {
      out.put("status", 400);
      out.put("message", e.getMessage());
    } catch (RuntimeException e) {
      out.put("exception", e.getClass().getName());
      out.put("message", e.getMessage());
    }
    System.out.println(new ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(out));
  }

  @SuppressWarnings("unchecked")
  static Map<String, List<Map<String, Object>>> store(CustomResource resource) throws Exception {
    Field f = CustomResource.class.getDeclaredField("tree");
    f.setAccessible(true);
    RadixTree<Set<TreeInteraction>> tree = (RadixTree<Set<TreeInteraction>>) f.get(resource);
    TreeMap<String, List<Map<String, Object>>> keys = new TreeMap<>();
    for (CharSequence key : tree.getKeysStartingWith("")) {
      List<Map<String, Object>> list = new ArrayList<>();
      for (TreeInteraction t : tree.getValueForExactKey(key)) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("idA", t.getIdA()); m.put("aliasA", t.getAliasA());
        m.put("idB", t.getIdB()); m.put("aliasB", t.getAliasB());
        m.put("score", Double.toString(t.getScore()));
        m.put("evidence", t.getEvidence());
        list.add(m);
      }
      keys.put(key.toString(), list);
    }
    return keys;
  }
}
