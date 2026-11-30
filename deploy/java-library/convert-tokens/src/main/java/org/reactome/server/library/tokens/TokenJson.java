package org.reactome.server.library.tokens;

import com.googlecode.concurrenttrees.radix.RadixTree;
import org.reactome.server.interactors.model.CustomPsicquicResource;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.custom.TreeInteraction;
import org.reactome.server.interactors.tuple.model.Summary;
import org.reactome.server.interactors.tuple.model.TupleResult;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * A stored object as contracts/token-store.md writes it: format 1, of kind "pairs" (an upload's
 * {@link TupleResult}) or "psicquic" (a {@link CustomPsicquicResource}).
 *
 * <p>Every field of the classes the files name is written, or the token fails: the object holds nothing the file
 * leaves out, and nothing goes in that node's store would refuse to read ({@code custom-interactors-store.ts}).
 *
 * <p>{@code byIdentifier} is the stored tree's sets, each as Java iterates it once read back from the file: Kryo
 * makes each set again at its own capacity, so this can differ from the order the set had when it was written.
 * {@code pairs} holds each stored {@link TreeInteraction} once, in the order first met there: one object under
 * several identifiers is one pair, and two equal ones (A-B and B-A) are two.
 */
final class TokenJson {

    private TokenJson() {
    }

    static String of(String token, Object stored) throws ReflectiveOperationException {
        if (stored instanceof TupleResult) return pairs(token, (TupleResult) stored);
        if (stored instanceof CustomPsicquicResource) return psicquic(token, (CustomPsicquicResource) stored);
        throw new UnconvertibleTokenException("neither an upload nor a custom PSICQUIC service");
    }

    private static String psicquic(String token, CustomPsicquicResource stored) {
        Summary summary = summary(token, stored.getSummary());
        if (summary.getInteractors() != null || summary.getInteractions() != null || summary.getFileName() != null)
            throw new UnconvertibleTokenException("a custom PSICQUIC service's summary with an upload's fields");
        String url = stored.getUrl();
        if (url == null) throw new UnconvertibleTokenException("a custom PSICQUIC service with no address");
        StringBuilder json = new StringBuilder("{\"format\":1,\"kind\":\"psicquic\",\"summary\":{\"token\":");
        string(json, summary.getToken()).append(",\"name\":");
        string(json, summary.getName()).append("},\"url\":");
        return string(json, url).append('}').toString();
    }

    @SuppressWarnings("unchecked")
    private static String pairs(String token, TupleResult stored) throws ReflectiveOperationException {
        Summary summary = summary(token, stored.getSummary());
        CustomResource resource = stored.getCustomResource();
        if (resource == null) throw new UnconvertibleTokenException("an upload with no pairs");
        RadixTree<Set<?>> tree = (RadixTree<Set<?>>) field(CustomResource.class, "tree").get(resource);

        Map<TreeInteraction, Integer> index = new IdentityHashMap<>();
        List<TreeInteraction> pairs = new ArrayList<>();
        StringBuilder byIdentifier = new StringBuilder("{");
        for (CharSequence key : tree.getKeysStartingWith("")) {
            if (byIdentifier.length() > 1) byIdentifier.append(',');
            string(byIdentifier, key.toString()).append(":[");
            String separator = "";
            for (Object element : tree.getValueForExactKey(key)) {
                if (!(element instanceof TreeInteraction))
                    throw new UnconvertibleTokenException("a stored set holding something not a pair");
                TreeInteraction pair = (TreeInteraction) element;
                Integer at = index.get(pair);
                if (at == null) {
                    at = pairs.size();
                    index.put(pair, at);
                    pairs.add(pair);
                }
                byIdentifier.append(separator).append(at);
                separator = ",";
            }
            byIdentifier.append(']');
        }
        byIdentifier.append('}');

        StringBuilder json = new StringBuilder("{\"format\":1,\"kind\":\"pairs\",\"summary\":{\"token\":");
        string(json, summary.getToken());
        if (summary.getInteractors() != null) json.append(",\"interactors\":").append(summary.getInteractors());
        if (summary.getInteractions() != null) json.append(",\"interactions\":").append(summary.getInteractions());
        json.append(",\"fileName\":");
        string(json, summary.getFileName()).append(",\"name\":");
        string(json, summary.getName()).append("},\"warnings\":");
        strings(json, stored.getWarningMessages()).append(",\"pairs\":[");
        for (int i = 0; i < pairs.size(); i++) {
            TreeInteraction pair = pairs.get(i);
            if (pair.getIdA() == null || pair.getIdB() == null)
                throw new UnconvertibleTokenException("a pair without both identifiers");
            if (i > 0) json.append(',');
            json.append("{\"idA\":");
            string(json, pair.getIdA()).append(",\"aliasA\":");
            string(json, pair.getAliasA()).append(",\"idB\":");
            string(json, pair.getIdB()).append(",\"aliasB\":");
            string(json, pair.getAliasB()).append(",\"confidence\":");
            score(json, pair.getScore()).append(",\"evidence\":");
            strings(json, pair.getEvidence()).append('}');
        }
        return json.append("],\"byIdentifier\":").append(byIdentifier).append('}').toString();
    }

