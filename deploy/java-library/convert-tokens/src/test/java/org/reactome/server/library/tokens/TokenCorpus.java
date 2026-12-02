package org.reactome.server.library.tokens;

import com.esotericsoftware.kryo.Kryo;
import com.esotericsoftware.kryo.io.Output;
import com.esotericsoftware.kryo.serializers.FieldSerializer;
import com.esotericsoftware.kryo.util.DefaultInstantiatorStrategy;
import com.googlecode.concurrenttrees.radix.node.util.AtomicReferenceArrayListAdapter;
import org.objenesis.strategy.StdInstantiatorStrategy;
import org.reactome.server.interactors.model.CustomPsicquicResource;
import com.googlecode.concurrenttrees.radix.RadixTree;
import org.reactome.server.interactors.tuple.custom.CustomResource;
import org.reactome.server.interactors.tuple.custom.TreeInteraction;
import org.reactome.server.interactors.tuple.model.CustomInteraction;
import org.reactome.server.interactors.tuple.model.Summary;
import org.reactome.server.interactors.tuple.model.TupleResult;

import java.io.IOException;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The tests' token store, written as the Java ContentService writes one: each object made by interactor-core's
 * own classes as its parsers make them, and saved by TupleManager.saveToken's Kryo set-up. Placeholder data only.
 *
 * <p>Run on its own ({@code main}, with the folder) it writes the same store on whatever JDK runs it, so the
 * conversion can be checked on files a JDK 11 wrote, as the service's were.
 */
final class TokenCorpus {

    /**
     * Two partners of P04637, at one score, whose CustomInteractions share a bucket of the set a token read makes
     * (so the order they come in is the order they are answered in), and whose TreeInteractions come in one order
     * from P04637's set as written (16 buckets) and the other from it read back (32).
     */
    static final String TIE_FIRST = "TIEA1";
    static final String TIE_SECOND = "TIEA52";

    /** Two partners of TIEX at one score, in one order in TIEX's set as stored and the other in a token read's. */
    static final String TIE_X_FIRST = "TIEXA1";
    static final String TIE_X_SECOND = "TIEXA2";

    /** The four tokens that convert, by kind of upload. */
    static final Map<String, String> CONVERTED = new LinkedHashMap<>();

    static final String UNREADABLE = "0123456789abcdef0123456789abcdef";
    static final String TRUNCATED = "fedcba9876543210fedcba9876543210";
    static final String NOT_STORED_CLASS = "PSI-42";
    static final String ALREADY_CONVERTED = "PSI--7";

    /** Objects of the stored classes that the contract has no place for: each fails, never written short. */
    static final String ANOTHER_TOKENS = "a".repeat(32);
    static final String NO_NAME = "b".repeat(32);
    static final String NO_IDENTIFIER = "c".repeat(32);
    static final String NULL_EVIDENCE = "d".repeat(32);
    static final String SERVICE_WITH_COUNTS = "PSI-1";

    private TokenCorpus() {
    }

    /** Writes the store into the folder, and prints the converted tokens: tuple, extended, PSI-MITAB, PSICQUIC. */
    public static void main(String[] args) throws Exception {
        write(Path.of(args[0]));
        System.out.println(String.join(" ", CONVERTED.values()));
    }

