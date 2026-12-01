import com.esotericsoftware.kryo.Kryo;
import com.esotericsoftware.kryo.io.Input;
import com.esotericsoftware.kryo.io.Output;
import com.esotericsoftware.kryo.serializers.FieldSerializer;
import com.esotericsoftware.kryo.util.DefaultInstantiatorStrategy;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.googlecode.concurrenttrees.radix.RadixTree;
import org.apache.commons.io.IOUtils;
import org.objenesis.strategy.StdInstantiatorStrategy;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.custom.TreeInteraction;
import org.reactome.server.interactors.tuple.model.TupleResult;
import org.reactome.server.interactors.tuple.util.ParserUtils;
import java.io.*;
import java.lang.reflect.Field;
import java.nio.charset.*;
import java.nio.file.*;
import java.util.*;

/**
 * An upload as content-service 7b9eceb stores it and reads it back: parsed by
 * ParserUtils, written with TupleManager.saveToken's Kryo set-up and read with
 * readToken's (into memory, not a file), then the stored CustomResource as
 * the token read sees it, key by key, each key's set in the order it is read
 * back, beside its order as written (spec 033 T023). Args: file (read as
 * UTF-8), name.
 */
public class ReadBackProbe {
  public static void main(String[] a) throws Exception {
    if (Runtime.version().feature() != 11) throw new IllegalStateException("not JDK 11: " + Runtime.version());
    String content = new String(Files.readAllBytes(Paths.get(a[0])), StandardCharsets.UTF_8);
    TupleResult written = ParserUtils.getUserDataContainer(a[1], null, IOUtils.toInputStream(content, StandardCharsets.UTF_8));
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    Output output = new Output(bytes);
    kryo().writeClassAndObject(output, written);
    output.close();
    TupleResult read = (TupleResult) kryo().readClassAndObject(new Input(new ByteArrayInputStream(bytes.toByteArray())));
    Map<String, Object> out = new LinkedHashMap<>();
    out.put("readBack", store(read.getCustomResource()));
    out.put("written", store(written.getCustomResource()));
    System.out.println(new ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(out));
  }

  /** TupleManager's Kryo, as saveToken and readToken make it. */
  static Kryo kryo() throws Exception {
    Kryo kryo = new Kryo();
    kryo.setRegistrationRequired(false);
    kryo.setReferences(true);
    kryo.setInstantiatorStrategy(new DefaultInstantiatorStrategy(new StdInstantiatorStrategy()));
    Class<?> adapter = Class.forName("com.googlecode.concurrenttrees.radix.node.util.AtomicReferenceArrayListAdapter");
    @SuppressWarnings({"unchecked", "rawtypes"})
    FieldSerializer serializer = new FieldSerializer(kryo, adapter);
    kryo.register(adapter, serializer);
    return kryo;
  }

  /** Each key the tree holds, in key order, with its set's pairs as "A B" in iteration order. */
  @SuppressWarnings("unchecked")
  static Map<String, List<String>> store(CustomResource resource) throws Exception {
    Field f = CustomResource.class.getDeclaredField("tree");
    f.setAccessible(true);
    RadixTree<Set<TreeInteraction>> tree = (RadixTree<Set<TreeInteraction>>) f.get(resource);
    TreeMap<String, List<String>> keys = new TreeMap<>();
    for (CharSequence key : tree.getKeysStartingWith("")) {
      List<String> list = new ArrayList<>();
      for (TreeInteraction t : tree.getValueForExactKey(key)) list.add(t.getIdA() + " " + t.getIdB());
      keys.put(key.toString(), list);
    }
    return keys;
  }
}
