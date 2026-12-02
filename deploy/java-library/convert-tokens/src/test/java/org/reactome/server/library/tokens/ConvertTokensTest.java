package org.reactome.server.library.tokens;

import com.esotericsoftware.kryo.Kryo;
import com.esotericsoftware.kryo.io.Input;
import com.esotericsoftware.kryo.serializers.FieldSerializer;
import com.esotericsoftware.kryo.util.DefaultInstantiatorStrategy;
import com.fasterxml.jackson.core.json.JsonWriteFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.googlecode.concurrenttrees.radix.RadixTree;
import com.googlecode.concurrenttrees.radix.node.util.AtomicReferenceArrayListAdapter;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.objenesis.strategy.StdInstantiatorStrategy;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.custom.TreeInteraction;
import org.reactome.server.interactors.tuple.model.CustomInteraction;
import org.reactome.server.interactors.tuple.model.TupleResult;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The token conversion over a store written as the Java service writes one (TokenCorpus).
 *
 * <p>Its files are compared byte for byte with {@code src/test/resources/convert-tokens/expected/}, each
 * converted token's {@code <token>.json} ({@code -Dconvert-tokens.update=true} writes them afresh). Beside them,
 * {@code java-answers.json} is the deployed service's own answer to a token read of each identifier, written by
 * {@code probe/TokenReadProbe.java} with the service's classes from this store; this test's {@link #answer} must
 * give the same, and node's spec ({@code deploy/java-library/convert-tokens.spec.ts}) reads the converted files
 * with node's store and checks it answers the same.
 */
class ConvertTokensTest {

    private static final Path RESOURCES = Path.of("src/test/resources/convert-tokens");
    private static final boolean UPDATE = Boolean.getBoolean("convert-tokens.update");
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir
    Path store;

    private int status;
    private String out;
    private String err;

    @BeforeEach
    void convert() throws Exception {
        TokenCorpus.write(store);
        ByteArrayOutputStream outBytes = new ByteArrayOutputStream();
        ByteArrayOutputStream errBytes = new ByteArrayOutputStream();
        status = ConvertTokens.run(new String[]{store.toString()},
                new PrintStream(outBytes, true, StandardCharsets.UTF_8), new PrintStream(errBytes, true, StandardCharsets.UTF_8));
        out = outBytes.toString(StandardCharsets.UTF_8);
        err = errBytes.toString(StandardCharsets.UTF_8);
    }

    @Test
    void reportsCountsAndEachFailuresTokenAndClass() throws IOException {
        List<String> failures = new ArrayList<>(List.of(
                TokenCorpus.UNREADABLE + " com.esotericsoftware.kryo.KryoException",
                TokenCorpus.TRUNCATED + " com.esotericsoftware.kryo.io.KryoBufferUnderflowException",
                TokenCorpus.NOT_STORED_CLASS + " org.reactome.server.library.tokens.UnconvertibleTokenException",
                TokenCorpus.ALREADY_CONVERTED + " java.nio.file.FileAlreadyExistsException",
                "not-a-token.bin not a token's name",
                TokenCorpus.ANOTHER_TOKENS + " org.reactome.server.library.tokens.UnconvertibleTokenException",
                TokenCorpus.NO_NAME + " org.reactome.server.library.tokens.UnconvertibleTokenException",
                TokenCorpus.NO_IDENTIFIER + " org.reactome.server.library.tokens.UnconvertibleTokenException",
                TokenCorpus.NULL_EVIDENCE + " org.reactome.server.library.tokens.UnconvertibleTokenException",
                TokenCorpus.SERVICE_WITH_COUNTS + " org.reactome.server.library.tokens.UnconvertibleTokenException"));
        Collections.sort(failures);
        StringBuilder expected = new StringBuilder("read: 14\nconverted: 4\nfailed: 10\nlargest: " + largest() + " bytes\n");
        for (String failure : failures) expected.append("failed ").append(failure).append('\n');
        assertEquals(expected.toString(), out.replace(System.lineSeparator(), "\n"));
        assertEquals("", err);
        assertEquals(1, status);
    }

    @Test
    void printsNoContent() {
        for (String content : List.of("P04637", "TP53", "placeholder", "Placeholder", "example.org", "10000001", "Ünï"))
            assertFalse((out + err).contains(content), content);
    }

    @Test
    void writesEachTokensFileAndReplacesNone() throws IOException {
        Set<String> written;
        try (Stream<Path> files = Files.list(store)) {
            written = files.map(file -> file.getFileName().toString()).filter(name -> !name.endsWith(".bin"))
                    .collect(Collectors.toCollection(TreeSet::new));
        }
        Set<String> expected = new TreeSet<>(List.of("README.txt", TokenCorpus.ALREADY_CONVERTED + ".json"));
        for (String token : TokenCorpus.CONVERTED.values()) expected.add(token + ".json");
        // Nothing left aside, nothing for the file of no token's name, nothing for the failures.
        assertEquals(expected, written);
        assertEquals("{\"kept\":true}", Files.readString(store.resolve(TokenCorpus.ALREADY_CONVERTED + ".json")));
        for (String token : TokenCorpus.CONVERTED.values())
            same(Files.readAllBytes(store.resolve(token + ".json")), RESOURCES.resolve("expected").resolve(token + ".json"));
    }

    @Test
    void byIdentifierIsEachStoredSetAsReadBack() throws Exception {
        for (String kind : List.of("tuple", "extended", "psimitab")) {
            String token = TokenCorpus.CONVERTED.get(kind);
            RadixTree<Set<TreeInteraction>> tree = tree((TupleResult) readBack(store.resolve(token + ".bin")));
            JsonNode json = JSON.readTree(store.resolve(token + ".json").toFile());
            JsonNode byIdentifier = json.get("byIdentifier");
            List<String> keys = new ArrayList<>();
            byIdentifier.fieldNames().forEachRemaining(keys::add);
            List<String> treeKeys = new ArrayList<>();
            Set<TreeInteraction> distinct = Collections.newSetFromMap(new java.util.IdentityHashMap<>());
            for (CharSequence key : tree.getKeysStartingWith("")) {
                treeKeys.add(key.toString());
                List<String> fromJson = new ArrayList<>();
                for (JsonNode at : byIdentifier.get(key.toString())) fromJson.add(pairText(json.get("pairs").get(at.asInt())));
                List<String> fromJava = new ArrayList<>();
                for (TreeInteraction pair : tree.getValueForExactKey(key)) {
                    fromJava.add(pairText(pair));
                    distinct.add(pair);
                }
                assertEquals(fromJava, fromJson, kind + ": " + key);
            }
            assertEquals(treeKeys, keys, kind);
            // One pair for each stored object, however many identifiers it is under.
            assertEquals(distinct.size(), json.get("pairs").size(), kind);
        }
    }

    @Test
    void theStoredSetIsReadBackInAnotherOrderThanItWasWritten() throws Exception {
        String token = TokenCorpus.CONVERTED.get("extended");
        TupleResult written = TokenCorpus.extended();
        TupleResult read = (TupleResult) readBack(store.resolve(token + ".bin"));
        List<String> before = ids(tree(written).getValueForExactKey("P04637"));
        List<String> after = ids(tree(read).getValueForExactKey("P04637"));
        assertTrue(before.indexOf(TokenCorpus.TIE_FIRST) > before.indexOf(TokenCorpus.TIE_SECOND), before.toString());
        assertTrue(after.indexOf(TokenCorpus.TIE_FIRST) < after.indexOf(TokenCorpus.TIE_SECOND), after.toString());
        // And a token read answers in the order read back: the order as written would answer otherwise.
        assertNotEquals(answer(written.getCustomResource(), "P04637"), answer(read.getCustomResource(), "P04637"));
    }

    @Test
    void javaAnswersEachIdentifierFromTheFileReadBack() throws Exception {
        Map<String, Object> answers = new LinkedHashMap<>();
        for (String kind : List.of("tuple", "extended", "psimitab")) {
            String token = TokenCorpus.CONVERTED.get(kind);
            TupleResult read = (TupleResult) readBack(store.resolve(token + ".bin"));
            Map<String, Object> byAccession = new LinkedHashMap<>();
            List<String> accessions = new ArrayList<>();
            for (CharSequence key : tree(read).getKeysStartingWith("")) accessions.add(key.toString());
            // Identifiers the upload does not hold: an empty answer.
            accessions.add("P99999");
            accessions.add("p04637");
            for (String accession : accessions) byAccession.put(accession, answer(read.getCustomResource(), accession));
            answers.put(token, byAccession);
        }
        String psicquic = TokenCorpus.CONVERTED.get("psicquic");
        org.reactome.server.interactors.model.CustomPsicquicResource service =
                (org.reactome.server.interactors.model.CustomPsicquicResource) readBack(store.resolve(psicquic + ".bin"));
        Map<String, String> registered = new LinkedHashMap<>();
        registered.put("name", service.getSummary().getName());
        registered.put("url", service.getUrl());
        answers.put(psicquic, registered);
        // Escaped, so a lone surrogate is written as itself, not as UTF-8's `?`.
        byte[] text = (JSON.writerWithDefaultPrettyPrinter().with(JsonWriteFeature.ESCAPE_NON_ASCII)
                .writeValueAsString(answers) + "\n").getBytes(StandardCharsets.UTF_8);
        // Never written by this test: it is the deployed service's.
        assertEquals(Files.readString(RESOURCES.resolve("java-answers.json")), new String(text, StandardCharsets.UTF_8));
    }

    @Test
    void failsATokenTooLargeForNodeAndReportsTheLargest(@TempDir Path small) throws Exception {
        TokenCorpus.write(small);
        long largest = largest();
        String biggest = TokenCorpus.CONVERTED.get("extended");
        assertEquals(largest, Files.size(RESOURCES.resolve("expected").resolve(biggest + ".json")));
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        PrintStream report = new PrintStream(bytes, true, StandardCharsets.UTF_8);
        assertEquals(1, ConvertTokens.run(new String[]{small.toString()}, report, report, largest - 1));
        String text = bytes.toString(StandardCharsets.UTF_8).replace(System.lineSeparator(), "\n");
        // Made, so counted among the largest, but refused and not written.
        assertTrue(text.startsWith("read: 14\nconverted: 3\nfailed: 11\nlargest: " + largest + " bytes\n"), text);
        assertTrue(text.contains("\nfailed " + biggest + " org.reactome.server.library.tokens.TokenTooLargeException\n"), text);
        assertFalse(Files.exists(small.resolve(biggest + ".json")));
    }

    @Test
    void writesATokenOfExactlyTheLimit(@TempDir Path exact) throws Exception {
        TokenCorpus.write(exact);
        PrintStream quiet = new PrintStream(new ByteArrayOutputStream(), true, StandardCharsets.UTF_8);
        assertEquals(1, ConvertTokens.run(new String[]{exact.toString()}, quiet, quiet, largest()));
        assertTrue(Files.exists(exact.resolve(TokenCorpus.CONVERTED.get("extended") + ".json")));
    }

    @Test
    void theLimitIsBelowWhatNodeCanHoldInOneString() {
        // V8's longest string, in UTF-16 units; a file's UTF-8 bytes are never fewer than its units.
        assertTrue(ConvertTokens.MAX_JSON_BYTES < (1L << 29) - 24);
    }

    @Test
    void refusesAnythingButOneFolder() throws IOException {
        PrintStream quiet = new PrintStream(new ByteArrayOutputStream(), true, StandardCharsets.UTF_8);
        assertEquals(2, ConvertTokens.run(new String[]{}, quiet, quiet));
        assertEquals(2, ConvertTokens.run(new String[]{store.toString(), store.toString()}, quiet, quiet));
        assertEquals(2, ConvertTokens.run(new String[]{store.resolve("README.txt").toString()}, quiet, quiet));
    }

    @Test
    void anEmptyFolderConvertsNothing(@TempDir Path empty) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        PrintStream report = new PrintStream(bytes, true, StandardCharsets.UTF_8);
        assertEquals(0, ConvertTokens.run(new String[]{empty.toString()}, report, report));
        assertEquals("read: 0\nconverted: 0\nfailed: 0\nlargest: 0 bytes\n", bytes.toString(StandardCharsets.UTF_8).replace(System.lineSeparator(), "\n"));
    }

    /**
     * CustomInteractorManager.getInteractorFromCustomResource and convertCustomInteraction for one accession:
     * the stored set copied by CustomResource.get, those naming the accession as A or B into a new HashSet,
     * the accession put on side A, sorted by score (Interaction.compareTo: a null first, then Double.compareTo)
     * and reversed. Each interaction as its fields: A, its alias, B, its alias, the score as Double.toString
     * writes it, the evidence; each accession and alias as interactor-core's Interactor gives them back
     * ({@link #accession}, {@link #alias}), and side A the one whose accession, so given, is the one asked for.
     */
    static List<List<Object>> answer(CustomResource resource, String accession) {
        Set<CustomInteraction> set = new HashSet<>();
        set.addAll(resource.get(accession).stream()
                .filter(c -> accession.equals(c.getInteractorIdA()) || accession.equals(c.getInteractorIdB()))
                .collect(Collectors.toList()));
        List<List<Object>> interactions = new ArrayList<>();
        List<Double> scores = new ArrayList<>();
        for (CustomInteraction c : set) {
            String a = accession(c.getInteractorIdA()), b = accession(c.getInteractorIdB());
            String aliasA = alias(c.getInteractorAliasA(), a), aliasB = alias(c.getInteractorAliasB(), b);
            boolean onA = accession.equals(a);
            List<Object> interaction = new ArrayList<>();
            interaction.add(onA ? a : b);
            interaction.add(onA ? aliasA : aliasB);
            interaction.add(onA ? b : a);
            interaction.add(onA ? aliasB : aliasA);
            interaction.add(c.getConfidenceValue() == null ? null : c.getConfidenceValue().toString());
            interaction.add(c.getEvidence() == null ? List.of() : new ArrayList<>(c.getEvidence()));
            interactions.add(interaction);
            scores.add(c.getConfidenceValue());
        }
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < interactions.size(); i++) order.add(i);
        order.sort((x, y) -> {
            Double a = scores.get(x), b = scores.get(y);
            if (a == null) return b == null ? 0 : -1;
            return b == null ? 1 : a.compareTo(b);
        });
        Collections.reverse(order);
        return order.stream().map(interactions::get).collect(Collectors.toList());
    }

    /** Interactor.setAcc then getAcc: quotes removed; "-" is the IntAct id, which a custom pair has none of. */
    private static String accession(String stored) {
        return stored.equals("-") ? null : stored.replaceAll("\"", "");
    }

    /**
     * Interactor.setAlias then getAlias: none for an empty one; upper-cased (the service's locale, English) and
     * quotes removed; none when it is then the interactor's accession.
     */
    private static String alias(String stored, String accession) {
        String alias = stored == null || stored.isEmpty() ? null : upperCase(stored).replaceAll("\"", "");
        return Objects.equals(alias, accession) || alias == null ? null : upperCase(alias);
    }

    /**
     * String.toUpperCase as the deployed service's JDK 11 has it (Unicode 10), whichever JDK runs this test (the
     * image's is 17): for the corpus's text, that is the English locale's, but Georgian's Mkhedruli letters
     * (U+10D0 to U+10FF), which had no capitals until Unicode 11, are left as they are. Node holds JDK 11's
     * whole mapping (tools/content-node/java-upper-case.ts); the corpus needs only this.
     */
    private static String upperCase(String text) {
        StringBuilder upper = new StringBuilder();
        text.codePoints().forEach(c -> upper.append(c >= 0x10D0 && c <= 0x10FF
                ? new String(Character.toChars(c)) : new String(Character.toChars(c)).toUpperCase(Locale.ENGLISH)));
        return upper.toString();
    }

    /** The largest expected file, in bytes. */
    private static long largest() throws IOException {
        long largest = 0;
        try (Stream<Path> files = Files.list(RESOURCES.resolve("expected"))) {
            for (Path file : (Iterable<Path>) files::iterator) largest = Math.max(largest, Files.size(file));
        }
        return largest;
    }

    /** TupleManager.read, line for line, apart from the conversion's own copy. */
    private static Object readBack(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file)) {
            Kryo kryo = new Kryo();
            kryo.setRegistrationRequired(false);
            kryo.setReferences(true);
            kryo.setInstantiatorStrategy(new DefaultInstantiatorStrategy(new StdInstantiatorStrategy()));
            kryo.register(AtomicReferenceArrayListAdapter.class, new FieldSerializer<>(kryo, AtomicReferenceArrayListAdapter.class));
            Input input = new Input(in);
            Object obj = kryo.readClassAndObject(input);
            input.close();
            return obj;
        }
    }

    @SuppressWarnings("unchecked")
    private static RadixTree<Set<TreeInteraction>> tree(TupleResult result) throws ReflectiveOperationException {
        Field field = CustomResource.class.getDeclaredField("tree");
        field.setAccessible(true);
        return (RadixTree<Set<TreeInteraction>>) field.get(result.getCustomResource());
    }

    private static List<String> ids(Set<TreeInteraction> set) {
        return set.stream().map(pair -> pair.getIdA().equals("P04637") ? pair.getIdB() : pair.getIdA())
                .collect(Collectors.toList());
    }

    private static String pairText(TreeInteraction pair) {
        return String.join("|", pair.getIdA(), String.valueOf(pair.getAliasA()), pair.getIdB(),
                String.valueOf(pair.getAliasB()), Double.toString(pair.getScore()),
                String.valueOf(pair.getEvidence() == null ? List.of() : pair.getEvidence()));
    }

    private static String pairText(JsonNode pair) {
        JsonNode score = pair.get("confidence");
        String scoreText = score.isTextual() ? score.asText() : Double.toString(score.asDouble());
        List<String> evidence = new ArrayList<>();
        pair.get("evidence").forEach(e -> evidence.add(e.asText()));
        return String.join("|", pair.get("idA").asText(), text(pair.get("aliasA")), pair.get("idB").asText(),
                text(pair.get("aliasB")), scoreText, evidence.toString());
    }

    private static String text(JsonNode node) {
        return node.isNull() ? "null" : node.asText();
    }

    /** The bytes are the resource's; with -Dconvert-tokens.update=true, they are written there first. */
    private static void same(byte[] actual, Path resource) throws IOException {
        if (UPDATE) {
            Files.createDirectories(resource.getParent());
            Files.write(resource, actual);
        }
        assertArrayEquals(Files.readAllBytes(resource), actual, resource.toString());
    }
}