    /** Every file of the store, in a folder of its own. */
    static void write(Path folder) throws IOException, ReflectiveOperationException, NoSuchAlgorithmException {
        CONVERTED.clear();
        TupleResult tuple = tuple();
        TupleResult extended = extended();
        TupleResult psimitab = psimitab();
        CustomPsicquicResource psicquic = psicquic();
        save(folder, tuple.getSummary().getToken(), tuple);
        save(folder, extended.getSummary().getToken(), extended);
        save(folder, psimitab.getSummary().getToken(), psimitab);
        save(folder, psicquic.getSummary().getToken(), psicquic);
        CONVERTED.put("tuple", tuple.getSummary().getToken());
        CONVERTED.put("extended", extended.getSummary().getToken());
        CONVERTED.put("psimitab", psimitab.getSummary().getToken());
        CONVERTED.put("psicquic", psicquic.getSummary().getToken());

        // Not Kryo at all, and a good file cut short.
        Files.write(folder.resolve(UNREADABLE + ".bin"), "placeholder, not a stored token".getBytes(StandardCharsets.UTF_8));
        byte[] whole = Files.readAllBytes(folder.resolve(psimitab.getSummary().getToken() + ".bin"));
        Files.write(folder.resolve(TRUNCATED + ".bin"), Arrays.copyOf(whole, whole.length / 2));
        // Kryo, of a class no token is.
        save(folder, NOT_STORED_CLASS, "placeholder");
        // A good file under a name that is neither token's form: it must not be read.
        save(folder, "not-a-token", psicquic);
        // A token converted already: its file is never replaced.
        CustomPsicquicResource again = new CustomPsicquicResource("placeholder", "http://psicquic.example.org/", ALREADY_CONVERTED);
        save(folder, ALREADY_CONVERTED, again);
        Files.write(folder.resolve(ALREADY_CONVERTED + ".json"), "{\"kept\":true}".getBytes(StandardCharsets.UTF_8));
        // An upload under another token's name; one with no name; a pair with no B; evidence holding a null;
        // a custom PSICQUIC service whose summary has an upload's counts.
        save(folder, ANOTHER_TOKENS, tuple());
        TupleResult noName = tuple();
        noName.getSummary().setToken(NO_NAME);
        noName.getSummary().setName(null);
        save(folder, NO_NAME, noName);
        TupleResult noIdentifier = tuple();
        noIdentifier.getSummary().setToken(NO_IDENTIFIER);
        pairs(noIdentifier).iterator().next().setIdB(null);
        save(folder, NO_IDENTIFIER, noIdentifier);
        TupleResult nullEvidence = extended();
        nullEvidence.getSummary().setToken(NULL_EVIDENCE);
        pairs(nullEvidence).iterator().next().getEvidence().add(null);
        save(folder, NULL_EVIDENCE, nullEvidence);
        CustomPsicquicResource counted = new CustomPsicquicResource("placeholder", "http://psicquic.example.org/", SERVICE_WITH_COUNTS);
        counted.getSummary().setInteractors(1);
        save(folder, SERVICE_WITH_COUNTS, counted);
        // Not a .bin: not the conversion's.
        Files.write(folder.resolve("README.txt"), "placeholder".getBytes(StandardCharsets.UTF_8));
    }

    /** The pairs P04637 is stored under, as the upload's tree holds them. */
    @SuppressWarnings("unchecked")
    private static Set<TreeInteraction> pairs(TupleResult result) throws ReflectiveOperationException {
        Field tree = CustomResource.class.getDeclaredField("tree");
        tree.setAccessible(true);
        return ((RadixTree<Set<TreeInteraction>>) tree.get(result.getCustomResource())).getValueForExactKey("P04637");
    }

    /** TupleManager.saveToken's Kryo, line for line. */
    static void save(Path folder, String token, Object object) throws IOException {
        Kryo kryo = new Kryo();
        kryo.setRegistrationRequired(false);
        kryo.setReferences(true);
        kryo.setInstantiatorStrategy(new DefaultInstantiatorStrategy(new StdInstantiatorStrategy()));
        kryo.register(AtomicReferenceArrayListAdapter.class, new FieldSerializer<>(kryo, AtomicReferenceArrayListAdapter.class));
        try (OutputStream file = Files.newOutputStream(folder.resolve(token + ".bin"))) {
            Output output = new Output(file);
            kryo.writeClassAndObject(output, object);
            output.close();
        }
    }

    /** A two-column tuple: every score 1.0, no alias, no evidence; one pair again, reversed (a duplicate). */
    static TupleResult tuple() throws NoSuchAlgorithmException {
        List<CustomInteraction> rows = List.of(
                row("P04637", null, "Q14204", null, 1.0, null),
                row("Q14204", null, "Q13409", null, 1.0, null),
                row("P04637", null, "Q13409", null, 1.0, null),
                row("Q14204", null, "P04637", null, 1.0, null));
        return upload("placeholder-tuple", null, rows, List.of("Missing header. Using a default one."));
    }