    /** The summary, which must be there, name the token its file is named for, and have a name. */
    private static Summary summary(String token, Summary summary) {
        if (summary == null) throw new UnconvertibleTokenException("no summary");
        if (!token.equals(summary.getToken()))
            throw new UnconvertibleTokenException("a summary naming another token");
        if (summary.getName() == null) throw new UnconvertibleTokenException("a summary with no name");
        return summary;
    }

    private static Field field(Class<?> type, String name) throws NoSuchFieldException {
        Field field = type.getDeclaredField(name);
        field.setAccessible(true);
        return field;
    }

    /**
     * A double as the contract keeps it: what JSON has no number for as the string Jackson writes in Java's
     * answers, negative zero as "-0.0" (JSON.stringify would lose its sign), any other as Double.toString writes
     * it, which reads back as the same double.
     */
    static StringBuilder score(StringBuilder json, double score) {
        if (Double.isNaN(score)) return json.append("\"NaN\"");
        if (score == Double.POSITIVE_INFINITY) return json.append("\"Infinity\"");
        if (score == Double.NEGATIVE_INFINITY) return json.append("\"-Infinity\"");
        if (Double.doubleToRawLongBits(score) == Long.MIN_VALUE) return json.append("\"-0.0\"");
        return json.append(score);
    }

    /** A list of strings, none of them null; no list is an empty one, as Java's answers treat it. */
    private static StringBuilder strings(StringBuilder json, List<String> list) {
        json.append('[');
        if (list != null) {
            String separator = "";
            for (String text : list) {
                if (text == null) throw new UnconvertibleTokenException("a list holding no text");
                string(json.append(separator), text);
                separator = ",";
            }
        }
        return json.append(']');
    }

    /**
     * A JSON string, or null. Quotes, backslashes and control characters are escaped, and so is a lone
     * surrogate, which UTF-8 cannot write and JSON.parse reads back as itself; everything else is written as it
     * is, the file being UTF-8.
     */
    static StringBuilder string(StringBuilder json, String text) {
        if (text == null) return json.append("null");
        json.append('"');
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '"' || c == '\\') {
                json.append('\\').append(c);
            } else if (c < 0x20) {
                unicode(json, c);
            } else if (Character.isHighSurrogate(c) && i + 1 < text.length()
                    && Character.isLowSurrogate(text.charAt(i + 1))) {
                json.append(c).append(text.charAt(++i));
            } else if (Character.isSurrogate(c)) {
                unicode(json, c);
            } else {
                json.append(c);
            }
        }
        return json.append('"');
    }

    private static void unicode(StringBuilder json, char c) {
        json.append(String.format("\\u%04x", (int) c));
    }
}