    /**
     * The extended format: aliases and evidence; P04637 in twelve pairs, so its set is read back at another
     * capacity (32) than it was written at (16); ties in score, two of them in one bucket; every double the contract names
     * (NaN, both infinities, negative zero, the smallest, a large and a small one); a pair again, reversed, with
     * new evidence and other aliases, which the parser adds again; names and values beyond ASCII; and aliases
     * and accessions that a token read writes otherwise than they are stored.
     */
    static TupleResult extended() throws NoSuchAlgorithmException {
        List<CustomInteraction> rows = new ArrayList<>(List.of(
                row("P04637", "TP53", "Q14204", "DYNC1H1", 0.5, "10000001"),
                row("P04637", "TP53", "Q13409", "DYNC1I2", 0.5, "10000002"),
                row("P04637", "TP53", "O14576", "DYNC1I1", 0.5, "10000003"),
                row("P04637", "TP53", TIE_FIRST, null, 0.75, "10000004"),
                row("P04637", "TP53", TIE_SECOND, null, 0.75, "10000005"),
                row("P04637", "TP53", "P63167", "DYNLL1", Double.NaN, "10000006"),
                row("P04637", "TP53", "Q15700", "DLG2", Double.POSITIVE_INFINITY, "10000007"),
                row("P04637", "TP53", "P62979", "RPS27A", Double.NEGATIVE_INFINITY, "10000008"),
                row("P04637", "TP53", "P0CG48", "UBC", -0.0, "10000009"),
                row("P04637", "TP53", "Q9Y6K9", "IKBKG", 0.0, "10000010"),
                row("Q13409", "DYNC1I2", "P46108", "CRK", Double.MIN_VALUE, "10000011"),
                row("Q13409", "DYNC1I2", "P68104", "EEF1A1", 1.0E21, "10000012"),
                row("P04637", "TP53", "Q9H0H5", "RACGAP1", 1.0E-5, "10000013"),
                row("Q14204", "DYNC1H1-ALT", "P04637", "P53-ALT", 0.9, "10000014"),
                row("Ünïcödé-ß", "名前", "Q-😀", "al\"ias\\", 0.6, "pmid:\"quoted\" \uD800 lone"),
                row("P04637", "TP53", "Ünïcödé-ß", "名前", 0.5, "10000015"),
                row("Q13409", "DYNC1I2", "O14576", "DYNC1I1", 0.5, "10000016"),
                // Aliases as a token read writes them (Interactor.setAlias, getAlias): upper-cased, quotes
                // removed, none when it is the accession; an accession's quotes removed, and "-" none at all.
                row("Q13409", "DYNC1I2", "O43237", "dync1li2", 0.5, "10000020"),
                row("Q13409", "DYNC1I2", "Q9NP97", "Q9NP97", 0.5, "10000021"),
                row("Q13409", "DYNC1I2", "Q8TF09", "q8tf09", 0.5, "10000022"),
                row("Q13409", "DYNC1I2", "\"Q96FJ2\"", "\"dynll2\"", 0.5, "10000023"),
                row("Q13409", "DYNC1I2", "-", null, 0.5, "10000024"),
                row("\"P61981\"", null, "Q13409", "DYNC1I2", 0.5, "10000025"),
                // Upper-cased as JDK 11 does it (Unicode 10, with no Georgian capitals), not as a later JDK or
                // node does; and an alias of quotes alone, which is then empty (spec 033 T022).
                row("O60331", "ა", "Q9UBP0", "\"\"", 0.5, "10000026"),
                // Evidence a token read cannot write: "id#" has no database (an ArrayIndexOutOfBoundsException),
                // "id##db" an empty one (a NullPointerException); and two databases, "ʂ" before "b" in the
                // map JDK 11's upper case puts them in, where a later one's (Ʂ) would put "b" first.
                row("O60332", null, "Q9UBP1", null, 0.5, "10000027#"),
                row("O60333", null, "Q9UBP2", null, 0.5, "10000028##intact"),
                row("O60334", null, "Q9UBP3", null, 0.5, "10000029#ʂ"),
                row("O60334", null, "Q9UBP3", null, 0.5, "10000030#b"),
                // Trimmed as String.trim trims, once "_HUMAN" is gone: a no-break space kept, a control
                // character removed.
                row("O60335", "p53\u00a0", "Q9UBP4", "\u0001x_human ", 0.5, "10000031"),
                // Aliases that are, once upper-cased, the accession: none.
                row("O60336", "O60336", "Q9UBP5", "q9ubp5", 0.5, "10000032"),
                // 0.0 before -0.0 in ZERO's set, so a sort that took them as equal would answer them
                // the other way round.
                row("ZERO", null, "ZEROA1", null, 0.0, "10000033"),
                row("ZERO", null, "ZEROA2", null, -0.0, "10000034")));
        // TIEX: two pairs at one score, TIEXA1 before TIEXA2 in a set of 32 buckets and after it in one of
        // 16; with eleven more under TIEX as an alias, CustomResource.get's set has 32 and the token read's
        // second set, of the two that name TIEX, 16, which is the order answered.
        rows.add(row("TIEX", null, TIE_X_FIRST, null, 0.5, "10000035"));
        rows.add(row("TIEX", null, TIE_X_SECOND, null, 0.5, "10000036"));
        for (int i = 1; i <= 11; i++)
            rows.add(row("TIEXB" + i, "TIEX", "TIEXC" + i, null, 0.5, String.valueOf(10000036 + i)));
        return upload("placeholder-extended-é", "données-名.txt", rows,
                List.of("Line 18 has been removed: its score is below 0.45.", "Liné 19 «quoted»\tand a tab"));
    }

    /** PSI-MITAB, as clustered: each pair's evidence a list made before it is stored, and no warnings. */
    static TupleResult psimitab() throws NoSuchAlgorithmException {
        CustomInteraction first = row("P04637", null, "Q14204", "DYNC1H1", 0.537, null);
        first.setEvidence(new ArrayList<>(List.of("10000017", "10000018")));
        CustomInteraction second = row("Q13409", "DYNC1I2", "Q14204", "DYNC1H1", 0.42, null);
        second.setEvidence(new ArrayList<>(List.of("10000019")));
        return upload("placeholder-psimitab", "placeholder.mitab", List.of(first, second), null);
    }

    private static CustomPsicquicResource psicquic() {
        String name = "Placeholder PSICQUIC é";
        String url = "http://psicquic.example.org/webservices/current/search/query/";
        return new CustomPsicquicResource(name, url, "PSI-" + (name.hashCode() * url.hashCode()));
    }

    private static CustomInteraction row(String idA, String aliasA, String idB, String aliasB, double score, String evidence) {
        CustomInteraction row = new CustomInteraction();
        row.setInteractorIdA(idA);
        row.setInteractorAliasA(aliasA);
        row.setInteractorIdB(idB);
        row.setInteractorAliasB(aliasB);
        row.setConfidenceValue(score);
        row.setCsvInteractionEvidence(evidence);
        return row;
    }

    /** As the parsers fill a TupleResult: each row added unless checkForDuplicates says it adds nothing. */
    private static TupleResult upload(String name, String fileName, List<CustomInteraction> rows, List<String> warnings)
            throws NoSuchAlgorithmException {
        CustomResource resource = new CustomResource();
        for (CustomInteraction row : rows) {
            if (!resource.checkForDuplicates(row)) resource.add(row);
        }
        Summary summary = new Summary();
        summary.setName(name);
        summary.setFileName(fileName);
        summary.setInteractors(resource.getInteractors());
        summary.setInteractions(resource.getInteractions());
        // An upload's token: the MD5 of its name and content (here, the rows written out).
        summary.setToken(md5(name + rows));
        TupleResult result = new TupleResult();
        result.setSummary(summary);
        result.setCustomResource(resource);
        result.setWarningMessages(warnings == null ? null : new ArrayList<>(warnings));
        return result;
    }

    private static String md5(String text) throws NoSuchAlgorithmException {
        byte[] digest = MessageDigest.getInstance("MD5").digest(text.getBytes(StandardCharsets.UTF_8));
        return String.format("%032x", new BigInteger(1, digest));
    }
}
